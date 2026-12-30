# Changelog

All notable changes to **VSC Mobile** will be documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.1.0-beta.1] - 2026-12-30

> First public pre-release. Companion VS Code extension version: `0.3.3`. Android `versionName "1.0"` / `versionCode 1` (debug APK pre-release until permanent release signing secrets are configured).

### Added
- **Real Git diff viewer** (`Archivos → Cambios`): `GET /api/diffs` and `GET /api/diffs/file` with `+`/`-` counters, `64 KB` cap, path-traversal protection, and secret-file blocking (`.env`, keys, keystores).
- **Human-in-the-loop command approvals** (`Agentes`): `POST /api/approvals/request` and `POST /api/approvals/:id/decide` with risk level (`low`/`medium`/`high`), explicit `Approve` / `Reject`, 10-minute TTL, and idempotency (`409`).
- **Live task progress & commentable plans:** `GET/POST /api/tasks` and `POST /api/tasks/:id/comment` synced from `vscode-chat`, `agente-vsc`, and approvals, with optional forwarding to VS Code chat.
- **Smart alerts ("only when it matters"):** `@capacitor/local-notifications@8.3.2` for task completion and help/approval requests, plus optional `$0` `ntfy` push support (`https://`).
- **Android release loopback network config** (`android/app/src/main/res/xml/network_security_config.xml`) so release APKs keep cleartext disabled globally while still allowing USB `adb reverse` (`127.0.0.1` / `localhost`).
- **Cross-platform `.vsix` packager** (`scripts/package-vsix.mjs`, pure ESM, zero external dependencies) including `README.md` and `LICENSE.txt`.
- **GitHub Release workflow** (`.github/workflows/release.yml`) producing `.apk`, `.vsix`, and `SHA256SUMS.txt` on `v*` tags (draft release; signed when `ENABLE_SIGNED_RELEASE=true` and secrets are configured).
- **Bilingual README** (`README.md` in English, `README.es.md` in Spanish), root `SECURITY.md`, and 10 real Android screenshots (`Infinix X6525`).
- **Unit, security, and integration tests** (`22/22` Vitest tests + `host/e2e-smoke.mjs`).

### Fixed
- Real HTTP/WebSocket security gate in `host/server.mjs` (`Origin` `403`, SHA-256 + `timingSafeEqual`, exponential backoff `429` + `Retry-After` after 5 failures, `AHP_HOST_TOKEN >= 16` chars).
- Markdown heading rendering (`#`–`######`) in chat replies.
- Single-line `.sync-badge` wrapping on narrow mobile screens.
- Consolidated CI to `.github/workflows/ci.yml` and added `vitest.config.ts` isolating repo tests from optional `tools/` submodules.
- Cleaned dead WIP (broken Telegram stubs, mock biometrics, hardcoded local paths, unused files) and fixed `companion-ext/README.md` / `PRIVACY.md` / `CONTRIBUTING.md` accuracy.
