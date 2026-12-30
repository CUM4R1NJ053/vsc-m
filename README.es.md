# VSC Mobile

[English](README.md) | **Español**

[![CI](https://github.com/CUM4R1NJ053/vsc-m/actions/workflows/ci.yml/badge.svg)](https://github.com/CUM4R1NJ053/vsc-m/actions/workflows/ci.yml)
[![Latest Release](https://img.shields.io/github/v/release/CUM4R1NJ053/vsc-m?include_prereleases&label=release)](https://github.com/CUM4R1NJ053/vsc-m/releases)
[![Downloads](https://img.shields.io/github/downloads/CUM4R1NJ053/vsc-m/total)](https://github.com/CUM4R1NJ053/vsc-m/releases)
[![Licencia: MIT](https://img.shields.io/badge/Licencia-MIT-blue.svg)](LICENSE.txt)
[![Node](https://img.shields.io/badge/Node-%3E%3D22.12.0-brightgreen.svg)](https://nodejs.org/)
[![Android](https://img.shields.io/badge/Android-10%2B%20%28API%2029%29-3DDC84.svg)](android/variables.gradle)

**Controla tu VS Code de escritorio, agentes de IA (Copilot y modelos locales), diffs de Git, aprobaciones de comandos y terminal integrada desde Android 10+. Self-hosted, gratis (`$0`) y probado en hardware modesto (`Infinix X6525`).**

Sin cuentas en la nube, sin telemetría y sin obligarte a actualizar VS Code. Funciona con VS Code `1.90–1.128.x` mediante la extensión puente y con `1.129+` vía AHP.

---

## Demo y capturas reales (`Infinix X6525`, Android 13)

<p align="center">
  <img src="docs/assets/demo.gif" alt="Demo de VSC Mobile" width="320" />
</p>

| Conexión (`ES \| EN`) | Aprobación en Chat | Hoja de Cambios en Chat | Pasos del agente |
| :---: | :---: | :---: | :---: |
| ![Conexión](docs/assets/screenshot-connect.png) | ![Chat](docs/assets/screenshot-chat.png) | ![Cambios](docs/assets/screenshot-diffs.png) | ![Actividad del agente](docs/assets/screenshot-chat-activity.png) |

| Diff verde (`+2`) | Diff aprobado (`git add`) | Modo adaptativo + `ES \| EN` | Terminal enlazada |
| :---: | :---: | :---: | :---: |
| ![Revisar Diff](docs/assets/screenshot-diff-review.png) | ![Diff aprobado](docs/assets/screenshot-diff-approved.png) | ![Actividad](docs/assets/screenshot-activity.png) | ![Terminal](docs/assets/screenshot-terminal.png) |

| Historial de aprobaciones | Salida ejecutada | Cajón (`ES \| EN`) | Selector de modelos |
| :---: | :---: | :---: | :---: |
| ![Aprobaciones](docs/assets/screenshot-agents.png) | ![Aprobado](docs/assets/screenshot-approved.png) | ![Cajón](docs/assets/screenshot-drawer.png) | ![Modelos](docs/assets/screenshot-models.png) |

<p align="center">
  <img src="docs/assets/screenshot-vscode-ext.png" alt="VSC Mobile ON en la barra inferior de VS Code (clave oculta)" width="420" />
  <br />
  <sub>Barra inferior de VS Code (<code>v0.4.1</code>): clave oculta fuera del panel</sub>
</p>

---

## Arquitectura

**AHP** (*Agent Host Protocol*, `@microsoft/agent-host-protocol@1.1.0`) es un protocolo JSON-RPC sobre WebSocket que desacopla la app móvil de la versión de VS Code.

```mermaid
flowchart LR
    Phone["App Android (Capacitor + Preact)\no Chrome móvil (puerto 5173)"]
    Transport["USB (adb reverse) / LAN privada (debug)\no Microsoft Dev Tunnel / Tailscale (wss://)"]
    Host["Host Node.js (host/server.mjs)\nCompuerta de seguridad + Puerto 8765"]
    Ext["Extensión VS Code\ncompanion-ext (v0.4.1, 127.0.0.1)"]
    VSC["VS Code escritorio (>= 1.90)\nChat, modelos y terminal"]
    Alerts["Alertas locales opcionales\no push ntfy (https://)"]

    Phone <-->|AHP + REST /api/*| Transport
    Transport <--> Host
    Host <-->|Bearer Loopback| Ext
    Ext <--> VSC
    Host -.-> Alerts
```

Stack: Preact `10.29.8`, Vite `8.4.5`, TypeScript `5.9.3`, Capacitor `8.7.1` y Node.js `>= 22.12.0`. La interfaz permite cambiar entre **español e inglés** (botón `ES | EN` en la app y ajuste `vscMobileBridge.language` en la extensión) e incluye **modo de rendimiento adaptativo** (`Auto | Ligero | Completo`) para fluidez en gama baja y más detalle en equipos potentes.

---

## Seguridad y límites

- **Loopback por defecto y doble nivel de clave:** `host/server.mjs` escucha solo en `127.0.0.1:8765` salvo que actives `allowLan`. En USB/LAN local usa una **clave fija de 8 dígitos** (`.vsc-bridge/host-auth.json`). Para túneles públicos (incluido Dev Tunnel `--allow-anonymous`) exige **`AHP_HOST_TOKEN`** (`>= 16` caracteres, recomendado `32+` bytes aleatorios).
- **Comparación en tiempo constante y límite de intentos:** los tokens se validan con SHA-256 + `crypto.timingSafeEqual`. Tras **5 intentos fallidos**, la IP recibe **`HTTP 429` + `Retry-After`** con backoff exponencial (1 a 64 min). Orígenes desconocidos (`Origin`) se rechazan con **`HTTP 403`** en HTTP, preflight CORS y WebSocket.
- **Bloqueo de archivos sensibles y límite de 64 KB:** el explorador y el visor de Git diff truncan vistas a **`64 KB`**, rechazan path traversal (`400`) y bloquean `.env`, `.env.*`, `*.jks`, `*.keystore`, `*.pem`, `*.p12`, `*.pfx` e `id_rsa*` (`403`).
- **Aprobación manual:** los comandos propuestos nunca se ejecutan solos. Ves el nivel de riesgo (`low`/`medium`/`high`), el comando completo y el `cwd` antes de tocar **Aprobar**. `npm audit --omit=dev` reporta **`0 vulnerabilities`**.

> **Advertencias:** los comandos aprobados y la terminal enlazada tienen permisos de tu usuario en el PC. Si marcas *Recordar este dispositivo*, la clave se guarda en `localStorage` del WebView (`AndroidKeyStore` + biometría siguen pendientes). Puedes rotarla en cualquier momento con `npm run host -- --rotate-key` y pulsar **Olvidar clave guardada** en el teléfono.

Ver [SECURITY.md](SECURITY.md) (inglés) · [docs/SECURITY.md](docs/SECURITY.md) (español) · [PRIVACY.md](PRIVACY.md).

---

## Instalación rápida

### Requisitos mínimos

- **PC:** Node.js `>= 22.12.0`, Git, VS Code `>= 1.90.0` (probado en `1.108.2`) y ADB (`platform-tools`) para USB.
- **Teléfono:** Android `10+` (`minSdk=29`, `targetSdk=36`, WebView Chromium `77+`).

### Opción A: GitHub Releases (precompilado)

Descarga el release firmado ([**`v0.4.1`**](https://github.com/CUM4R1NJ053/vsc-m/releases/tag/v0.4.1)) o revisa todos los [**Releases**](https://github.com/CUM4R1NJ053/vsc-m/releases):
- `vsc-mobile-release.apk` *(APK firmado; si vienes de un APK debug anterior, desinstálalo una sola vez antes de instalar este)*
- `vsc-mobile-bridge-0.4.1.vsix` (instalar con `code --install-extension vsc-mobile-bridge-0.4.1.vsix --force`)
- `SHA256SUMS.txt` (verifica los checksums antes de instalar)

Huella SHA-256 del certificado de firma: `2B:8B:25:24:54:FD:AE:56:99:4B:D5:BF:C7:BB:86:3A:37:F4:44:D3:A5:2F:CC:F1:33:11:D8:10:8A:30:FD:EF`

Recarga VS Code (`Ctrl+Shift+P` → `Developer: Reload Window`), haz click en `VSC Mobile: ON` en la barra inferior para ver/copiar la clave de 8 dígitos y conéctate.

### Opción B: Desde código (modo dev / USB)

1. **Clona e instala dependencias:**
   ```bash
   git clone https://github.com/CUM4R1NJ053/vsc-m.git
   cd vsc-m
   npm install
   ```

2. **Empaqueta e instala la extensión de VS Code (`v0.4.1`):**
   - **Multiplataforma (Windows, macOS, Linux, Node 22+):**
     ```bash
     node scripts/package-vsix.mjs
     code --install-extension "dist/vsc-mobile-bridge-0.4.1.vsix" --force
     ```
   - **Windows PowerShell (empaqueta e instala en un solo comando):**
     ```powershell
     .\scripts\pack-extension.ps1 -Install -Force
     ```
   Recarga VS Code (`Ctrl+Shift+P` → `Developer: Reload Window`).

3. **Levanta el host y la interfaz web:**
   *(Opcional si dejas que `VSC Mobile Bridge` los inicie automáticamente.)*
   ```bash
   npm run host   # Servidor AHP + /api/* en ws://127.0.0.1:8765
   npm run dev    # Servidor web Vite en http://127.0.0.1:5173
   ```

4. **Redirige los puertos USB y conecta tu teléfono:**
   ```bash
   adb reverse tcp:5173 tcp:5173
   adb reverse tcp:8765 tcp:8765
   ```
   - **Flujo Web/Dev (sin APK):** abre `http://127.0.0.1:5173/` en Chrome de tu Android.
   - **Flujo App nativa Android (Capacitor APK):** instala el APK de CI / Releases (solo necesitas `tcp:8765` porque la interfaz web ya viene empaquetada dentro del APK).
   - Haz click en **`VSC Mobile: ON`** en la barra inferior de VS Code para ver/copiar la **clave de 8 dígitos** (oculta en la barra), pégala en la app y toca **Conectar**.

---

## Modos de conexión

| Modo | Cuándo usarlo | Cifrado | Cómo se activa |
| :--- | :--- | :---: | :--- |
| **USB (`adb reverse`)** | En el escritorio (recomendado) | Loopback USB | Cable + `adb reverse tcp:8765 tcp:8765` |
| **Wi-Fi / LAN local** | Red de confianza *(APK debug)* | Ninguno (`ws://` LAN) | Menú VS Code → **Modo Red local (LAN)** |
| **Microsoft Dev Tunnel** | Fuera de casa | TLS (`wss://`) | Define `AHP_HOST_TOKEN` (`>= 16` chars) → **Dev Tunnel** |
| **Tailscale / Túnel externo** | Datos móviles (`4G/5G`) | WireGuard + `wss://` | Ver [docs/CONNECTIONS.md](docs/CONNECTIONS.md) |

> Los APKs *release* bloquean tráfico sin cifrar globalmente y permiten `ws://` **únicamente** en loopback (`127.0.0.1` / `localhost`). Cualquier host remoto debe usar `wss://`.

---

## Estado del proyecto

- ✅ **Listo y probado:** versión unificada **`v0.4.1`** (app, host, Android `versionCode 3` y extensión validados por `check:versions`), chat sincronizado de VS Code (sesión fijada + orden por fecha real + `/chat/new`) y selector de modelos, **dock de acciones dentro del Chat** (aprobar/rechazar comandos, barra de progreso activa y hoja **`Cambios (N)`** sincronizada con **Keep / Undo** de VS Code), visor de diffs reales de Git (`64 KB`, bloqueo de secretos, `+N`/`-N` exacto, `git add` + `chatEditing.acceptFile` y revertir en 2 toques + `chatEditing.discardFile`), pasos en vivo por WebSocket (`chat/activityChanged` + `chat/backgroundWorkSet`), modo adaptativo `Auto | Ligero | Completo`, cambio de idioma `ES | EN` (clave oculta en la barra inferior), **APK release firmado**, terminal enlazada 2 vías, cola offline (sin auto-envío), anti-fuerza bruta (`429`), notificaciones locales Android (`@capacitor/local-notifications@8.3.2`) + push opcional `ntfy`, Markdown completo (enlaces seguros clicables, viñetas/listas numeradas, tablas, itálica y separadores), empaquetador `.vsix` multiplataforma, `35/35` tests Vitest + E2E.
- 🟡 **En desarrollo:** push Firebase (`google-services.json` no configurado), matriz ampliada de dispositivos (probado en Android 13).
- 🔴 **Por hacer:** bóveda de credenciales con `AndroidKeyStore` + `BiometricPrompt` (permiso reservado, aún sin usar), UI de emparejamiento por QR (`qrcode`/`jsqr` ya instalados), script instalador `.sh` para macOS/Linux.

---

## Estructura del repositorio

| Ruta | Propósito |
| :--- | :--- |
| `src/` | App móvil Preact + TypeScript, cliente AHP, cola offline, alertas locales y tests unitarios |
| `host/` | Servidor AHP en Node.js (`server.mjs`), API de control remoto (`remote-control.mjs`), tests de seguridad y E2E |
| `companion-ext/` | Extensión de VS Code (`local.vsc-mobile-bridge` `v0.4.1`) para control 1-click y puente loopback |
| `android/` | Proyecto Android Capacitor `8.7.1` (`minSdk=29`, `targetSdk=36`, config de red loopback en release) |
| `scripts/` | Empaquetador `.vsix` multiplataforma (`package-vsix.mjs`), instalador PowerShell, validador SDK y setup |
| `docs/` | Guías (`INSTALLATION`, `CONNECTIONS`, `ARCHITECTURE`, `SECURITY`, `TROUBLESHOOTING`, `ROADMAP`) y capturas |
| `templates/` | Plantilla opcional `copilot-instructions.md` |
| `tools/` | Submódulos opcionales (`Decepticon`, `nanolize`, `ruflo`), no hacen falta para ejecutar VSC Mobile |

---

## Contribuir y changelog

Consulta [CONTRIBUTING.md](CONTRIBUTING.md) y [CHANGELOG.md](CHANGELOG.md). Comandos de verificación:

```bash
npm run typecheck && npm test && npm run test:e2e && npm run build && npm run check:android
```

---

## Origen

Empecé este proyecto porque quería controlar mi VS Code de escritorio y mis agentes desde el teléfono, y la app móvil de Antigravity de Google pedía una versión más nueva de Android que la de mi equipo. Así armé un cliente open source y self-hosted que corre en Android 10+ y cuesta `$0`.

---

## Licencia

[MIT](LICENSE.txt) © 2026 Jose Cumarin (CUM4R1NJ053).
