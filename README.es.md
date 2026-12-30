# VSC Mobile

[English](README.md) | **Español**

[![CI](https://github.com/CUM4R1NJ053/vsc-m/actions/workflows/ci.yml/badge.svg)](https://github.com/CUM4R1NJ053/vsc-m/actions/workflows/ci.yml)
[![Latest Release](https://img.shields.io/github/v/release/CUM4R1NJ053/vsc-m?include_prereleases&label=release)](https://github.com/CUM4R1NJ053/vsc-m/releases)
[![Downloads](https://img.shields.io/github/downloads/CUM4R1NJ053/vsc-m/total)](https://github.com/CUM4R1NJ053/vsc-m/releases)
[![Licencia: MIT](https://img.shields.io/badge/Licencia-MIT-blue.svg)](LICENSE.txt)
[![Node](https://img.shields.io/badge/Node-%3E%3D22.12.0-brightgreen.svg)](https://nodejs.org/)
[![Android](https://img.shields.io/badge/Android-10%2B%20%28API%2029%29-3DDC84.svg)](android/variables.gradle)

**Controla tu VS Code real de escritorio, agentes de IA (Copilot y modelos locales), diffs de Git, aprobaciones de comandos y terminal integrada desde cualquier Android 10+ — 100% self-hosted, costo `$0` y fluido incluso en gama de entrada (`Infinix X6525`).**

Sin cuentas en la nube. Sin telemetría. Sin obligarte a actualizar VS Code (compatible con versiones clásicas `1.90–1.128.x` mediante la extensión puente y modernas `1.129+` vía AHP).

---

## Demo y capturas reales (`Infinix X6525`, Android 13)

<p align="center">
  <img src="docs/assets/demo.gif" alt="Demo de VSC Mobile" width="320" />
</p>

| Conexión | Chat + aviso | Cambios (Git Diff) | Aprobar comandos |
| :---: | :---: | :---: | :---: |
| ![Conexión](docs/assets/screenshot-connect.png) | ![Chat](docs/assets/screenshot-chat.png) | ![Cambios](docs/assets/screenshot-diffs.png) | ![Aprobaciones](docs/assets/screenshot-agents.png) |

| Ejecutado + avance | Terminal enlazada | Actividad + alertas | Selector de modelos |
| :---: | :---: | :---: | :---: |
| ![Aprobado](docs/assets/screenshot-approved.png) | ![Terminal](docs/assets/screenshot-terminal.png) | ![Actividad](docs/assets/screenshot-activity.png) | ![Modelos](docs/assets/screenshot-models.png) |

---

## Arquitectura en 1 vistazo

**AHP** (*Agent Host Protocol*, `@microsoft/agent-host-protocol@1.1.0`) es un protocolo JSON-RPC sobre WebSocket que permite a la app móvil comunicarse con agentes, sesiones, archivos y terminales de forma independiente a la versión de VS Code.

```mermaid
flowchart LR
    Phone["App Android (Capacitor + Preact)\no Chrome móvil (puerto 5173)"]
    Transport["USB (adb reverse) / LAN privada (debug)\no Microsoft Dev Tunnel / Tailscale (wss://)"]
    Host["Host Node.js (host/server.mjs)\nCompuerta de seguridad + Puerto 8765"]
    Ext["Extensión VS Code\ncompanion-ext (v0.3.3, 127.0.0.1)"]
    VSC["VS Code escritorio (>= 1.90)\nChat, modelos y terminal"]
    Alerts["Alertas locales opcionales\no push ntfy (https://)"]

    Phone <-->|AHP + REST /api/*| Transport
    Transport <--> Host
    Host <-->|Bearer Loopback| Ext
    Ext <--> VSC
    Host -.-> Alerts
```

Construido con **Preact `10.29.8`**, **Vite `8.4.5`**, **TypeScript `5.9.3`**, **Capacitor `8.7.1`** y **Node.js `>= 22.12.0`**.

---

## Por qué es seguro (y límites honestos)

- **Loopback por defecto y doble nivel de clave:** `host/server.mjs` escucha solo en `127.0.0.1:8765` salvo que actives `allowLan`. En USB/LAN local usa una **clave fija de 8 dígitos** (`.vsc-bridge/host-auth.json`); para túneles públicos (incluido Dev Tunnel `--allow-anonymous`) exige **`AHP_HOST_TOKEN` (`>= 16` caracteres; recomendado `32+` bytes aleatorios)**.
- **Comparación en tiempo constante y bloqueo anti-fuerza bruta:** los tokens se validan con SHA-256 + `crypto.timingSafeEqual`. Tras **5 intentos fallidos**, la IP recibe **`HTTP 429` + `Retry-After`** con backoff exponencial (1–64 min). Orígenes desconocidos (`Origin`) se rechazan con **`HTTP 403`** en HTTP, preflight CORS y WebSocket.
- **Bloqueo de archivos sensibles y límite de 64 KB:** el explorador y el visor de Git diff truncan vistas a **`64 KB`**, rechazan path traversal (`400`) y bloquean `.env`, `.env.*`, `*.jks`, `*.keystore`, `*.pem`, `*.p12`, `*.pfx` e `id_rsa*` (`403`).
- **Aprobación manual y cadena de suministro:** los comandos propuestos nunca se ejecutan solos — revisas riesgo (`low`/`medium`/`high`), comando completo y `cwd` antes de tocar **Aprobar**. `npm audit --omit=dev` reporta **`0 vulnerabilities`**.

> **Advertencias honestas:** los comandos aprobados y la terminal enlazada tienen permisos de tu usuario en el PC. Si marcas *Recordar este dispositivo*, la clave se guarda hoy en `localStorage` del WebView (`AndroidKeyStore` + biometría están en el roadmap). Puedes revocar/rotar el acceso en cualquier momento con `npm run host -- --rotate-key` y pulsar **Olvidar clave guardada** en el teléfono.

Ver [SECURITY.md](SECURITY.md) (inglés) · [docs/SECURITY.md](docs/SECURITY.md) (español) · [PRIVACY.md](PRIVACY.md).

---

## Instalación rápida

### Requisitos mínimos

- **PC:** Node.js `>= 22.12.0`, Git, VS Code `>= 1.90.0` (probado en `1.108.2`) y ADB (`platform-tools`) para USB.
- **Teléfono:** Android `10+` (`minSdk=29`, `targetSdk=36`, WebView Chromium `77+`).

### Opción A — Usuarios finales (GitHub Releases)

Descarga el pre-release ([**`v0.1.0-beta.1`**](https://github.com/CUM4R1NJ053/vsc-m/releases/tag/v0.1.0-beta.1)) o revisa todos los [**Releases**](https://github.com/CUM4R1NJ053/vsc-m/releases):
- `vsc-mobile-debug.apk` *(pre-release debug mientras se configura un keystore permanente de firma)*
- `vsc-mobile-bridge-0.3.3.vsix` (extensión de VS Code; instalar con `code --install-extension vsc-mobile-bridge-0.3.3.vsix --force`)
- `SHA256SUMS.txt` (verifica los checksums antes de instalar)

Recarga VS Code (`Ctrl+Shift+P` → `Developer: Reload Window`) y conéctate con la clave de 8 dígitos visible en la barra inferior de VS Code.

### Opción B — Desde código (modo dev / USB)

1. **Clona e instala dependencias:**
   ```bash
   git clone https://github.com/CUM4R1NJ053/vsc-m.git
   cd vsc-m
   npm install
   ```

2. **Empaqueta e instala la extensión de VS Code (`v0.3.3`):**
   - **Multiplataforma (Windows, macOS, Linux — Node 22+):**
     ```bash
     node scripts/package-vsix.mjs
     code --install-extension "dist/vsc-mobile-bridge-0.3.3.vsix" --force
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
   - Pega la **clave de 8 dígitos** visible en la barra inferior de VS Code (`VSC Mobile: ON`) y toca **Conectar**.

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

- ✅ **Listo y probado:** chat sincronizado y selector de modelos de VS Code, visor de diffs reales de Git (`64 KB`, bloqueo de secretos), aprobaciones manuales de comandos (`Aprobar`/`Rechazar` con nivel de riesgo), avance en vivo y planes comentables, terminal enlazada 2 vías, cola offline (sin auto-envío), anti-fuerza bruta (`429`), notificaciones locales Android (`@capacitor/local-notifications@8.3.2`) + push opcional `ntfy`, empaquetador `.vsix` multiplataforma, `22/22` tests Vitest + E2E.
- 🟡 **En desarrollo:** primer GitHub Release firmado (`release.yml` listo; pendiente configurar secrets del keystore), push Firebase (`google-services.json` no configurado), matriz ampliada de dispositivos (probado en Android 13).
- 🔴 **Por hacer:** bóveda de credenciales con `AndroidKeyStore` + `BiometricPrompt` (permiso reservado, aún sin usar), UI de emparejamiento por QR (`qrcode`/`jsqr` ya instalados), script instalador `.sh` para macOS/Linux.

---

## Estructura del repositorio

| Ruta | Propósito |
| :--- | :--- |
| `src/` | App móvil Preact + TypeScript, cliente AHP, cola offline, alertas locales y tests unitarios |
| `host/` | Servidor AHP en Node.js (`server.mjs`), API de control remoto (`remote-control.mjs`), tests de seguridad y E2E |
| `companion-ext/` | Extensión de VS Code (`local.vsc-mobile-bridge` `v0.3.3`) para control 1-click y puente loopback |
| `android/` | Proyecto Android Capacitor `8.7.1` (`minSdk=29`, `targetSdk=36`, config de red loopback en release) |
| `scripts/` | Empaquetador `.vsix` multiplataforma (`package-vsix.mjs`), instalador PowerShell, validador SDK y setup |
| `docs/` | Guías (`INSTALLATION`, `CONNECTIONS`, `ARCHITECTURE`, `SECURITY`, `TROUBLESHOOTING`, `ROADMAP`), capturas y reportes |
| `templates/` | Plantilla opcional `copilot-instructions.md` |
| `tools/` | Submódulos opcionales (`Decepticon`, `nanolize`, `ruflo`) — no hacen falta para ejecutar VSC Mobile |

---

## Contribuir y changelog

Consulta [CONTRIBUTING.md](CONTRIBUTING.md) y [CHANGELOG.md](CHANGELOG.md). Comandos de verificación:

```bash
npm run typecheck && npm test && npm run test:e2e && npm run build && npm run check:android
```

---

## Nota del creador (historia de origen)

Este proyecto nació por pura necesidad. Quería controlar mi VS Code real y mis agentes de IA desde el teléfono Android, y cuando Google lanzó **Antigravity** para móvil, exigía versiones más recientes del sistema y no era compatible con mi equipo. En lugar de esperar, decidí crear una alternativa open source y self-hosted que funcione en cualquier Android 10+, cueste `$0` y mantenga el control total sobre tu código.

---

## Licencia

[MIT](LICENSE.txt) — © 2026 Jose Cumarin (CUM4R1NJ053).
