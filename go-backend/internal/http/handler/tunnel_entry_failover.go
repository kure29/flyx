package handler

import (
	"context"
	"errors"
	"log"
	"net"
	"net/http"
	"net/netip"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"go-backend/internal/http/response"
	"go-backend/internal/store/model"
)

const entryFailoverInterval = 30 * time.Second
const entryFailoverConfirmations = 2

var cloudflareEntryID = regexp.MustCompile(`^[0-9a-f]{32}$`)
var entryDNSLabel = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)

type entryFailoverProbe struct {
	NodeID    int64  `json:"nodeId"`
	Name      string `json:"name"`
	IP        string `json:"ip"`
	Reachable bool   `json:"reachable"`
	successes int
	failures  int
}

type entryFailoverState struct {
	ActiveIP     string               `json:"activeIP,omitempty"`
	LastCheckAt  int64                `json:"lastCheckAt,omitempty"`
	LastSwitchAt int64                `json:"lastSwitchAt,omitempty"`
	Error        string               `json:"error,omitempty"`
	Entries      []entryFailoverProbe `json:"entries,omitempty"`
}

type entryFailoverRequest struct {
	TunnelID int64  `json:"tunnelId"`
	Enabled  bool   `json:"enabled"`
	Domain   string `json:"domain"`
	ZoneID   string `json:"zoneId"`
	APIToken string `json:"apiToken"`
	Port     int    `json:"port"`
}

func validEntryDomain(domain string) bool {
	if len(domain) > 253 || !strings.Contains(domain, ".") {
		return false
	}
	if _, err := netip.ParseAddr(domain); err == nil {
		return false
	}
	for _, label := range strings.Split(domain, ".") {
		if !entryDNSLabel.MatchString(label) {
			return false
		}
	}
	return true
}

func (h *Handler) entryFailoverCandidates(tunnelID int64, port int) ([]entryFailoverProbe, error) {
	tunnel, err := h.repo.GetTunnelRecord(tunnelID)
	if err != nil {
		return nil, err
	}
	if tunnel == nil || tunnel.Status != 1 {
		return nil, errors.New("隧道不存在或未启用")
	}
	ids, err := h.repo.TunnelEntryNodeIDs(tunnelID)
	if err != nil {
		return nil, err
	}
	if len(ids) < 2 {
		return nil, errors.New("至少需要两个入口服务器")
	}
	entries := make([]entryFailoverProbe, 0, len(ids))
	seen := make(map[netip.Addr]bool, len(ids))
	for _, id := range ids {
		node, err := h.repo.GetNodeByID(id)
		if err != nil {
			return nil, err
		}
		if node == nil {
			return nil, errors.New("入口服务器不存在")
		}
		ip, err := netip.ParseAddr(firstNonEmpty(node.ServerIPV4.String, node.ServerIP))
		if err != nil || !ip.Is4() || !ip.IsGlobalUnicast() || ip.IsPrivate() || seen[ip] {
			return nil, errors.New("每个入口必须配置不同的公网 IPv4 地址")
		}
		seen[ip] = true
		entries = append(entries, entryFailoverProbe{NodeID: id, Name: node.Name, IP: ip.String()})
	}
	sharedPort, err := h.repo.HasSharedEntryProbePort(tunnelID, port, ids)
	if err != nil {
		return nil, err
	}
	if !sharedPort {
		return nil, errors.New("探测端口必须属于在所有入口上使用相同端口的一条启用转发规则")
	}
	return entries, nil
}

func findEntryByIP(entries []entryFailoverProbe, ip string) *entryFailoverProbe {
	for i := range entries {
		if entries[i].IP == ip {
			return &entries[i]
		}
	}
	return nil
}

func (h *Handler) tunnelEntryFailoverGet(w http.ResponseWriter, r *http.Request) {
	id := idFromBody(r, w)
	if id <= 0 {
		return
	}
	cfg, err := h.repo.EntryFailover(id)
	if err != nil {
		response.WriteJSON(w, response.ErrDefault("读取入口切换配置失败"))
		return
	}
	if cfg == nil {
		response.WriteJSON(w, response.OK(map[string]bool{"enabled": false}))
		return
	}
	state, _ := h.entryFailoverStates.Load(id)
	response.WriteJSON(w, response.OK(map[string]any{
		"enabled": true, "domain": cfg.Domain, "zoneId": cfg.ZoneID,
		"port": cfg.Port, "state": state,
	}))
}

func (h *Handler) tunnelEntryFailoverSave(w http.ResponseWriter, r *http.Request) {
	var req entryFailoverRequest
	if r.Method != http.MethodPost || decodeJSON(r.Body, &req) != nil || req.TunnelID <= 0 {
		response.WriteJSON(w, response.ErrDefault("请求参数错误"))
		return
	}
	lock := &h.entryFailoverLocks[req.TunnelID%int64(len(h.entryFailoverLocks))]
	lock.Lock()
	defer lock.Unlock()

	if !req.Enabled {
		if err := h.repo.DeleteEntryFailover(req.TunnelID); err != nil {
			response.WriteJSON(w, response.ErrDefault("关闭入口切换失败"))
			return
		}
		h.entryFailoverStates.Delete(req.TunnelID)
		response.WriteJSON(w, response.OKEmpty())
		return
	}

	domain := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(req.Domain)), ".")
	zoneID := strings.ToLower(strings.TrimSpace(req.ZoneID))
	if !validEntryDomain(domain) || !cloudflareEntryID.MatchString(zoneID) || req.Port < 1 || req.Port > 65535 {
		response.WriteJSON(w, response.ErrDefault("请检查入口域名、Cloudflare Zone ID 和 TCP 探测端口"))
		return
	}
	// The Agent's connection address must keep pointing at the panel.
	panelAddr, err := h.repo.GetConfigByName("ip")
	if err != nil {
		response.WriteJSON(w, response.ErrDefault("无法核对面板后端地址"))
		return
	}
	if panelAddr != nil {
		panelHost := processServerAddress(panelAddr.Value)
		if host, _, err := net.SplitHostPort(panelHost); err == nil {
			panelHost = host
		}
		if strings.EqualFold(strings.TrimSuffix(panelHost, "."), domain) {
			response.WriteJSON(w, response.ErrDefault("请使用专用入口域名，不能使用面板后端地址"))
			return
		}
	}
	entries, err := h.entryFailoverCandidates(req.TunnelID, req.Port)
	if err != nil {
		response.WriteJSON(w, response.ErrDefault(err.Error()))
		return
	}
	token := strings.TrimSpace(req.APIToken)
	if token == "" {
		old, err := h.repo.EntryFailover(req.TunnelID)
		if err != nil {
			response.WriteJSON(w, response.ErrDefault("读取入口切换配置失败"))
			return
		}
		if old != nil && old.ZoneID == zoneID {
			token = old.APIToken
		}
	}
	if token == "" || len(token) > 512 || strings.ContainsAny(token, " \t\r\n") {
		response.WriteJSON(w, response.ErrDefault("请填写有效的 Cloudflare API Token"))
		return
	}
	cfg := &model.TunnelEntryFailover{TunnelID: req.TunnelID, Domain: domain, ZoneID: zoneID, APIToken: token, Port: req.Port}
	record, err := cloudflareEntryDNS.record(r.Context(), cfg)
	if err != nil {
		response.WriteJSON(w, response.ErrDefault(err.Error()))
		return
	}
	if findEntryByIP(entries, record.Content) == nil {
		response.WriteJSON(w, response.ErrDefault("DNS 记录当前必须指向该隧道的一个入口"))
		return
	}
	cfg.RecordID = record.ID
	if err := h.repo.SaveEntryFailover(cfg); err != nil {
		response.WriteJSON(w, response.ErrDefault("保存入口切换失败，请确认域名未被其他隧道使用"))
		return
	}
	h.entryFailoverStates.Store(req.TunnelID, entryFailoverState{ActiveIP: record.Content})
	response.WriteJSON(w, response.OKEmpty())
}

func (h *Handler) runEntryFailoverLoop(ctx context.Context) {
	defer h.jobsWG.Done()
	timer := time.NewTicker(entryFailoverInterval)
	defer timer.Stop()
	for {
		if ctx.Err() != nil {
			return
		}
		ids, err := h.repo.ListEntryFailoverTunnelIDs()
		if err != nil {
			log.Printf("entry failover configurations could not be loaded: %v", err)
		}
		for _, id := range ids {
			if ctx.Err() != nil {
				return
			}
			h.reconcileEntryFailover(ctx, id, cloudflareEntryDNS, probeEntryTCP)
		}
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
	}
}

func probeEntryTCP(ctx context.Context, address string) bool {
	dialer := net.Dialer{Timeout: 3 * time.Second}
	conn, err := dialer.DialContext(ctx, "tcp4", address)
	if err != nil {
		return false
	}
	conn.Close()
	return true
}

func (h *Handler) reconcileEntryFailover(ctx context.Context, id int64, dns entryDNSClient, probe func(context.Context, string) bool) {
	lock := &h.entryFailoverLocks[id%int64(len(h.entryFailoverLocks))]
	lock.Lock()
	defer lock.Unlock()

	cfg, err := h.repo.EntryFailover(id)
	if err != nil || cfg == nil {
		h.entryFailoverStates.Delete(id)
		return
	}
	value, _ := h.entryFailoverStates.Load(id)
	previous, _ := value.(entryFailoverState)
	state := entryFailoverState{
		ActiveIP: previous.ActiveIP, LastCheckAt: time.Now().UnixMilli(), LastSwitchAt: previous.LastSwitchAt,
	}
	defer func() { h.entryFailoverStates.Store(id, state) }()
	entries, err := h.entryFailoverCandidates(id, cfg.Port)
	if err != nil {
		state.Error = err.Error()
		return
	}
	var probes sync.WaitGroup
	for i := range entries {
		entry := &entries[i]
		probes.Go(func() {
			entry.Reachable = probe(ctx, net.JoinHostPort(entry.IP, strconv.Itoa(cfg.Port)))
			old := findEntryByIP(previous.Entries, entry.IP)
			if entry.Reachable {
				entry.successes = 1
				if old != nil && old.NodeID == entry.NodeID {
					entry.successes = min(old.successes+1, entryFailoverConfirmations)
				}
			} else {
				entry.failures = 1
				if old != nil && old.NodeID == entry.NodeID {
					entry.failures = min(old.failures+1, entryFailoverConfirmations)
				}
			}
		})
	}
	probes.Wait()
	state.Entries = entries
	if ctx.Err() != nil {
		return
	}
	record, err := dns.record(ctx, cfg)
	if err != nil {
		state.Error = err.Error()
		return
	}
	state.ActiveIP = record.Content
	active := findEntryByIP(entries, record.Content)
	if active == nil {
		state.Error = "DNS 地址不在当前入口列表中，已停止自动修改"
		return
	}
	if active.failures < entryFailoverConfirmations {
		return
	}
	for _, entry := range entries {
		if entry.successes < entryFailoverConfirmations {
			continue
		}
		// Delete and restore can remove the enrollment during a probe round.
		current, err := h.repo.EntryFailover(id)
		if err != nil || current == nil || *current != *cfg {
			return
		}
		if err := dns.update(ctx, cfg, entry.IP); err != nil {
			state.Error = err.Error()
			return
		}
		state.ActiveIP = entry.IP
		state.LastSwitchAt = time.Now().UnixMilli()
		return
	}
	state.Error = "没有确认健康的备用入口，DNS 记录保持原状"
}
