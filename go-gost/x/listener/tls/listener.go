package tls

import (
	"context"
	"crypto/tls"
	"net"
	"sync"
	"time"

	"github.com/go-gost/core/limiter"
	"github.com/go-gost/core/listener"
	"github.com/go-gost/core/logger"
	md "github.com/go-gost/core/metadata"
	admission "github.com/go-gost/x/admission/wrapper"
	xnet "github.com/go-gost/x/internal/net"
	"github.com/go-gost/x/internal/net/proxyproto"
	climiter "github.com/go-gost/x/limiter/conn/wrapper"
	limiter_wrapper "github.com/go-gost/x/limiter/traffic/wrapper"
	metrics "github.com/go-gost/x/metrics/wrapper"
	stats "github.com/go-gost/x/observer/stats/wrapper"
	"github.com/go-gost/x/registry"
)

func init() {
	registry.ListenerRegistry().Register("tls", NewListener)
}

type tlsListener struct {
	ln      net.Listener
	logger  logger.Logger
	md      metadata
	options listener.Options
}

func NewListener(opts ...listener.Option) listener.Listener {
	options := listener.Options{}
	for _, opt := range opts {
		opt(&options)
	}
	return &tlsListener{
		logger:  options.Logger,
		options: options,
	}
}

func (l *tlsListener) Init(md md.Metadata) (err error) {
	if err = l.parseMetadata(md); err != nil {
		return
	}

	network := "tcp"
	if xnet.IsIPv4(l.options.Addr) {
		network = "tcp4"
	}

	lc := net.ListenConfig{}
	lc.SetMultipathTCP(false)
	if l.md.mptcp {
		lc.SetMultipathTCP(true)
		l.logger.Debugf("mptcp enabled: %v", lc.MultipathTCP())
	}
	ln, err := lc.Listen(context.Background(), network, l.options.Addr)
	if err != nil {
		return
	}
	ln = proxyproto.WrapListener(l.options.ProxyProtocol, ln, 10*time.Second)
	ln = metrics.WrapListener(l.options.Service, ln)
	ln = stats.WrapListener(ln, l.options.Stats)
	ln = admission.WrapListener(l.options.Admission, ln)
	ln = limiter_wrapper.WrapListener(l.options.Service, ln, l.options.TrafficLimiter)
	ln = climiter.WrapListener(l.options.ConnLimiter, ln)

	l.ln = newSilentTLSListener(ln, l.options.TLSConfig, l.logger)

	return
}

func (l *tlsListener) Accept() (conn net.Conn, err error) {
	conn, err = l.ln.Accept()
	if err != nil {
		return
	}

	conn = limiter_wrapper.WrapConn(
		conn,
		l.options.TrafficLimiter,
		conn.RemoteAddr().String(),
		limiter.ScopeOption(limiter.ScopeConn),
		limiter.ServiceOption(l.options.Service),
		limiter.NetworkOption(conn.LocalAddr().Network()),
		limiter.SrcOption(conn.RemoteAddr().String()),
	)

	return
}

func (l *tlsListener) Addr() net.Addr {
	return l.ln.Addr()
}

func (l *tlsListener) Close() error {
	return l.ln.Close()
}

// silentTLSListener runs TLS handshakes concurrently so stalled or non-TLS
// connections do not block Accept() for other clients.
type silentTLSListener struct {
	net.Listener
	config    *tls.Config
	logger    logger.Logger
	cqueue    chan net.Conn
	errChan   chan error
	ctx       context.Context
	cancel    context.CancelFunc
	closeOnce sync.Once
}

func newSilentTLSListener(inner net.Listener, config *tls.Config, logger logger.Logger) net.Listener {
	ctx, cancel := context.WithCancel(context.Background())
	l := &silentTLSListener{
		Listener: inner,
		config:   config,
		logger:   logger,
		cqueue:   make(chan net.Conn, 128),
		errChan:  make(chan error, 1),
		ctx:      ctx,
		cancel:   cancel,
	}
	go l.acceptLoop()
	return l
}

func (l *silentTLSListener) acceptLoop() {
	sem := make(chan struct{}, 256)
	for {
		conn, err := l.Listener.Accept()
		if err != nil {
			select {
			case l.errChan <- err:
			default:
			}
			close(l.errChan)
			return
		}

		select {
		case sem <- struct{}{}:
		case <-l.ctx.Done():
			conn.Close()
			return
		default:
			conn.Close()
			if l.logger != nil {
				l.logger.Warnf("tls handshake queue is full, client %s discarded", conn.RemoteAddr())
			}
			continue
		}

		go func(c net.Conn) {
			defer func() { <-sem }()

			hsCtx, hsCancel := context.WithTimeout(l.ctx, 10*time.Second)
			defer hsCancel()

			tlsConn := tls.Server(c, l.config)
			if err := tlsConn.HandshakeContext(hsCtx); err != nil {
				if l.logger != nil {
					l.logger.Debugf("tls handshake %s: %v", c.RemoteAddr(), err)
				}
				c.Close()
				return
			}

			if l.ctx.Err() != nil {
				tlsConn.Close()
				return
			}
			select {
			case l.cqueue <- tlsConn:
			case <-l.ctx.Done():
				tlsConn.Close()
			}
		}(conn)
	}
}

func (l *silentTLSListener) Accept() (net.Conn, error) {
	select {
	case conn := <-l.cqueue:
		return conn, nil
	case err, ok := <-l.errChan:
		if !ok {
			return nil, net.ErrClosed
		}
		return nil, err
	case <-l.ctx.Done():
		return nil, net.ErrClosed
	}
}

func (l *silentTLSListener) Close() error {
	l.closeOnce.Do(func() {
		l.cancel()
	})
	err := l.Listener.Close()
	for {
		select {
		case conn := <-l.cqueue:
			conn.Close()
		default:
			return err
		}
	}
}
