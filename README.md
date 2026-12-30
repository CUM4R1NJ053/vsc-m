# VSC Mobile

English | **[Español](README.es.md)**

[![CI](https://github.com/CUM4R1NJ053/vsc-m/actions/workflows/ci.yml/badge.svg)](https://github.com/CUM4R1NJ053/vsc-m/actions/workflows/ci.yml)
[![Latest Release](https://img.shields.io/github/v/release/CUM4R1NJ053/vsc-m?include_prereleases&label=release)](https://github.com/CUM4R1NJ053/vsc-m/releases)
[![Downloads](https://img.shields.io/github/downloads/CUM4R1NJ053/vsc-m/total)](https://github.com/CUM4R1NJ053/vsc-m/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE.txt)
[![Node](https://img.shields.io/badge/Node-%3E%3D22.12.0-brightgreen.svg)](https://nodejs.org/)
[![Android](https://img.shields.io/badge/Android-10%2B%20%28API%2029%29-3DDC84.svg)](android/variables.gradle)

**Control your desktop VS Code, AI agents (Copilot and local models), Git diffs, command approvals, and integrated terminal from Android 10+. Self-hosted, free (`$0`), and tested on budget hardware (`Infinix X6525`).**

No cloud account, no telemetry, and no forced VS Code upgrade. Works with VS Code `1.90–1.128.x` through the bridge extension and `1.129+` through AHP.

---

## Demo & Real Screenshots (`Infinix X6525`, Android 13)

<p align="center">
  <img src="docs/assets/demo.gif" alt="VSC Mobile Demo Walkthrough" width="320" />
</p>

| Connect (`ES \| EN`) | Inline Approval in Chat | Live Progress in Chat | Agent Activity Steps |
| :---: | :---: | :---: | :---: |
| ![Connect](docs/assets/screenshot-connect.png) | ![Chat](docs/assets/screenshot-chat.png) | ![Diffs](docs/assets/screenshot-diffs.png) | ![Activity Steps](docs/assets/screenshot-chat-activity.png) |

| Green Diff (`+2`) | Diff Approved (`git add`) | Adaptive Mode + `ES \| EN` | Linked Terminal |
| :---: | :---: | :---: | :---: |
| ![Diff Review](docs/assets/screenshot-diff-review.png) | ![Diff Approved](docs/assets/screenshot-diff-approved.png) | ![Activity](docs/assets/screenshot-activity.png) | ![Terminal](docs/assets/screenshot-terminal.png) |

| Approvals History | Executed Output | Drawer (`ES \| EN`) | Model Picker |
| :---: | :---: | :---: | :---: |
| ![Approvals](docs/assets/screenshot-agents.png) | ![Approved](docs/assets/screenshot-approved.png) | ![Drawer](docs/assets/screenshot-drawer.png) | ![Models](docs/assets/screenshot-models.png) |

<p align="center">
  <img src="docs/assets/screenshot-vscode-ext.png" alt="VSC Mobile ON in VS Code status bar (key hidden)" width="420" />
  <br />
  <sub>VS Code status bar (<code>v0.4.1</code>): pairing key hidden outside the panel</sub>
</p>

---

## Architecture

**AHP** (*Agent Host Protocol*, `@microsoft/agent-host-protocol@1.1.0`) is a JSON-RPC over WebSocket protocol that keeps the mobile app decoupled from your VS Code version.

```mermaid
flowchart LR
    Phone["Android App (Capacitor + Preact)\nor Mobile Chrome (port 5173)"]
    Transport["USB (adb reverse) / Private LAN (debug)\nor Microsoft Dev Tunnel / Tailscale (wss://)"]
    Host["Node.js Host (host/server.mjs)\nSecurity Gate + Port 8765"]
    Ext["VS Code Extension\ncompanion-ext (v0.4.1, 127.0.0.1)"]
    VSC["Desktop VS Code (>= 1.90)\nChat, Models & Terminal"]
    Alerts["Optional Local Alerts\nor ntfy Push (https://)"]

    Phone <-->|AHP + REST /api/*| Transport
    Transport <--> Host
    Host <-->|Bearer Loopback| Ext
    Ext <--> VSC
    Host -.-> Alerts
```

Stack: Preact `10.29.8`, Vite `8.4.5`, TypeScript `5.9.3`, Capacitor `8.7.1`, and Node.js `>= 22.12.0`. The UI supports **English and Spanish** (`ES | EN` toggle in the app and `vscMobileBridge.language` in the VS Code extension) and **adaptive performance** (`Auto | Lite | Full`) so budget Android phones stay responsive while capable phones get faster polling and expanded live steps.

---

## Security and Limits

- **Loopback by default, two-tier auth:** `host/server.mjs` binds only to `127.0.0.1:8765` unless you enable `allowLan`. Local USB/LAN uses a persistent **8-digit key** (`.vsc-bridge/host-auth.json`). Public tunnels (including Dev Tunnel `--allow-anonymous`) require **`AHP_HOST_TOKEN`** (`>= 16` chars, `32+` random bytes recommended).
- **Constant-time check and rate limit:** tokens are compared with SHA-256 + `crypto.timingSafeEqual`. After **5 failed attempts**, an IP gets **`HTTP 429` + `Retry-After`** with exponential backoff (1 to 64 min). Unknown `Origin` headers get **`HTTP 403`** on HTTP, CORS preflight, and WebSocket upgrades.
- **File denylist and 64 KB cap:** the file browser and Git diff viewer cap previews at **`64 KB`**, reject path traversal (`400`), and block `.env`, `.env.*`, `*.jks`, `*.keystore`, `*.pem`, `*.p12`, `*.pfx`, and `id_rsa*` (`403`).
- **Manual approvals:** proposed commands never run on their own. You see the risk tag (`low`/`medium`/`high`), full command, and `cwd` before tapping **Approve**. `npm audit --omit=dev` currently reports **`0 vulnerabilities`**.

> **Caveats:** approved commands and the linked terminal run with your desktop user's permissions. When *Remember this device* is checked, keys are stored in WebView `localStorage` (`AndroidKeyStore` + biometrics are still pending). Rotate access anytime with `npm run host -- --rotate-key` and tap **Forget saved key** on the phone.

Read [SECURITY.md](SECURITY.md) (English) · [docs/SECURITY.md](docs/SECURITY.md) (Spanish) · [PRIVACY.md](PRIVACY.md).

---

## Quick Start

### Requirements

- **PC:** Node.js `>= 22.12.0`, Git, VS Code `>= 1.90.0` (tested on `1.108.2`), and ADB (`platform-tools`) for USB.
- **Phone:** Android `10+` (`minSdk=29`, `targetSdk=36`, Chromium WebView `77+`).

### Option A: GitHub Releases (pre-built)

Download the latest signed release ([**`v0.4.1`**](https://github.com/CUM4R1NJ053/vsc-m/releases/tag/v0.4.1)) or browse all [**Releases**](https://github.com/CUM4R1NJ053/vsc-m/releases):
- `vsc-mobile-release.apk` *(signed APK; if upgrading from an older debug APK, uninstall the debug APK once first)*
- `vsc-mobile-bridge-0.4.1.vsix` (install with `code --install-extension vsc-mobile-bridge-0.4.1.vsix --force`)
- `SHA256SUMS.txt` (verify checksums before installing)

Signing certificate SHA-256 fingerprint: `2B:8B:25:24:54:FD:AE:56:99:4B:D5:BF:C7:BB:86:3A:37:F4:44:D3:A5:2F:CC:F1:33:11:D8:10:8A:30:FD:EF`

Then reload VS Code (`Ctrl+Shift+P` → `Developer: Reload Window`), click `VSC Mobile: ON` in the status bar to view/copy the 8-digit key, and connect.

### Option B: Build from Source (USB / Dev Mode)

1. **Clone and install dependencies:**
   ```bash
   git clone https://github.com/CUM4R1NJ053/vsc-m.git
   cd vsc-m
   npm install
   ```

2. **Package and install the VS Code extension (`v0.4.1`):**
   - **Cross-platform (Windows, macOS, Linux, Node 22+):**
     ```bash
     node scripts/package-vsix.mjs
     code --install-extension "dist/vsc-mobile-bridge-0.4.1.vsix" --force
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
   - Click **`VSC Mobile: ON`** in the VS Code status bar to view/copy the **8-digit key** (hidden from the bar itself), paste it into the app, and tap **Connect**.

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

- ✅ **Ready & tested:** Unified **`v0.4.1`** release (app, host, Android `versionCode 3`, and VS Code extension enforced by `check:versions`), synced VS Code chat (pinned session + timestamp ranking + `/chat/new` sync) & model picker, **inline Chat action dock** (approve/reject commands, live task progress, and **`Changes (N)`** diff sheet synced with VS Code **Keep / Undo**), real Git diff viewer (`64 KB`, secret blocking, exact `+N`/`-N`, `git add` + `chatEditing.acceptFile` and 2-tap revert + `chatEditing.discardFile`), live desktop activity over WebSocket (`chat/activityChanged` + `chat/backgroundWorkSet`), adaptive `Auto | Lite | Full` performance mode, `ES | EN` language switcher (key hidden from status bar), **signed Android release APK**, 2-way linked terminal, offline queue (never auto-sends), brute-force protection (`429`), Android local notifications (`@capacitor/local-notifications@8.3.2`) + optional `ntfy` push, full Markdown (clickable safe links, bullets/numbered lists, tables, italics, rules), cross-platform `.vsix` packager, `35/35` Vitest tests + E2E smoke test.
- 🟡 **In progress:** Firebase push (`google-services.json` not configured), device compatibility matrix (tested on Android 13 so far).
- 🔴 **Planned:** `AndroidKeyStore` + `BiometricPrompt` credential vault (permission reserved, not active yet), QR code pairing UI (`qrcode`/`jsqr` already installed), macOS/Linux `.sh` extension installer.

---

## Repository Structure

| Path | Purpose |
| :--- | :--- |
| `src/` | Preact + TypeScript mobile UI, AHP client, offline queue, local alerts, unit tests |
| `host/` | Node.js AHP server (`server.mjs`), remote-control API (`remote-control.mjs`), security & E2E tests |
| `companion-ext/` | VS Code extension (`local.vsc-mobile-bridge` `v0.4.1`) for 1-click lifecycle and loopback bridge |
| `android/` | Capacitor `8.7.1` Android project (`minSdk=29`, `targetSdk=36`, release loopback network config) |
| `scripts/` | Cross-platform `.vsix` packager (`package-vsix.mjs`), PowerShell installer, SDK pin checker, setup helper |
| `docs/` | Guides (`INSTALLATION`, `CONNECTIONS`, `ARCHITECTURE`, `SECURITY`, `TROUBLESHOOTING`, `ROADMAP`) and screenshots |
| `templates/` | Optional `copilot-instructions.md` style guide template |
| `tools/` | Optional developer submodules (`Decepticon`, `nanolize`, `ruflo`), not required to run VSC Mobile |

---

## Contributing & Changelog

See [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md). Verification commands:

```bash
npm run typecheck && npm test && npm run test:e2e && npm run build && npm run check:android
```

---

## Origin

I started this because I wanted to control desktop VS Code and my AI agents from my phone, and Google's mobile Antigravity app needed a newer Android version than my device supports. So I put together an open-source, self-hosted client that works on Android 10+ for `$0`.

---

## License

[MIT](LICENSE.txt) © 2026 Jose Cumarin (CUM4R1NJ053).
