package tls

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"io"
	"math/big"
	"net"
	"testing"
	"time"

	"github.com/go-gost/core/logger"
)

func testTLSConfig(t *testing.T) *tls.Config {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "localhost"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		IPAddresses:  []net.IP{net.ParseIP("127.0.0.1")},
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	return &tls.Config{
		Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: key}},
	}
}

func TestSilentTLSListenerDoesNotBlockOnStalledClient(t *testing.T) {
	rawLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ln := newSilentTLSListener(rawLn, testTLSConfig(t), logger.Default())
	defer ln.Close()

	// Open a stalled raw TCP connection that sends no TLS ClientHello.
	stalled, err := net.DialTimeout("tcp", rawLn.Addr().String(), 2*time.Second)
	if err != nil {
		t.Fatalf("dial stalled: %v", err)
	}
	defer stalled.Close()

	// Give the listener a moment to accept the stalled connection.
	time.Sleep(50 * time.Millisecond)

	// A legitimate TLS client arriving afterward must handshake immediately
	// without waiting for the stalled client's 10s handshake timeout.
	done := make(chan error, 1)
	go func() {
		srvConn, err := ln.Accept()
		if err != nil {
			done <- err
			return
		}
		defer srvConn.Close()
		buf := make([]byte, 4)
		if _, err := io.ReadFull(srvConn, buf); err != nil {
			done <- err
			return
		}
		_, err = srvConn.Write(buf)
		done <- err
	}()

	start := time.Now()
	cli, err := tls.DialWithDialer(&net.Dialer{Timeout: 2 * time.Second}, "tcp", rawLn.Addr().String(), &tls.Config{InsecureSkipVerify: true})
	if err != nil {
		t.Fatalf("tls dial: %v", err)
	}
	defer cli.Close()

	if _, err := cli.Write([]byte("ping")); err != nil {
		t.Fatalf("tls write: %v", err)
	}
	reply := make([]byte, 4)
	if _, err := io.ReadFull(cli, reply); err != nil {
		t.Fatalf("tls read: %v", err)
	}
	if string(reply) != "ping" {
		t.Fatalf("reply = %q, want ping", string(reply))
	}
	if err := <-done; err != nil {
		t.Fatalf("server error: %v", err)
	}
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Fatalf("valid TLS client blocked for %v by stalled connection", elapsed)
	}
}
