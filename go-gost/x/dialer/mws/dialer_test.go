package mws

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"github.com/go-gost/core/dialer"
	"github.com/go-gost/core/logger"
	"github.com/go-gost/x/internal/util/mux"
	ws_util "github.com/go-gost/x/internal/util/ws"
	"github.com/gorilla/websocket"
)

func TestRetiredDialerRejectsNewConnections(t *testing.T) {
	d := NewDialer().(*mwsDialer)
	d.Retire()

	if _, err := d.Dial(context.Background(), "127.0.0.1:1"); !errors.Is(err, net.ErrClosed) {
		t.Fatalf("Dial error = %v, want net.ErrClosed", err)
	}
}

func TestSessionCloseReleasesPreHandshakeConnection(t *testing.T) {
	conn, peer := net.Pipe()
	defer peer.Close()
	session := &muxSession{conn: conn}

	if err := session.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	if !session.IsClosed() {
		t.Fatal("pre-handshake session still reports open after Close")
	}
}

type countingNetDialer struct {
	dials atomic.Int32
}

func (c *countingNetDialer) Dial(ctx context.Context, network, addr string) (net.Conn, error) {
	c.dials.Add(1)
	return (&net.Dialer{Timeout: 5 * time.Second}).DialContext(ctx, network, addr)
}

func startMWSEchoServer(t *testing.T) (string, func()) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	srv := &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			wsConn, err := upgrader.Upgrade(w, r, nil)
			if err != nil {
				return
			}
			cc := ws_util.Conn(wsConn)
			defer cc.Close()
			sess, err := mux.ServerSession(cc, nil)
			if err != nil {
				return
			}
			defer sess.Close()
			for {
				stream, err := sess.Accept()
				if err != nil {
					return
				}
				go func(s net.Conn) {
					defer s.Close()
					_, _ = io.Copy(s, s)
				}(stream)
			}
		}),
	}
	go func() { _ = srv.Serve(ln) }()
	return ln.Addr().String(), func() { _ = srv.Close() }
}

func verifyEcho(t *testing.T, conn net.Conn, msg string) {
	t.Helper()
	_ = conn.SetDeadline(time.Now().Add(3 * time.Second))
	if _, err := conn.Write([]byte(msg)); err != nil {
		t.Fatalf("write %q: %v", msg, err)
	}
	buf := make([]byte, len(msg))
	if _, err := io.ReadFull(conn, buf); err != nil {
		t.Fatalf("read %q: %v", msg, err)
	}
	if string(buf) != msg {
		t.Fatalf("echo = %q, want %q", string(buf), msg)
	}
}

func TestDialerReusesSessionWithDomainHostKey(t *testing.T) {
	addr, stop := startMWSEchoServer(t)
	defer stop()

	const hostKey = "nat-landing.example.com:12345"
	nd := &countingNetDialer{}
	d := NewDialer(dialer.LoggerOption(logger.Default())).(*mwsDialer)
	defer d.Close()

	for i, msg := range []string{"first", "second"} {
		c, err := d.Dial(context.Background(), addr,
			dialer.HostDialOption(hostKey),
			dialer.NetDialerDialOption(nd),
		)
		if err != nil {
			t.Fatalf("dial #%d: %v", i+1, err)
		}
		sc, err := d.Handshake(context.Background(), c, dialer.AddrHandshakeOption(hostKey))
		if err != nil {
			t.Fatalf("handshake #%d: %v", i+1, err)
		}
		verifyEcho(t, sc, msg)
		_ = sc.Close()
	}

	if got := nd.dials.Load(); got != 1 {
		t.Fatalf("underlying TCP dials = %d, want 1 (session must be reused across domain key)", got)
	}
}

func TestConcurrentRedialsConverge(t *testing.T) {
	for _, reverse := range []bool{false, true} {
		name := "in-order"
		if reverse {
			name = "reverse-order"
		}
		t.Run(name, func(t *testing.T) {
			addr, stop := startMWSEchoServer(t)
			defer stop()

			nd := &countingNetDialer{}
			d := NewDialer(dialer.LoggerOption(logger.Default())).(*mwsDialer)
			defer d.Close()

			c1, err := d.Dial(context.Background(), addr, dialer.NetDialerDialOption(nd))
			if err != nil {
				t.Fatalf("dial 1: %v", err)
			}
			c2, err := d.Dial(context.Background(), addr, dialer.NetDialerDialOption(nd))
			if err != nil {
				t.Fatalf("dial 2: %v", err)
			}

			first, second := c1, c2
			if reverse {
				first, second = c2, c1
			}
			s1, err := d.Handshake(context.Background(), first, dialer.AddrHandshakeOption(addr))
			if err != nil {
				t.Fatalf("handshake first: %v", err)
			}
			defer s1.Close()

			s2, err := d.Handshake(context.Background(), second, dialer.AddrHandshakeOption(addr))
			if err != nil {
				t.Fatalf("handshake second: %v", err)
			}
			defer s2.Close()

			verifyEcho(t, s1, "one")
			verifyEcho(t, s2, "two")
		})
	}
}
