# Security Policy

**VSC Mobile** runs a local WebSocket/HTTP server (`host/server.mjs`) that can execute shell commands after explicit approval and read workspace files. We treat security issues seriously and publish honest limits rather than vague claims.

---

## Supported Versions

| Component | Version | Security fixes |
| :--- | :--- | :---: |
| App / Host (`package.json`) | `0.1.x` (`main`) | ✅ |
| VS Code Extension (`companion-ext`) | `0.3.x` | ✅ |
| Older snapshots | `< 0.1.0` | ❌ |

---

## Built-in Protections (verified in code)

- **Loopback by default:** `host/server.mjs` binds to `127.0.0.1:8765` unless you opt into `AHP_HOST_BIND=0.0.0.0` or `vscMobileBridge.allowLan: true`.
- **Two-tier authentication:** 8-digit persistent key (`.vsc-bridge/host-auth.json`) for USB/trusted LAN; `AHP_HOST_TOKEN` (`>= 16` chars required; `32+` random bytes recommended) for public tunnels (`devtunnel` refuses to start with `--allow-anonymous` without it).
- **Constant-time comparison & brute-force lockout:** tokens are compared via SHA-256 + `crypto.timingSafeEqual`. After 5 consecutive failed attempts per IP, requests return `HTTP 429` with `Retry-After` using exponential backoff (1 min up to 64 min).
- **Strict Origin & CORS checks:** HTTP, preflight `OPTIONS`, and WebSocket upgrades reject unknown `Origin` headers with `HTTP 403`.
- **Read-only explorer & secret denylist:** file previews and Git diffs are capped at `64 KB`, reject path traversal (`400`), and block `.env`, `.env.*`, `*.jks`, `*.keystore`, `*.pem`, `*.p12`, `*.pfx`, and `id_rsa*` (`403`).
- **Human-in-the-loop approvals:** proposed commands never run automatically. Every command shows risk level (`low`/`medium`/`high`), full command, and `cwd` before you tap **Approve**.
- **Release network security:** Android release builds disable cleartext globally and only allow loopback (`127.0.0.1` / `localhost`) for USB `adb reverse`. Public endpoints always require `wss://`.
- **Zero known production dependency vulnerabilities:** `npm audit --omit=dev` reports `0 vulnerabilities` (as of 2026-12-30).

---

## Known Limitations (read before exposing beyond USB)

- **Terminal & approved commands have user-level shell access** on your PC, even though the file browser/diff viewer blocks `.env` and key files.
- **`localStorage` credential storage:** when *Remember this device* is enabled, the key is stored in WebView `localStorage`. Migration to `AndroidKeyStore` + `BiometricPrompt` is planned on the roadmap (`USE_BIOMETRIC` permission is reserved in `AndroidManifest.xml` and not active yet).
- **Revoke / rotate access immediately:** run `npm run host -- --rotate-key` (or use **Rotate fixed key** in VS Code), and tap **Forget saved key** on any lost or shared phone.

---

## Reporting a Vulnerability

Please **do not** open a public GitHub Issue with exploit details, tokens, or credentials.

1. Use **GitHub Private Vulnerability Reporting** under the repository's **Security → Advisories** tab (recommended if enabled), or
2. Contact the maintainer directly via [CUM4R1NJ053 on GitHub](https://github.com/CUM4R1NJ053).

Include affected component (`app`, `host`, or `companion-ext`), reproduction steps, and expected impact. Please remove all real keys or private file paths before sending logs.

For the full Spanish security model and threat matrix, see [docs/SECURITY.md](docs/SECURITY.md).
