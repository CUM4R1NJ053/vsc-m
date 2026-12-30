# VSC Mobile

English | **[Español](README.es.md)**

[![CI](https://github.com/CUM4R1NJ053/vsc-m/actions/workflows/ci.yml/badge.svg)](https://github.com/CUM4R1NJ053/vsc-m/actions/workflows/ci.yml)
[![Latest Release](https://img.shields.io/github/v/release/CUM4R1NJ053/vsc-m?include_prereleases&label=release)](https://github.com/CUM4R1NJ053/vsc-m/releases)
[![Downloads](https://img.shields.io/github/downloads/CUM4R1NJ053/vsc-m/total)](https://github.com/CUM4R1NJ053/vsc-m/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE.txt)
[![Node](https://img.shields.io/badge/Node-%3E%3D22.12.0-brightgreen.svg)](https://nodejs.org/)
[![Android](https://img.shields.io/badge/Android-10%2B%20%28API%2029%29-3DDC84.svg)](android/variables.gradle)

**Control your real desktop VS Code, AI agents (Copilot & local models), Git diffs, command approvals, and integrated terminal from any Android 10+ phone — 100% self-hosted, `$0` infrastructure, smooth even on budget hardware (`Infinix X6525`).**

No cloud account. No telemetry. No mandatory VS Code upgrade (works with classic `1.90–1.128.x` via the bridge extension and modern `1.129+` via AHP).

---

## Demo & Real Screenshots (`Infinix X6525`, Android 13)

<p align="center">
  <img src="docs/assets/demo.gif" alt="VSC Mobile Demo Walkthrough" width="320" />
</p>

| Connect | Synced Chat + Alert | Git Diff Review | Command Approvals |
| :---: | :---: | :---: | :---: |
| ![Connect](docs/assets/screenshot-connect.png) | ![Chat](docs/assets/screenshot-chat.png) | ![Diffs](docs/assets/screenshot-diffs.png) | ![Approvals](docs/assets/screenshot-agents.png) |

| Executed + Live Progress | Linked Terminal | Activity + Alerts | Model Picker |
| :---: | :---: | :---: | :---: |
| ![Approved](docs/assets/screenshot-approved.png) | ![Terminal](docs/assets/screenshot-terminal.png) | ![Activity](docs/assets/screenshot-activity.png) | ![Models](docs/assets/screenshot-models.png) |

---

## Architecture at a Glance

**AHP** (*Agent Host Protocol*, `@microsoft/agent-host-protocol@1.1.0`) is a JSON-RPC over WebSocket protocol that lets the mobile app talk to agents, sessions, files, and terminals independently of your VS Code version.

```mermaid
flowchart LR
    Phone["Android App (Capacitor + Preact)\nor Mobile Chrome (port 5173)"]
    Transport["USB (adb reverse) / Private LAN (debug)\nor Microsoft Dev Tunnel / Tailscale (wss://)"]
    Host["Node.js Host (host/server.mjs)\nSecurity Gate + Port 8765"]
    Ext["VS Code Extension\ncompanion-ext (v0.3.3, 127.0.0.1)"]
    VSC["Desktop VS Code (>= 1.90)\nChat, Models & Terminal"]
    Alerts["Optional Local Alerts\nor ntfy Push (https://)"]

    Phone <-->|AHP + REST /api/*| Transport
    Transport <--> Host
    Host <-->|Bearer Loopback| Ext
    Ext <--> VSC
    Host -.-> Alerts
```

Built with **Preact `10.29.8`**, **Vite `8.4.5`**, **TypeScript `5.9.3`**, **Capacitor `8.7.1`**, and **Node.js `>= 22.12.0`**.

---

## Why It's Secure (and Honest Limits)

- **Loopback by default & two-tier auth:** `host/server.mjs` listens only on `127.0.0.1:8765` unless you opt into `allowLan`. Local USB/LAN uses a persistent **8-digit key** (`.vsc-bridge/host-auth.json`); public tunnels (including Dev Tunnel `--allow-anonymous`) require **`AHP_HOST_TOKEN` (`>= 16` chars; `32+` random bytes recommended)**.
- **Constant-time verification & brute-force lockout:** tokens are checked with SHA-256 + `crypto.timingSafeEqual`. After **5 failed attempts**, the IP receives **`HTTP 429` + `Retry-After`** with exponential backoff (1–64 min). Unknown `Origin` headers are blocked with **`HTTP 403`** across HTTP, CORS preflight, and WebSocket upgrades.
- **Secret denylist & 64 KB cap:** the file browser and Git diff viewer cap previews at **`64 KB`**, block path traversal (`400`), and deny `.env`, `.env.*`, `*.jks`, `*.keystore`, `*.pem`, `*.p12`, `*.pfx`, and `id_rsa*` (`403`).
- **Human-in-the-loop approvals & supply chain:** proposed commands never auto-run — you inspect the risk badge (`low`/`medium`/`high`), full command, and `cwd` before tapping **Approve**. Production dependencies pass `npm audit --omit=dev` with **`0 vulnerabilities`**.

> **Honest caveats:** Approved commands and the linked terminal run with your desktop user's shell permissions. When *Remember this device* is enabled, keys are currently stored in WebView `localStorage` (hardware-backed `AndroidKeyStore` + biometrics are on the roadmap). Rotate or revoke access anytime with `npm run host -- --rotate-key` and tap **Forget saved key** on the phone.

Read [SECURITY.md](SECURITY.md) (English) · [docs/SECURITY.md](docs/SECURITY.md) (Spanish) · [PRIVACY.md](PRIVACY.md).

---

## Quick Start

### Requirements

- **PC:** Node.js `>= 22.12.0`, Git, VS Code `>= 1.90.0` (tested on `1.108.2`), and ADB (`platform-tools`) for USB.
- **Phone:** Android `10+` (`minSdk=29`, `targetSdk=36`, Chromium WebView `77+`).

### Option A — End Users (GitHub Releases)

Download the latest pre-release ([**`v0.1.0-beta.1`**](https://github.com/CUM4R1NJ053/vsc-m/releases/tag/v0.1.0-beta.1)) or browse all [**Releases**](https://github.com/CUM4R1NJ053/vsc-m/releases):
- `vsc-mobile-debug.apk` *(unsigned/debug pre-release until a permanent signing keystore is configured)*
- `vsc-mobile-bridge-0.3.3.vsix` (VS Code extension, install with `code --install-extension vsc-mobile-bridge-0.3.3.vsix --force`)
- `SHA256SUMS.txt` (verify checksums before installing)

Then reload VS Code (`Ctrl+Shift+P` → `Developer: Reload Window`) and connect using the 8-digit key shown in the VS Code status bar.

### Option B — From Source (USB / Dev Mode)

1. **Clone and install dependencies:**
   ```bash
   git clone https://github.com/CUM4R1NJ053/vsc-m.git
   cd vsc-m
   npm install
   ```

2. **Package and install the VS Code extension (`v0.3.3`):**
   - **Cross-platform (Windows, macOS, Linux — Node 22+):**
     ```bash
     node scripts/package-vsix.mjs
     code --install-extension "dist/vsc-mobile-bridge-0.3.3.vsix" --force
     ```
   - **Windows PowerShell shortcut (packages + installs in one step):**
     ```powershell
     .\scripts\pack-extension.ps1 -Install -Force
     ```
   Reload VS Code (`Ctrl+Shift+P` → `Developer: Reload Window`).

3. **Start the host and web dev server:**
   *(Skip this step if you let `VSC Mobile Bridge` auto-start them for you.)*
   ```bash
   npm run host   # AHP + /api/* server on ws://127.0.0.1:8765
   npm run dev    # Web UI dev server on http://127.0.0.1:5173
   ```

4. **Forward USB ports and connect your phone:**
   ```bash
   adb reverse tcp:5173 tcp:5173
   adb reverse tcp:8765 tcp:8765
   ```
   - **Web / Dev flow (no APK needed):** open `http://127.0.0.1:5173/` in Chrome on Android.
   - **Native Android APK flow (Capacitor):** install the APK from CI / Releases (only `tcp:8765` is required because the web bundle is embedded inside the APK).
   - Paste the **8-digit key** shown in the VS Code status bar (`VSC Mobile: ON`) and tap **Connect**.

---

## Connection Modes

| Mode | Best for | Encryption | How to enable |
| :--- | :--- | :---: | :--- |
| **USB (`adb reverse`)** | At your desk (default) | USB loopback | Plug in cable + `adb reverse tcp:8765 tcp:8765` |
| **Local Wi-Fi / LAN** | Trusted home network *(debug APK)* | None (`ws://` LAN) | VS Code menu → **Modo Red local (LAN)** |
| **Microsoft Dev Tunnel** | Outside your network | TLS (`wss://`) | Set `AHP_HOST_TOKEN` (`>= 16` chars) → **Dev Tunnel** |
| **Tailscale / External Tunnel** | Mobile data (`4G/5G`) | WireGuard + `wss://` | See [docs/CONNECTIONS.md](docs/CONNECTIONS.md) |

> Release APKs disable cleartext globally and allow plain `ws://` **only** on loopback (`127.0.0.1` / `localhost`). Any remote host must use `wss://`.

---

## Project Status

- ✅ **Ready & tested:** Synced VS Code chat & model picker, real Git diff viewer (`64 KB`, secret blocking), human-in-the-loop command approvals (`Approve`/`Reject` + risk tags), live task progress & commentable plans, 2-way linked terminal, offline queue (never auto-sends), brute-force protection (`429`), Android local notifications (`@capacitor/local-notifications@8.3.2`) + optional `ntfy` push, cross-platform `.vsix` packager, `22/22` Vitest tests + E2E smoke test.
- 🟡 **In progress:** First signed GitHub Release (`release.yml` ready; awaiting repository keystore secrets), Firebase push (`google-services.json` not configured), device compatibility matrix (tested on Android 13 so far).
- 🔴 **Planned:** `AndroidKeyStore` + `BiometricPrompt` credential vault (permission reserved, not active yet), QR code pairing UI (`qrcode`/`jsqr` already installed), macOS/Linux `.sh` extension installer.

---

## Repository Structure

| Path | Purpose |
| :--- | :--- |
| `src/` | Preact + TypeScript mobile UI, AHP client, offline queue, local alerts, unit tests |
| `host/` | Node.js AHP server (`server.mjs`), remote-control API (`remote-control.mjs`), security & E2E tests |
| `companion-ext/` | VS Code extension (`local.vsc-mobile-bridge` `v0.3.3`) for 1-click lifecycle and loopback bridge |
| `android/` | Capacitor `8.7.1` Android project (`minSdk=29`, `targetSdk=36`, release loopback network config) |
| `scripts/` | Cross-platform `.vsix` packager (`package-vsix.mjs`), PowerShell installer, SDK pin checker, setup helper |
| `docs/` | Detailed guides (`INSTALLATION`, `CONNECTIONS`, `ARCHITECTURE`, `SECURITY`, `TROUBLESHOOTING`, `ROADMAP`), screenshots, historical reports |
| `templates/` | Optional `copilot-instructions.md` style guide template |
| `tools/` | Optional developer submodules (`Decepticon`, `nanolize`, `ruflo`) — not required to run VSC Mobile |

---

## Contributing & Changelog

See [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md). Verification commands:

```bash
npm run typecheck && npm test && npm run test:e2e && npm run build && npm run check:android
```

---

## Creator's Note (Origin Story)

This project started out of necessity. I wanted to control my real desktop VS Code and AI agents from my Android phone, and when Google released **Antigravity** for mobile, it required newer OS versions and wasn't compatible with my device. Instead of waiting, I built an open-source, self-hosted alternative that runs on any Android 10+ phone, costs `$0`, and gives you full control without giving up ownership of your code.

---

## License

[MIT](LICENSE.txt) — © 2026 Jose Cumarin (CUM4R1NJ053).
