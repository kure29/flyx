package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"go-backend/internal/kernel"
	"go-backend/internal/store/model"
	"go-backend/internal/store/repo"
)

func TestTunnelEntryFailover(t *testing.T) {
	db, err := repo.Open(t.TempDir() + "/entry-failover.db")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	h := &Handler{repo: db, relayLatency: newRelayLatencyStore()}
	const primary = "192.0.2.10"
	const standby = "192.0.2.20"
	const zone = "0123456789abcdef0123456789abcdef"
	const recordID = "abcdef0123456789abcdef0123456789"
	const token = "test-dns-token"
	const domain = "entry.example.com"
	primaryID := seedRelayTargetNode(t, db, "primary", primary)
	standbyID := seedRelayTargetNode(t, db, "standby", standby)
	tunnel := model.Tunnel{Name: "entries", Type: 1, Flow: 1, Status: 1}
	if err := db.DB().Create(&tunnel).Error; err != nil {
		t.Fatal(err)
	}
	forward := model.Forward{TunnelID: tunnel.ID, Name: "listener", Status: 1}
	if err := db.DB().Create(&forward).Error; err != nil {
		t.Fatal(err)
	}
	for _, nodeID := range []int64{primaryID, standbyID} {
		entry := model.ChainTunnel{TunnelID: tunnel.ID, NodeID: nodeID, ChainType: "1"}
		if err := db.DB().Create(&entry).Error; err != nil {
			t.Fatal(err)
		}
		port := model.ForwardPort{ForwardID: forward.ID, NodeID: nodeID, Port: 8443}
		if err := db.DB().Create(&port).Error; err != nil {
			t.Fatal(err)
		}
	}
	landing := seedRelayTargetNode(t, db, "landing", "192.0.2.30")
	xray := seedChainKernel(t, db, landing, kernel.TypeXray)
	inbound := seedChainInbound(t, db, xray, "landing", kernel.Inbound{
		Protocol: kernel.ProtocolShadowsocks, Port: 9443,
	}, 0)
	inbound.RelayOnly = 1
	relay := model.NodeInboundRelay{InboundID: inbound.ID, ForwardID: forward.ID, Name: "relay"}
	if err := db.CreateInboundRelay(&relay); err != nil {
		t.Fatal(err)
	}

	var dnsMu sync.Mutex
	address := primary
	writes := 0
	dnsServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		dnsMu.Lock()
		defer dnsMu.Unlock()
		if r.Header.Get("Authorization") != "Bearer "+token {
			http.Error(w, "authorization required", http.StatusUnauthorized)
			return
		}
		basePath := "/zones/" + zone + "/dns_records"
		result := func() entryDNSRecord {
			return entryDNSRecord{ID: recordID, Name: domain, Type: "A", Content: address}
		}
		switch {
		case r.Method == http.MethodGet && r.URL.Path == basePath && r.URL.Query().Get("name.exact") == domain:
			_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "result": []entryDNSRecord{result()}})
		case r.Method == http.MethodPatch && r.URL.Path == basePath+"/"+recordID:
			var patch map[string]string
			if err := json.NewDecoder(r.Body).Decode(&patch); err != nil || len(patch) != 1 || patch["content"] == "" {
				t.Errorf("unexpected DNS patch: %v, %v", patch, err)
				http.Error(w, "bad patch", http.StatusBadRequest)
				return
			}
			address = patch["content"]
			writes++
			_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "result": result()})
		default:
			t.Errorf("unexpected DNS request: %s %s", r.Method, r.URL)
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(dnsServer.Close)
	oldDNS := cloudflareEntryDNS
	cloudflareEntryDNS = entryDNSClient{base: dnsServer.URL, http: dnsServer.Client()}
	t.Cleanup(func() { cloudflareEntryDNS = oldDNS })

	call := func(handler http.HandlerFunc, body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		handler(rec, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body)))
		if !strings.Contains(rec.Body.String(), `"code":0`) {
			t.Fatalf("unexpected response: %s", rec.Body)
		}
		return rec
	}
	call(h.tunnelEntryFailoverSave, fmt.Sprintf(`{"tunnelId":%d,"enabled":true,"port":8443,"zoneId":%q,"domain":%q,"apiToken":%q}`, tunnel.ID, zone, domain, token))
	if body := call(h.tunnelEntryFailoverGet, fmt.Sprintf(`{"id":%d}`, tunnel.ID)).Body.String(); strings.Contains(body, token) || !strings.Contains(body, primary) {
		t.Fatalf("unexpected status response: %s", body)
	}
	if !h.forwardUsesSharedEntryPort(forward.ID, tunnel.ID, 8443) || h.forwardUsesSharedEntryPort(forward.ID, tunnel.ID, 8444) {
		t.Fatal("forward eligibility must match the common entry port")
	}
	endpoints, _ := h.inboundEndpoints([]model.NodeInbound{*inbound})
	if len(endpoints) != 1 || endpoints[0].Host != domain || endpoints[0].Port != 8443 {
		t.Fatalf("expected one failover endpoint in subscriptions, got %+v", endpoints)
	}
	assertDNS := func(want string, wantWrites int) {
		t.Helper()
		dnsMu.Lock()
		defer dnsMu.Unlock()
		if address != want || writes != wantWrites {
			t.Fatalf("DNS state %s after %d writes, want %s after %d", address, writes, want, wantWrites)
		}
	}
	round := func(healthy ...string) {
		t.Helper()
		h.reconcileEntryFailover(context.Background(), tunnel.ID, cloudflareEntryDNS, func(_ context.Context, address string) bool {
			host, _, _ := net.SplitHostPort(address)
			for _, ip := range healthy {
				if ip == host {
					return true
				}
			}
			return false
		})
	}
	round(primary, standby)
	round(standby)
	assertDNS(primary, 0)
	round(standby)
	assertDNS(standby, 1)
	round(primary, standby)
	round(primary, standby)
	assertDNS(standby, 1)
	round()
	round()
	assertDNS(standby, 1)
	call(h.tunnelEntryFailoverSave, fmt.Sprintf(`{"tunnelId":%d,"enabled":false}`, tunnel.ID))
	endpoints, _ = h.inboundEndpoints([]model.NodeInbound{*inbound})
	if len(endpoints) != 2 || endpoints[0].Host != primary || endpoints[1].Host != standby {
		t.Fatalf("expected literal entry addresses after disabling, got %+v", endpoints)
	}
	round(primary)
	round(primary)
	assertDNS(standby, 1)
}
