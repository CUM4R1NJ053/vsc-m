# VSC Mobile 📱💻

**Conecta VS Code con tu teléfono Android de forma nativa.** Controla agentes de IA, ejecuta comandos, revisa tus proyectos y usa la terminal integrada sin cables (cuando estés en la misma red Wi‑Fi) o por cable USB.

![License](https://img.shields.io/badge/License-MIT-blue.svg)
![Node](https://img.shields.io/badge/Node->=22.12.0-brightgreen.svg)
![Android](https://img.shields.io/badge/Android-10%2B-lightgrey.svg)
![VS Code](https://img.shields.io/badge/VS%20Code-1.90%2B-success.svg)

---

## � En desarrollo / Pendientes (No rompen el flujo actual)

| Característica | Estado | Próximos pasos |
| :--- | :---: | :--- |
| **Conexión por red local (LAN / Wi‑Fi sin cable ni ADB)** | 🟡 Opt‑in, beta temprana | Activado desde `Modo Red local (LAN)` (`AHP_HOST_BIND=0.0.0.0:8765`). Funciona en APK debug (`ws://` privado RFC1918). |
| **Conexión remota nativa sin apps externas / push** | 🟡 Planificado | Ver [docs/ROADMAP.md](docs/ROADMAP.md). Próxima fase: integración de Dev Tunnels / Tailscale / ZeroTier. |
| **Almacenamiento con `AndroidKeyStore` + biometría** | 🟡 Pendiente | Actualmente la clave fija vive en `localStorage` en loopback; Keystore aplica en Fase 3. |
| **APK Android firmado y GitHub Releases** | 🟡 Pendiente | Solo existe build **debug** por CI (`ci.yml`). La firma y publicación en Releases están pendientes. |
| **Empaquetador Node (`npm run package:vsix`)** | 🟡 Pendiente (con error) | `scripts/package‑vsix.mjs` usa `require()` en ESM y requiere `zip‑a` (no instalado). Se usa `pack‑extension.ps1 -Install -Force`. |
| **Selección de transporte en la extensión** | 🟡 Integrada | Ahora incluye USB, LAN y **Microsoft Dev Tunnels** (requiere CLI `devtunnel`). |

---

## Vista previa

<!-- TODO: Sustituir los marcadores por capturas reales almacenadas en docs/assets/ -->
| Chat sincronizado con VS Code | Terminal enlazada (PC ↔ móvil) | Extensión de control en VS Code |
| :---: | :---: | :---: |
| `TODO: docs/assets/screenshot-chat.png` | `TODO: docs/assets/screenshot-terminal.png` | `TODO: docs/assets/screenshot-vscode-ext.png` |

- **Diagrama de conexión:** `TODO: docs/assets/connection-diagram.png` (mientras tanto, ver el diagrama en texto en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)).
- **Vídeo demostrativo recomendado (30–60 s):** `TODO: grabar flujo real → abrir VS Code → click en VSC Mobile: ON → enviar mensaje desde el móvil → cambio de modelo en ambos lados → comando en la terminal enlazada`.

Consulta el checklist completo de recursos visuales en [docs/assets/README.md](docs/assets/README.md).

---

## Empieza en 5 minutos

> **Para usuarios no técnicos:** solo necesitas conectar tu teléfono por USB la primera vez y tener Node.js y VS Code instalados en tu PC. Los pasos detallados con capturas y solución de errores están en [docs/INSTALLATION.md](docs/INSTALLATION.md).

1. **Instala los requisitos en tu PC:** **Node.js `>= 22.12.0`**, **Git**, **VS Code `>= 1.90.0`** y **ADB (`platform-tools`)**.
2. **Clona e instala el proyecto:**

   ```bash
   git clone https://github.com/CUM4R1NJ053/vsc-m.git
   cd vsc-m
   npm install
   ```

3. **Instala la extensión de control en VS Code (Windows PowerShell):**

   ```powershell
   .\scripts\pack-extension.ps1 -Install -Force
   ```

   Recarga VS Code con **`Ctrl+Shift+P` → `Developer: Reload Window`**. La extensión levantará automáticamente el puente local, el host AHP (`8765`), la web app (`5173`) y los túneles USB (`adb reverse`).
4. **Copia tu URL y clave de 8 dígitos:** haz click en **`VSC Mobile: ON`** en la barra inferior de VS Code; verás arriba la URL (`ws://127.0.0.1:8765`) y la clave fija de 8 dígitos (click en cualquiera para copiarla).
5. **Conecta tu teléfono:** activa *Depuración por USB*, abre **`http://127.0.0.1:5173/`** en Chrome (o el APK debug de CI), pega tu clave fija con **`Recordar este dispositivo`** marcado y toca **Conectar**. La barra superior mostrará **`VSC-V1.0.0 (<versión de tu VS Code>)`**.

¿Prefieres conectarte sin cable? Revisa [docs/CONNECTIONS.md](docs/CONNECTIONS.md) (**ADB por Wi-Fi** o **Tailscale Personal** con `wss://`).

---

## Características principales y estado real

| Característica | Estado | Detalles |
| :--- | :---: | :--- |
| **Chat sincronizado en el mismo hilo de VS Code** | **Listo** | Reutiliza el chat abierto, muestra etiquetas `En ambos · VS Code` / `Desde VS Code (PC)` / `Solo móvil` |
| **Selector de modelo sincronizado (PC ↔ móvil)** | **Listo** | Lista los modelos registrados en VS Code (`vscode.lm`) y actualiza el desplegable en vivo |
| **Clave fija de 8 dígitos tipo AnyDesk** | **Listo** | Guardada en `.vsc-bridge/host-auth.json` (rotación con `--rotate-key`), visible en la barra inferior de VS Code; `AHP_HOST_TOKEN` admite claves más largas |
| **Control a 1 click en VS Code (`companion-ext`)** | **Listo** | Barra inferior `ON / PARCIAL / OFF · Clave: <8 dígitos>` con URL USB, URL Red (LAN), toggle `allowLan`, reiniciar y reaplicar `adb reverse` |
| **Conexión por red local (LAN / Wi-Fi sin cable ni ADB)** | **Listo (opt-in, beta temprana)** | Activado desde `Modo Red local (LAN)` (`AHP_HOST_BIND=0.0.0.0:8765`); funciona en APK debug (`ws://` privado RFC1918). Probado en vivo |
| **Terminal integrada enlazada (PC ↔ móvil)** | **Listo** | Nativo con `shellIntegration` (VS Code `>= 1.93`) o respaldo `Start-Transcript` en Windows LTSB sin ConPTY |
| **Terminal local independiente (PowerShell / shell)** | **Listo** | Canal AHP `ahp-terminal:` con carpeta del proyecto, ruta en vivo (`cwd`), `Ctrl+C`, `Limpiar` e historial rápido |
| **Explorador de archivos de solo lectura** | **Listo** | Vista previa hasta `64 KB`; bloquea `.env`, `*.jks`, `*.keystore`, `*.pem`, `*.p12`, `*.pfx` e `id_rsa*` |
| **Cola offline segura (sin auto-envío)** | **Listo** | Guarda mensajes en `localStorage` (`PENDIENTE` / `ESTADO_DESCONOCIDO`) y nunca los reenvía solos |
| **FreeLLMAPI (directo, solo móvil)** | **Listo** | Lee `freellmapi.*` en runtime desde `settings.json`, con historial multi-turno (12 turnos) y botón `Enviar a VS Code` |
| **Cola `hermes.agente-vsc`** | **Listo** | Opcional, si tienes instalada la extensión `hermes.agente-vsc` |
| **Aprobar / rechazar cambios de archivos desde el móvil** | **Experimental / incompleto** | Presente como prototipo sin registrar en el working tree local; aún no forma parte del flujo estable |
| **APK Android firmado y GitHub Releases** | **Pendiente** | Solo existe el build **debug** por CI (`ci.yml`); la firma y publicación en Releases están pendientes |
| **Empaquetador Node (`npm run package:vsix`)** | **Pendiente (con error)** | `scripts/package-vsix.mjs` usa `require()` en modo ESM y requiere `zip-a` (no instalado); usa `pack-extension.ps1` |
| **Conexión remota nativa sin apps externas / push** | **Pendiente** | Planificado para Fases 3–4 (ver [docs/ROADMAP.md](docs/ROADMAP.md)) |
| **Almacenamiento con `AndroidKeyStore` + biometría** | **Pendiente** | Actualmente la clave fija dev vive en `localStorage` en loopback; Keystore aplica en Fase 3 |

---

## Compatibilidad

| Entorno | Versiones | Cómo funciona |
| :--- | :--- | :--- |
| **VS Code (clásico / LTSB)** | `1.90` – `1.128.x` (probado en `1.108.2`) | Host Node 22 (`host/server.mjs`) + extensión `companion-ext/` (`v0.3.3`) |
| **VS Code (moderno)** | `1.129+` (con `code agent host`) | Protocolo estándar `@microsoft/agent-host-protocol@1.1.0` |
| **Android** | **Android 10 a 16+** (`minSdkVersion=29`, `targetSdkVersion=36`) | Capacitor `8.7.1`, WebView Chromium `77+` (`es2020`, `chrome77`) |
| **PC Host** | Windows 10/11 (probado en Win 10 LTSB `14393`), Linux, macOS | Node.js `>= 22.12.0` + Git |

### Versiones actuales del repositorio

Para evitar confusiones entre componentes, estas son las versiones reales declaradas hoy:

| Componente | Archivo fuente | Versión real |
| :--- | :--- | :--- |
| **Paquete raíz / cliente web** | [`package.json`](package.json) | `0.1.0` (`vsc-mobile-ahp`) |
| **App Android (Gradle)** | [`android/app/build.gradle`](android/app/build.gradle) | `versionName "1.0"` (`versionCode 1`) |
| **Etiqueta visible en la UI** | [`src/client.ts`](src/client.ts) / [`index.html`](index.html) | `VSC-V1.0.0 (<versión de VS Code>)` |
| **Extensión de VS Code** | [`companion-ext/package.json`](companion-ext/package.json) | `0.3.3` (`local.vsc-mobile-bridge`) |

---

## Descarga e instalación

- **Descarga rápida (usuarios finales):** **no existen GitHub Releases ni APKs firmados publicados todavía**. La única vía disponible hoy para obtener un APK es compilar el **APK debug** desde el artefacto `vsc-mobile-ahp-debug` del workflow [`ci.yml`](.github/workflows/ci.yml) (requiere cuenta de GitHub con Actions habilitado).
- **Instalación avanzada (PC + móvil):** sigue [docs/INSTALLATION.md](docs/INSTALLATION.md).
- **Conexiones (USB, ADB por Wi-Fi y Tailscale Personal):** sigue [docs/CONNECTIONS.md](docs/CONNECTIONS.md).
- **Desarrollo y comandos:**

  ```bash
  npm run typecheck      # Verificación TypeScript (ver nota en TROUBLESHOOTING.md)
  npm test               # Pruebas unitarias (Vitest)
  npm run test:e2e       # Pruebas E2E WebSocket completas (sin tocar tu cola real)
  npm run build          # Compila el cliente web en dist/
  npm run check:android  # Valida minSdkVersion=29 y targetSdkVersion=36
  npm run host           # Inicia solo el host AHP en 127.0.0.1:8765
  npm run dev            # Inicia la interfaz Vite en 127.0.0.1:5173
  ```

---

## Documentación

| Guía | Contenido |
| :--- | :--- |
| [docs/INSTALLATION.md](docs/INSTALLATION.md) | Requisitos sencillos, descarga rápida, instalación avanzada, desarrollo y uso inicial paso a paso |
| [docs/CONNECTIONS.md](docs/CONNECTIONS.md) | USB (`adb reverse`), ADB por Wi-Fi (Android 10 y 11+), Tailscale Personal (`wss://`) y túneles externos |
| [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) | Solución de errores frecuentes (terminal, `Cancelado`, USB, modelos, CI y scripts) |
| [docs/SECURITY.md](docs/SECURITY.md) | Modelo de seguridad actual, claves, archivos bloqueados, permisos Android y advertencias |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Diagrama, flujo AHP, sincronización con VS Code, estructura de carpetas y reportes históricos |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Hoja de ruta por fases, decisiones pendientes y estructura sugerida de releases/changelog |
| [companion-ext/README.md](companion-ext/README.md) | Documentación específica de la extensión de VS Code (`local.vsc-mobile-bridge v0.3.1`) |
| [PRIVACY.md](PRIVACY.md) | Política de privacidad clara (qué datos se guardan localmente y qué sale del equipo) |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Cómo reportar fallos, proponer mejoras y enviar Pull Requests |

Los reportes técnicos y planes previos se conservan en `docs/reports/` (`PLAN_MAESTRO.md`, `FASE_0_PRUEBAS.md`, `goldfish_review_report.md`).

---

## Seguridad y privacidad (resumen)

- **Solo loopback (`127.0.0.1`) en desarrollo:** el cliente rechaza `ws://` fuera de loopback y exige `wss://` para cualquier conexión remota.
- **Sin servidores propios ni telemetría:** tu código, prompts y claves no pasan por servidores de este proyecto. Solo llegan al proveedor de IA que tú configures (Copilot o FreeLLMAPI).
- **Archivos sensibles bloqueados:** el explorador de archivos rechaza leer `.env`, `*.jks`, `*.keystore`, `*.pem`, `*.p12`, `*.pfx` e `id_rsa*`.
- **Claves fuera de Git:** `.vsc-bridge/`, `.env`, `*.apk`, `*.jks`, `*.keystore` y `*.vsix` están en `.gitignore`.

Más detalles en [docs/SECURITY.md](docs/SECURITY.md) y [PRIVACY.md](PRIVACY.md).

---

## Cómo contribuir

Las contribuciones, pruebas beta en otros modelos de Android y reportes de compatibilidad con otras versiones de VS Code son bienvenidos. Lee [CONTRIBUTING.md](CONTRIBUTING.md) y usa las plantillas de [bug report](.github/ISSUE_TEMPLATE/bug_report.yml) o [solicitud de función](.github/ISSUE_TEMPLATE/feature_request.yml).

---

## Licencia

Distribuido bajo licencia **MIT** — consulta [LICENSE.txt](LICENSE.txt) (`Copyright (c) 2026 Jose Cumarin (CUM4R1NJ053)`).
