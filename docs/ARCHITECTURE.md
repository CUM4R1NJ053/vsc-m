# Arquitectura técnica

VSC Mobile está diseñado como un **cliente ligero Android (`10–16+`)** que habla el protocolo estándar **`@microsoft/agent-host-protocol@1.1.0` (AHP)** sobre WebSocket JSON-RPC, desacoplado de la versión de VS Code.

---

## Diagrama general

```mermaid
flowchart LR
    M["Teléfono Android 10–16+\n(Preact + Vite + TS + Capacitor 8.7.1)"]
    W["WebSocket JSON-RPC\nws://127.0.0.1:8765 (USB)\no wss:// (Tailscale/remoto)"]
    H["host/server.mjs\nNode 22 + @ahpd/sdk@0.17.1"]
    E["companion-ext/\nlocal.vsc-mobile-bridge v0.4.1\n(127.0.0.1 + Bearer token)"]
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
- **`src/app.tsx`:** interfaz de 5 pestañas (**Chat**, **Archivos**, **Terminal**, **Actividad**, **Agentes**), dock inline en **Chat** (aprobación de comandos, barra de progreso activa y hoja **`Cambios (N)`** sin cambiar de pestaña), drawer de conversaciones, selector buscable de modelos/agentes y etiquetas de sincronización.
- **`src/perf.ts`:** modo de rendimiento adaptativo (`Auto | Ligero | Completo`), detectando equipos gama baja (`deviceMemory <= 4`, `hardwareConcurrency <= 4`, `saveData`, `prefers-reduced-motion`) para ajustar intervalo de sondeo, ventana de turnos DOM, expansión de pasos y animaciones.
- **`src/client.ts`:** cliente AHP sobre `WebSocketTransport`, validación `ws://` loopback/LAN privada vs `wss://`, normalización `https://`→`wss://` y `http://`→`ws://`, limpieza de `?tkn=`, cambio de modelo (`chat/configChanged`), helpers REST (`/api/diffs/{approve,reject}`, `/api/chat/new`, `/api/approvals/*`, `/api/tasks/*`, `/api/alerts/*`), terminal (`extractTerminalText`, `extractTerminalCwd`, truncado `60 KB`) y badge dinámico `VSC v0.4.1 (<vscodeVersion>)` vía `__APP_VERSION__`.
- **`src/queue.ts`:** cola offline persistida en `localStorage` (`PENDIENTE`, `ENVIANDO`, `ESTADO_DESCONOCIDO`), sin auto-envío al reconectar y con fallback de IDs cuando `crypto.randomUUID` no existe (Android 10).
- **`src/i18n.ts`:** diccionarios `es`/`en` sin dependencias externas, detección automática de idioma (`localStorage` + `navigator.language`), selector `ES | EN` y traducción de etiquetas del host (`localizeHostText`).
- **`src/icons.tsx` / `src/styles.css` / `src/markdown.ts`:** iconos SVG minimalistas, hoja de estilos oscura con `env(safe-area-inset-*)`, fallback `vh`/`dvh`, soporte `data-perf="lite"` y renderizado Markdown completo (enlaces `http/https` clicables, negrita, itálica, código, citas, viñetas `-`/`*`/`•`, listas numeradas, encabezados, `---` y tablas).
- **`src/queue.test.ts` + `src/i18n.test.ts` + `src/perf.test.ts` + `src/markdown.test.ts` + `host/security.test.mjs` + `host/remote-control.test.mjs`:** suite Vitest (`35/35` tests, `vitest.config.ts`).

### 2. Host AHP en PC (`host/`)
- **`host/server.mjs`:** servidor AHP independiente en Node 22 (`@ahpd/sdk@0.17.1`) ligado por defecto a `127.0.0.1:8765` (o `0.0.0.0` con opt-in LAN):
  - **Compuerta de seguridad HTTP/WS:** validación de `Origin` (`403`), comparación de token en tiempo constante vía SHA-256 + `timingSafeEqual`, rate limiting por IP con backoff exponencial (`429` + `Retry-After` tras 5 fallos, limpieza LRU/TTL) y logging estructurado con token enmascarado.
  - **Auth fija tipo AnyDesk:** `.vsc-bridge/host-auth.json` (`hostId`, `token`, `createdAt`), rotación con `--rotate-key`, o `AHP_HOST_TOKEN` (`>= 16` caracteres).
  - **Proveedores registrados (`enableVsc: true`):**
    1. `vscode-chat` (**predeterminado**): reutiliza el chat abierto mediante `companion-ext/`, fija la sesión `sessionId` para evitar saltos entre pestañas, sincroniza `POST /api/chat/new`, vigila `chatSessions/*.json` con `fs.watch` + debounce `250 ms` y extrae pasos de actividad (`tool`, `edit`, `progress`, `thinking`, `warning`, `mcp`) limpios y deduplicados.
    2. `agente-vsc` *(si existe la cola)*: puente de tareas hacia `~/.agents/agente-vsc/cola` (o `AGENTE_VSC_COLA`).
    3. `freellmapi` *(si está configurado en `settings.json`)*: streaming directo con historial de los últimos 12 turnos y `/v1/models`.
    4. `local-echo`: simulador local para pruebas de streaming y cancelación.
  - **Control remoto (`host/remote-control.mjs`):** diffs de Git serializados con cola FIFO (`20 s` timeout, caché `2.5 s`, bloqueo de secretos y path traversal), `POST /api/diffs/{approve,reject}` (`git add` / revert o unstage seguro), aprobaciones manuales con riesgo, planes comentables, alertas (`ntfy` opcional) y `POST /api/chat/new`.
  - **Recursos de archivos (`createSafeResources`):** lectura de solo lectura vía AHP con bloqueo de archivos sensibles.
  - **Terminales (`ahp-terminal:`):** `ahp-terminal:/vscode` enlaza con la terminal integrada de VS Code vía `companion-ext/`; el resto abre `shellTerminals()` en la carpeta del workspace.
- **`host/e2e-smoke.mjs`:** prueba end-to-end real por WebSocket usando carpetas temporales y mocks HTTP (auth fija/rotación, `401/403`, bloqueo `.env`, streaming/cancelación, cola `agente-vsc`, historial multi-turno, terminal con `cwd`, sync 2 vías de chat/modelo/terminal y manejo de `HTTP 500`).

### 3. Extensión puente de VS Code (`companion-ext/`)
- **`companion-ext/package.json` (`0.4.1`):** registra comandos `vscMobileBridge.{menu,start,stop,restart,mirrorTerminal,status,toggleLanguage}` y ajustes `autoStart` / `allowLan` / `projectPath` / `language`.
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
├── companion-ext/            # Extensión puente y control 1-click de VS Code (v0.4.1)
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
│   └── assets/               # Capturas reales, demo.gif y guía de recursos visuales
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
