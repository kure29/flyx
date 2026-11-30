package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"go-backend/internal/store/model"
)

type entryDNSRecord struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Type    string `json:"type"`
	Content string `json:"content"`
	Proxied bool   `json:"proxied"`
}

type entryDNSClient struct {
	base string
	http *http.Client
}

var cloudflareEntryDNS = entryDNSClient{
	base: "https://api.cloudflare.com/client/v4",
	http: &http.Client{
		Timeout:       5 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	},
}

func (c entryDNSClient) request(ctx context.Context, cfg *model.TunnelEntryFailover, method, suffix string, body []byte, result any) error {
	endpoint := c.base + "/zones/" + cfg.ZoneID + "/dns_records" + suffix
	req, err := http.NewRequestWithContext(ctx, method, endpoint, bytes.NewReader(body))
	if err != nil {
		return errors.New("无法构造 Cloudflare 请求")
	}
	req.Header.Set("Authorization", "Bearer "+cfg.APIToken)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := c.http.Do(req)
	if err != nil {
		return errors.New("无法连接 Cloudflare API")
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("Cloudflare API 返回 HTTP %d", res.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(result); err != nil {
		return errors.New("无法解析 Cloudflare 响应")
	}
	return nil
}

func (c entryDNSClient) record(ctx context.Context, cfg *model.TunnelEntryFailover) (entryDNSRecord, error) {
	var res struct {
		Success bool             `json:"success"`
		Result  []entryDNSRecord `json:"result"`
		Info    struct {
			TotalPages int `json:"total_pages"`
		} `json:"result_info"`
	}
	query := url.Values{"per_page": {"100"}, "name.exact": {cfg.Domain}}
	if err := c.request(ctx, cfg, http.MethodGet, "?"+query.Encode(), nil, &res); err != nil {
		return entryDNSRecord{}, err
	}
	if !res.Success || res.Info.TotalPages > 1 {
		return entryDNSRecord{}, errors.New("无法唯一确认 Cloudflare DNS 记录")
	}
	var record entryDNSRecord
	for _, item := range res.Result {
		if !strings.EqualFold(item.Name, cfg.Domain) {
			continue
		}
		switch item.Type {
		case "AAAA", "CNAME":
			return entryDNSRecord{}, errors.New("入口域名不能同时存在 AAAA 或 CNAME 记录")
		case "A":
			if record.ID != "" || item.Proxied || !cloudflareEntryID.MatchString(item.ID) {
				return entryDNSRecord{}, errors.New("入口域名需要一条 DNS-only A 记录")
			}
			record = item
		}
	}
	if record.ID == "" {
		return entryDNSRecord{}, errors.New("入口域名需要一条 DNS-only A 记录")
	}
	if cfg.RecordID != "" && cfg.RecordID != record.ID {
		return entryDNSRecord{}, errors.New("DNS 记录已被替换，请重新保存故障切换配置")
	}
	return record, nil
}

func (c entryDNSClient) update(ctx context.Context, cfg *model.TunnelEntryFailover, ip string) error {
	body, err := json.Marshal(map[string]string{"content": ip})
	if err != nil {
		return err
	}
	var res struct {
		Success bool           `json:"success"`
		Result  entryDNSRecord `json:"result"`
	}
	if err := c.request(ctx, cfg, http.MethodPatch, "/"+cfg.RecordID, body, &res); err != nil {
		return err
	}
	if !res.Success || res.Result.ID != cfg.RecordID || res.Result.Content != ip ||
		!strings.EqualFold(res.Result.Name, cfg.Domain) || res.Result.Type != "A" || res.Result.Proxied {
		return errors.New("Cloudflare 未确认入口地址更新")
	}
	return nil
}
