# Arquitectura técnica

VSC Mobile está diseñado como un **cliente ligero Android (`10–16+`)** que habla el protocolo estándar **`@microsoft/agent-host-protocol@1.1.0` (AHP)** sobre WebSocket JSON-RPC, desacoplado de la versión de VS Code.

---

## Diagrama general

```mermaid
flowchart LR
    M["Teléfono Android 10–16+\n(Preact + Vite + TS + Capacitor 8.7.1)"]
    W["WebSocket JSON-RPC\nws://127.0.0.1:8765 (USB)\no wss:// (Tailscale/remoto)"]
    H["host/server.mjs\nNode 22 + @ahpd/sdk@0.17.1"]
    E["companion-ext/\nlocal.vsc-mobile-bridge v0.3.3\n(127.0.0.1 + Bearer token)"]
    V["VS Code 1.90–1.128.x\n(Chat + modelos + terminal)"]
    Q["hermes.agente-vsc\n(cola opcional)"]
    F["FreeLLMAPI local\n(/v1/chat/completions)"]
    T["Shell local\n(PowerShell / bash)"]

    M <-->|AHP 1.1.0| W
    W <--> H
    H <-->|HTTP loopback + chatSessions/*.json| E
    E <--> V
    H -.->|JSON en disco| Q
    H -.->|Solo móvil| F
    H -.->|Fallback| T
```

---

## Componentes y responsabilidades

### 1. Cliente móvil (`src/`)
- **`src/main.tsx`:** verifica soporte mínimo del WebView (`WebSocket`, `localStorage`) para Android 10 (Chromium `77+`).
- **`src/app.tsx`:** interfaz de 5 pestañas (**Chat**, **Archivos**, **Terminal**, **Actividad**, **Agentes**), drawer de conversaciones, selector buscable de modelos/agentes, hoja de conexión con clave fija persistente y etiquetas de sincronización (`En ambos · VS Code`, `Desde VS Code (PC)`, `Solo móvil`).
- **`src/client.ts`:** cliente AHP sobre `WebSocketTransport`, validación `ws://` loopback/LAN privada vs `wss://`, normalización `https://`→`wss://` y `http://`→`ws://`, limpieza de `?tkn=`, cambio de modelo (`chat/configChanged`), helpers de terminal (`extractTerminalText`, `extractTerminalCwd`, truncado `60 KB`) y formato del badge `VSC-V1.0.0 (<vscodeVersion>)`.
- **`src/queue.ts`:** cola offline persistida en `localStorage` (`PENDIENTE`, `ENVIANDO`, `ESTADO_DESCONOCIDO`), sin auto-envío al reconectar y con fallback de IDs cuando `crypto.randomUUID` no existe (Android 10).
- **`src/icons.tsx` / `src/styles.css`:** iconos SVG minimalistas y hoja de estilos oscura pensada para pantallas pequeñas con `env(safe-area-inset-*)` y fallback `vh`/`dvh`.
- **`src/queue.test.ts` + `host/security.test.mjs`:** pruebas unitarias y de seguridad en Vitest (configuradas en `vitest.config.ts`).

### 2. Host AHP en PC (`host/`)
- **`host/server.mjs`:** servidor AHP independiente en Node 22 (`@ahpd/sdk@0.17.1`) ligado por defecto a `127.0.0.1:8765` (o `0.0.0.0` con opt-in LAN):
  - **Compuerta de seguridad HTTP/WS:** validación de `Origin` (`403`), comparación de token en tiempo constante vía SHA-256 + `timingSafeEqual`, rate limiting por IP con backoff exponencial (`429` + `Retry-After` tras 5 fallos, limpieza LRU/TTL) y logging estructurado con token enmascarado.
  - **Auth fija tipo AnyDesk:** `.vsc-bridge/host-auth.json` (`hostId`, `token`, `createdAt`), rotación con `--rotate-key`, o `AHP_HOST_TOKEN` (`>= 16` caracteres).
  - **Proveedores registrados (`enableVsc: true`):**
    1. `vscode-chat` (**predeterminado**): reutiliza el chat abierto mediante `companion-ext/`, lee turnos desde `%APPDATA%\Code\User\workspaceStorage\*\chatSessions\*.json`, sincroniza el modelo en ambos lados y marca `_meta.syncedVsCode`.
    2. `agente-vsc` *(si existe la cola)*: puente de tareas hacia `~/.agents/agente-vsc/cola` (o `AGENTE_VSC_COLA`).
    3. `freellmapi` *(si está configurado en `settings.json`)*: streaming directo con historial de los últimos 12 turnos y `/v1/models`.
    4. `local-echo`: simulador local para pruebas de streaming y cancelación.
  - **Recursos de archivos (`createSafeResources`):** lectura de solo lectura vía AHP con bloqueo de archivos sensibles.
  - **Terminales (`ahp-terminal:`):** `ahp-terminal:/vscode` enlaza con la terminal integrada de VS Code vía `companion-ext/`; el resto abre `shellTerminals()` en la carpeta del workspace.
- **`host/e2e-smoke.mjs`:** prueba end-to-end real por WebSocket usando carpetas temporales y mocks HTTP (auth fija/rotación, `401/403`, bloqueo `.env`, streaming/cancelación, cola `agente-vsc`, historial multi-turno, terminal con `cwd`, sync 2 vías de chat/modelo/terminal y manejo de `HTTP 500`).

### 3. Extensión puente de VS Code (`companion-ext/`)
- **`companion-ext/package.json` (`0.3.3`):** registra comandos `vscMobileBridge.{menu,start,stop,restart,mirrorTerminal,status}` y ajustes `autoStart` / `allowLan` / `projectPath`.
- **`companion-ext/extension.js`:**
  - Ciclo de vida 1-click desde la barra inferior (`VSC Mobile: ON / PARCIAL / OFF`).
  - Lanza y detiene `host/server.mjs`, `vite`, `adb nodaemon server` + `adb reverse` (`5173` y `8765`) y `devtunnel` (exigiendo `AHP_HOST_TOKEN >= 16` caracteres y sesión iniciada).
  - Endpoints loopback protegidos con Bearer token: `/status`, `/models`, `/model`, `/chat/new`, `/chat/send`, `/terminal/state`, `/terminal/send`, `/terminal/select`, `/terminal/new`, `/terminal/clear`.
  - Espejo de terminal: `shellIntegration` nativa (VS Code `>= 1.93`) + fallback `Start-Transcript` en la terminal `VSC Mobile` para Windows sin ConPTY.

### 4. Capa Android y CI
- **`capacitor.config.ts`:** `io.vscmobile.ahp`, `minWebViewVersion: 77`, `androidScheme: 'http'` solo con `CAP_ENV=dev` y `'https'` por defecto en release.
- **`android/variables.gradle`:** `minSdkVersion = 29`, `compileSdkVersion = 36`, `targetSdkVersion = 36` (validado por `scripts/check-android-sdk.mjs`).
- **`android/app/src/main/res/xml/network_security_config.xml`:** en **release**, bloquea cleartext globalmente y solo permite loopback (`127.0.0.1` / `localhost`) para `adb reverse`.
- **`android/app/src/debug/res/xml/network_security_config.xml`:** en **debug**, habilita cleartext para probar también en red local privada (`ws://` LAN).
- **`.github/workflows/ci.yml`:** verificación y builds por push/PR (`Node 22`, `typecheck`, `test`, `test:e2e`, `build`, `package:vsix`, `check:android`, `cap sync android`, `JDK 21`, `SDK 36`, APKs debug y release unsigned; job firmado opcional si `ENABLE_SIGNED_RELEASE=true`).
- **`.github/workflows/release.yml`:** al publicar un tag `v*`, compila y empaqueta `.apk`, `.vsix` y `SHA256SUMS.txt` y crea un borrador de GitHub Release (`draft: true`).

---

## Estructura del repositorio

```text
vsc-m/
├── src/                      # App móvil Preact + TypeScript, notificaciones locales y tests
├── host/                     # Host AHP (server.mjs), control remoto (remote-control.mjs), seguridad y E2E
├── companion-ext/            # Extensión puente y control 1-click de VS Code (v0.3.3)
├── android/                  # Proyecto Android generado por Capacitor 8.7.1
├── scripts/                  # check-android-sdk.mjs, pack-extension.ps1, package-vsix.mjs, setup.mjs
├── templates/                # Plantilla copilot-instructions.md
├── tools/                    # Submódulos opcionales (Decepticon, nanolize, ruflo)
├── docs/
│   ├── INSTALLATION.md       # Guía de instalación (3 rutas)
│   ├── CONNECTIONS.md        # USB, LAN, ADB Wi-Fi, Dev Tunnels y Tailscale
│   ├── TROUBLESHOOTING.md    # Solución de errores frecuentes
│   ├── SECURITY.md           # Modelo de seguridad y advertencias (ES)
│   ├── ARCHITECTURE.md       # Este documento
│   ├── ROADMAP.md            # Hoja de ruta y estructura de releases
│   ├── assets/               # Capturas reales y guía de recursos visuales
│   └── reports/              # Plan maestro, kit Fase 0, Goldfish y plan multi-transporte
├── .github/
│   ├── workflows/            # ci.yml (CI) y release.yml (releases por tag v*)
│   └── ISSUE_TEMPLATE/       # Plantillas de bug report y feature request
├── SECURITY.md               # Política de seguridad raíz (EN)
├── CHANGELOG.md              # Registro de cambios (Keep a Changelog)
├── CONTRIBUTING.md
├── PRIVACY.md
├── LICENSE.txt               # MIT License
├── README.md                 # Entrada principal en inglés
└── README.es.md              # Versión completa en español
```

*`npm run package:vsix` funciona en Node 22+ sin dependencias externas (pure ESM) y lee la versión desde `companion-ext/package.json`.*

---

## Documentación histórica avanzada

Los análisis previos y decisiones de arquitectura (`EGM`, `ECC`, `Ponytail`) se conservan en:
- [`docs/reports/PLAN_MAESTRO.md`](reports/PLAN_MAESTRO.md)
- [`docs/reports/FASE_0_PRUEBAS.md`](reports/FASE_0_PRUEBAS.md)
- [`docs/reports/goldfish_review_report.md`](reports/goldfish_review_report.md)
