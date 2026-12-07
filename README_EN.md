<div align="center">

<img src="doc/public/logo.png" width="88" alt="FLYX" />

# FLYX

**Modern Traffic Forwarding & Multi-Kernel Proxy Node Panel**

Manage servers, multi-kernel proxy nodes, relay tunnels, subscription distribution, and lightweight multi-user quotas in one clean panel.

[![Release](https://img.shields.io/github/v/release/kure29/flyx?style=flat-square&color=111827)](https://github.com/kure29/flyx/releases)
[![License](https://img.shields.io/github/license/kure29/flyx?style=flat-square&color=2563eb)](LICENSE)
[![Go](https://img.shields.io/badge/Go-1.25-00ADD8?style=flat-square&logo=go&logoColor=white)](go-backend/go.mod)
[![React](https://img.shields.io/badge/React-Vite%20%2B%20Tailwind-61DAFB?style=flat-square&logo=react&logoColor=111827)](vite-frontend/package.json)
[![Telegram Channel](https://img.shields.io/badge/Telegram-Releases-26A5E4?style=flat-square&logo=telegram&logoColor=white)](https://t.me/flyx_notify)
[![Telegram Community](https://img.shields.io/badge/Telegram-Community-26A5E4?style=flat-square&logo=telegram&logoColor=white)](https://t.me/flyx_chat)

[简体中文](README.md) · **English**

[🚀 Live Demo (Admin & User Views)](https://kure29.github.io/flyx/demo/) · [📖 Documentation](https://kure29.github.io/flyx/) · [⚡ Quick Start](https://kure29.github.io/flyx/guide/getting-started) · [📦 Releases](https://github.com/kure29/flyx/releases)

<br />

<img src="doc/public/screenshots/dark-en.png" alt="FLYX Dashboard (Dark & English)" width="960" />

</div>

<details>
<summary>📸 More Screenshots (Overview Light / Nodes / Subscriptions / Multi-User)</summary>

<br />

**Overview (Light Mode)**
<img src="doc/public/screenshots/overview.png" alt="Overview Light" width="960" />

**Nodes & Multi-Kernel Management**
<img src="doc/public/screenshots/nodes.png" alt="Nodes" width="960" />

**Grouped Subscriptions, Tags, Pinning & Batch Actions**
<img src="doc/public/screenshots/subscriptions.png" alt="Subscriptions" width="960" />

**Lightweight Multi-User Quotas**
<img src="doc/public/screenshots/users.png" alt="Users" width="960" />

</details>

---

## ✨ Key Features

- **Multi-Kernel Deployment & Port 443 SNI Multiplexing**: Install and manage **Xray**, **sing-box**, **Snell v4 / v5 / v6**, and **Mieru (`mita`)** per server (two-column kernel cards, one-click dark terminal logs & restart, segmented agent install modal) with one-click presets for VLESS Reality (post-quantum & `xver`), VLESS XHTTP, Hysteria2 (port hopping / Salamander obfs), TUIC, AnyTLS, NaïveProxy, ShadowTLS, Shadowsocks / SS2022, and Mieru. Supports server-range auto port allocation, TCP/UDP L4 port sharing, custom share port overrides, and **agent-native TCP SNI port 443 multiplexing** (share port 443 across multiple proxy protocols and panel HTTPS with wildcard SNI, fallback, and zero-downtime hot reload).
- **Automated TLS Certificates**: Supports self-signed certs, existing server certs, or automatic ACME issuance & renewal via sing-box (HTTP, Cloudflare, and Aliyun DNS).
- **Flexible Relay & Traffic Forwarding**: TCP / UDP port forwarding, encrypted tunnels, multi-hop chains, and **multi-entrance DNS auto-failover** (Cloudflare A-record health probing & automatic failover) powered by GOST, realm, and nftables with real client IP passthrough, inbound allowlists, bidirectional relay/rule rename sync, and per-rule traffic accounting.
- **External Node & Source Import**: Paste share links, Clash / sing-box / Surge configs, or remote subscription URLs to attach relays and include them in subscriptions.
- **Sub-Store-Style Subscriptions & Anti-Sharing**: Bundle, filter, deduplicate, rename, and script nodes in reusable **Node Groups** with **independent direct vs. relay line selection** and **chained proxy auto-select (`url-test`) for relay groups**. Organize large deployments with **independent subscription groups, custom tags, pinning, multi-dimensional filters & sorting, expiry warnings, drag-and-drop ordering, one-click cloning, and batch enable/disable/extend/set-group/reset/tag actions**. Auto-detects client formats (Clash / Mihomo, sing-box, Surge, Shadowrocket, Loon, Quantumult X, Base64), supports per-subscription credentials, quotas, and expiry (including per-subscription Xray Shadowsocks / SS2022 metering), plus **cross-node concurrent online IP limits (alert / auto-resume temp suspend / auto-disable) and 24h subscription pull access logs & IP caps**.
- **Lightweight Multi-User Support**: Create normal users with independent relay tunnel quotas (traffic cap, monthly reset day, max rules, expiry) and assigned subscriptions. Users see a clean self-service portal (`Forwards` & `My Subscriptions`); over-quota or expired rules pause automatically and resume on reset.
- **Latency & Return-Route Monitoring**: Scheduled multi-ISP latency/loss probing, return route detection (CN2 GIA / 9929 / CMIN2), trend charts, and Telegram / Webhook alerts.
- **Public Status Page & Panel Federation**: Built-in public status page (customizable themes, hides IPs and protocols) plus cross-panel federated server sharing.
- **Modern Bilingual UI**: High-density desktop & responsive mobile H5 layouts, comfortable light/dark themes, instant **Chinese / English** switching, Passkey & GitHub OAuth sign-in, JSON / encrypted GitHub Gist backups, and in-panel self-upgrade.

---

## 🧩 Supported Protocols & Clients

| Category | Support |
| --- | --- |
| **Proxy Kernels** | Xray-core · sing-box · Snell v4 / v5 / v6 · Mieru (`mita`) |
| **Protocols** | VLESS (Reality / Vision / WS / gRPC / xHTTP) · VMess · Trojan · Shadowsocks / SS2022 · Hysteria2 (Port Hopping / Salamander) · TUIC · AnyTLS · NaïveProxy · ShadowTLS · Snell · Mieru |
| **Forwarding & Mux** | GOST (TCP / UDP / TLS / WS / WSS / mTLS tunnels) · realm · nftables · Agent-native 443 TCP SNI Mux |
| **Subscription Clients** | Auto-detected: Clash / Mihomo · sing-box · Surge · Stash · Shadowrocket · Loon · Quantumult X · Base64 (with custom templates) |
| **Databases** | SQLite (zero-config default) · PostgreSQL |

---

## 🚀 Quick Deployment

### 1. Install the Panel (Docker required)

```bash
curl -L https://github.com/kure29/flyx/releases/latest/download/panel_install.sh -o panel_install.sh && chmod +x panel_install.sh && ./panel_install.sh
```

Select `1. Install Panel`, then visit `http://<SERVER_IP>:6366`:
- Default credentials: `admin_user` / `admin_user` (you will be prompted to change them on first sign-in)
- As of 3.11.1, the installer can set up HTTPS for your domain with automatic certificate issuance and renewal through Caddy or a certificate you provide. Existing panels can use the installer's HTTPS management menu. [Installation guide](https://kure29.github.io/flyx/guide/install)
- Future upgrades can be triggered directly from **Settings → System & Upgrade**

### 2. Connect Servers (Node Agent)

Open **Servers → New Server** in the panel and run the generated install command on your target Linux server (supports both `systemd` and Docker container deployment).

### 3. Try the Live Demo

No installation needed — open the **[FLYX Live Demo](https://kure29.github.io/flyx/demo/)** and use the floating demo card to switch between **Administrator / User** views and **Chinese / English** in real time.

---

## 📄 License & Disclaimer

- Licensed under **GPLv3** — see [LICENSE](LICENSE) and third-party attributions in [NOTICE](NOTICE).
- This project is intended strictly for personal learning, research, and lawful network administration. Users are solely responsible for complying with applicable laws and regulations.

---

## 🤝 Infrastructure Support

<table>
  <tr>
    <td align="center" valign="middle" width="280">
      <a href="https://www.vultr.com/">
        <img src="https://upload.wikimedia.org/wikipedia/en/b/b6/Vultr_Logo_2026.svg" alt="Vultr" width="175" />
      </a>
    </td>
    <td align="center" valign="middle" width="280">
      <a href="https://ciallonet.works/aff.php?aff=215">
        <img src="https://ciallonet.works/templates/lagom2/assets/img/logo/logo_small.878582245.png" alt="Ciallo Network" width="140" />
      </a>
    </td>
  </tr>
</table>

- Thanks to [Vultr](https://www.vultr.com/) for providing cloud infrastructure credits through its Open Source Credits Program to support the open-source development and maintenance of FLYX.
- Thanks to [Ciallo Network](https://ciallonet.works/aff.php?aff=215) for sponsoring a server for FLYX.

## ⭐ Support the Project (USDT)

Thank you to [@AEFSX](https://github.com/AEFSX) for donating a server to FLYX.

| Network | Address |
| --- | --- |
| **BNB (BEP20)** | `0x736f077bb3717b467d3da1576828dd6cbe089015` |
| **TRC20** | `TWjh5CRZ2qe1NxzPgHWkwLA9zgMUfjijpH` |
| **Polygon** | `0x736f077bb3717b467d3da1576828dd6cbe089015` |
