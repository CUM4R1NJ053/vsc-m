# Changelog

All notable changes to **VSC Mobile** will be documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.4.1] - 2026-12-30

> Unified patch release (`package.json`, `companion-ext/package.json`, `android/app/build.gradle` `versionName "0.4.1"` / `versionCode 3`).

### Fixed
- **Sync phone Approve / Revert with VS Code Chat Editing Session:** `POST /api/diffs/approve` and `POST /api/diffs/reject` now notify `companion-ext` (`POST /edits/accept` → `chatEditing.acceptFile`, `POST /edits/reject` → `chatEditing.discardFile`) before staging/reverting in Git, so tapping **Approve** or **Revert** on the phone clears the **Keep / Undo** bar inside VS Code as well (and saves the approved file if its editor buffer was dirty). Mobile notices now confirm `Approved in Git and VS Code` / `Reverted in Git and VS Code` when synced.
- **Safer reject when VS Code Undo deletes a new file first:** `rejectFileDiff()` re-checks `git status` after VS Code Undo and accurately reports `removed` / `untracked` based on disk state.

## [0.4.0] - 2026-12-30

> First **unified-version signed release** (`package.json`, `companion-ext/package.json`, `android/app/build.gradle` `versionName`, and UI badge all aligned to `0.4.0`; Android `versionCode 2`).
> Signing certificate SHA-256 fingerprint: `2B:8B:25:24:54:FD:AE:56:99:4B:D5:BF:C7:BB:86:3A:37:F4:44:D3:A5:2F:CC:F1:33:11:D8:10:8A:30:FD:EF`

### Changed
- **Unified versioning (`0.4.0`):** aligned `package.json`, `companion-ext/package.json`, `companion-ext/extension.js` fallback, `android/app/build.gradle` (`versionName "0.4.0"`, `versionCode 2`), Vite `__APP_VERSION__` define, `index.html`, and the mobile top-bar badge (`VSC v0.4.0 (<vscodeVersion>)`).
- **Automated version gate:** added `scripts/check-versions.mjs` (`npm run check:versions`) and wired it into `.github/workflows/ci.yml` and `.github/workflows/release.yml` so components cannot drift again.
- **Markdown rendering polish (`src/markdown.ts` + `src/markdown.test.ts`):** clickable `[label](url)` links (strictly `http://` / `https://`, blocking `javascript:` / `data:` / `file:`), support for `* `, `- `, `• `, and numbered (`1. `) list items, and single-pass inline tokenization so code spans never swallow links or formatting.

### Fixed
- **Premature empty turn completion on VS Code `1.108`:** VS Code `1.108` serializes in-flight requests (`Pending=0` / `NeedsInput=4`) to `chatSessions/*.json` as `{ value: 2, completedAt: Date.now() }` without `result.timings`. `extractVsCodeRequest()` now ignores `value: 2` as finished/cancelled during live tracking unless a final `result.timings` or `result.errorDetails` is present (while still finalizing historical `value: 2` entries on initial load).
- **Inline file references in VS Code replies:** `extractVsCodeRequest()` now preserves `kind: "inlineReference"` parts as inline code (e.g. `` `tsconfig.json` ``, `` `package.json` ``) instead of leaving blank `(, , )` gaps.
- **Correct latest session selection on VS Code flush:** `readLatestVsCodeChatSession()` now ranks active chat sessions by message timestamp (`lastMessageDate` / last request `timestamp`, falling back to `mtimeMs`) so VS Code flushing an older open tab a few ms later no longer hijacks initial chat selection.

## [0.1.0-beta.4] - 2026-12-30

> Signed Android APK pre-release. Companion VS Code extension version: `0.3.6`. Android `versionName "1.0"` / `versionCode 1`.

### Performance & Live Activity
- **Faster VS Code bridge (`companion-ext` `0.3.6`):** cached `vscode.lm.selectChatModels()` for 60 s and added a fast path for `vendor/id` selectors, cutting ~1.5 s per sent message.
- **Real-time desktop activity streaming:** added loopback `GET /activity/live?since=<seq>` in `companion-ext` (document edits/saves and terminal commands via stable APIs) and native AHP WebSocket push (`chat/activityChanged` + `chat/backgroundWorkSet`) in `host/server.mjs` so live steps appear immediately on mobile without waiting for `/api/overview`.
- **Stat-cached session watcher & faster sync:** cached `sessionId -> filePath` and skipped `JSON.parse` when `mtimeMs` and `size` are unchanged (40.8 ms cold → 1.37 ms hot), reduced `fs.watch` debounce to `60 ms`, and enabled adaptive `350 ms` polling while a turn is active (`1500 ms` idle).
- **Lighter `/api/overview`:** increased Git diff cache TTL to `10 s` (still invalidated immediately on approve/reject and supporting `?fresh=1`) and skipped `git diff --numstat` when working tree is clean.
- **Clearer mobile live status:** displayed live `chatState.activity` and elapsed seconds directly inside the Chat streaming bar (works even in `Lite` mode), read WebSocket-pushed steps first, and added a brief hint after `8 s` explaining VS Code `1.108`'s `onWillSaveState` flush interval (~10–60 s) vs instant word-by-word streaming in `FreeLLMAPI`.

## [0.1.0-beta.3] - 2026-12-30

> First **signed** Android APK pre-release. Companion VS Code extension version: `0.3.5`. Android `versionName "1.0"` / `versionCode 1`.
> Signing certificate SHA-256 fingerprint: `2B:8B:25:24:54:FD:AE:56:99:4B:D5:BF:C7:BB:86:3A:37:F4:44:D3:A5:2F:CC:F1:33:11:D8:10:8A:30:FD:EF`

### Security
- **VS Code extension `0.3.5`:** hid the 8-digit pairing key from passive UI (`statusBar.text`, hover `tooltip`, and QuickPick header `title`). The status bar now shows only `VSC Mobile: ON / PARCIAL / OFF` and the tooltip displays `Key: hidden (click to view or copy)`; the key remains accessible inside the opened control menu (`Clave` / `Key` row and `View status, URL, and key` notification).
- **Signed release APKs enabled in CI/Releases:** configured repository signing secrets and `ENABLE_SIGNED_RELEASE=true`; CI run `52804139055` passed `build-android-release-signed`.

### Added
- Captured and embedded `docs/assets/screenshot-vscode-ext.png` showing `VSC Mobile: ON` in the VS Code status bar with the pairing key hidden.

## [0.1.0-beta.2] - 2026-12-30

> Companion VS Code extension version: `0.3.4`. Android `versionName "1.0"` / `versionCode 1` (debug APK pre-release until permanent release signing secrets are configured).

### Added
- **Inline Chat action dock & diffs sheet:** approve/reject pending commands (`✓ Aprobar` / `Rechazar`) and track active task progress directly above the Chat composer without switching tabs; tap the **`Cambios (N)` / `Changes (N)`** chip inside Chat to review colored green/red diffs and approve/revert right in place.
- **Live agent activity steps in chat** (`fs.watch` + `extractActivitySteps` in `host/server.mjs`): parses tool invocations, edited files, progress messages, thinking notes, warnings, and started MCP servers from VS Code `chatSessions/*.json` and serves them via `/api/overview` (`chatActivity`).
- **Adaptive Lite / Full performance mode** (`src/perf.ts`, `Auto | Lite | Full` toggle in **Activity**): automatically detects low-end phones (`deviceMemory <= 4`, `hardwareConcurrency <= 4`, `saveData`, `prefers-reduced-motion`) to use a 10-turn DOM window, 6.5 s polling, collapsed steps, and reduced animations, while capable phones get a 40-turn window, 2.5 s polling, and auto-expanded live steps.
- **Stable chat pinning & VS Code `/chat/new` sync:** pins each mobile session to its original VS Code `sessionId` (preventing other tabs from hijacking the view), persists the active session across reconnects, triggers `POST /api/chat/new` when starting a new VS Code chat from mobile, and only auto-scrolls when near the bottom (with a **Jump to latest** button when scrolled up).
- **Approve / revert code diffs** (`POST /api/diffs/approve` and `POST /api/diffs/reject`): stage (`git add`) or revert changes (with 2-tap confirmation, safe unstaging for newly added files, single-file unlink for untracked files, directory/symlink refusal, and secret/traversal blocking). Displays `+N`/`-N` totals and `STAGED` / `APROBADO` badges in `Archivos → Cambios`.
- **Language switcher (ES / EN)** in the mobile app (`src/i18n.ts` with `ES | EN` toggle in Connect, Drawer, and Activity) and in the VS Code extension (`vscMobileBridge.language` = `auto` / `es` / `en`, command `vscMobileBridge.toggleLanguage`, bumped to `0.3.4`).
- Client-side EN localization for host-generated status, approval, alert, provider, and terminal labels.
- Markdown rendering support for `*italic*`, horizontal rules (`---`), and tables in chat replies.
- i18n parity and diff approve/reject tests in `src/i18n.test.ts` and `host/remote-control.test.mjs`.

### Fixed
- Serialized Git commands with a 20 s timeout and 2.5 s diff cache in `host/remote-control.mjs` to prevent `Timeout ejecutando git` on Windows when approving diffs during background polling; stripped trailing newlines so untracked files show accurate `+N` line counts.
- Cleaned raw Markdown links (`[](file:///...)` → filename, `[text](url)` → text) and deduplicated consecutive identical steps in `extractActivitySteps()`.

### Changed
- Rewrote public documentation (`README.md`, `README.es.md`, `companion-ext/README.md`, `docs/*.md`) in plain, direct prose and updated extension version references to `0.3.4`.
- Extension now reads its own version dynamically from `companion-ext/package.json`.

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
