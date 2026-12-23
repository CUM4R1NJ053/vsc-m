# VSC Mobile Bridge (Extensión de VS Code)

Extensión local (`local.vsc-mobile-bridge` **`v0.3.1`**) que conecta **VS Code (`>= 1.90.0`)** con **VSC Mobile** en Android (`10–16+`), sin modificar ni obligar a actualizar VS Code (probada en **`1.108.2`** sobre Windows 10 LTSB).

---

## Qué hace realmente

1. **Panel de control a 1 click en la barra inferior** (`VSC Mobile: ON` / `PARCIAL` / `OFF`):
   - **Encender / apagar / reiniciar** los servicios locales que gestiona la extensión:
     - Puente HTTP local de VS Code (`127.0.0.1`, puerto dinámico con token aleatorio por sesión).
     - Host AHP (`host/server.mjs` en `127.0.0.1:8765`).
     - Interfaz web Vite (`127.0.0.1:5173`).
     - Servidor `adb` y túneles `adb reverse` (`5173` y `8765`, con reintentos USB).
   - **URL, estado y clave fija (8 dígitos):** muestra la clave directamente en la barra inferior (`VSC Mobile: ON · Clave: <8 dígitos>`), en el título del panel, en el *tooltip* y en la notificación, junto con `URL USB` (`ws://127.0.0.1:8765`) y `URL Red (sin cable)` (`ws://<tu-ip-lan>:8765` cuando activas `allowLan`), con copia a 1 click y rotación.
   - **Modo Red local (LAN, sin cable ni ADB):** toggle **`Modo Red local (LAN)`** (`vscMobileBridge.allowLan`, desactivado por defecto) que inicia `host/server.mjs` con `AHP_HOST_BIND=0.0.0.0`.
   - **Auto-inicio opcional:** configurable con `vscMobileBridge.autoStart` (activado por defecto).
2. **Puente de chat y modelos con VS Code:**
   - Expone los modelos registrados en VS Code (`vscode.lm.selectChatModels()`) en `GET /models`.
   - Cambia el modelo activo del chat con `POST /model` (`workbench.action.chat.open` + `modelSelector`).
   - Envía mensajes dentro del chat abierto (`POST /chat/send`) o abre uno nuevo (`POST /chat/new`).
   - *(El historial de respuestas lo lee `host/server.mjs` desde `workspaceStorage/*/chatSessions/*.json`.)*
3. **Terminal integrada enlazada (PC ↔ móvil):**
   - Usa la API estable **`shellIntegration`** (`onDidStartTerminalShellExecution`, VS Code `>= 1.93`) para reflejar salida de cualquier terminal que tenga integración activa.
   - En Windows sin `shellIntegration` (por ejemplo **Windows 10 LTSB `14393`**, sin ConPTY), abre una terminal dedicada llamada **`VSC Mobile`** con **`Start-Transcript`** para espejar en tiempo real tanto lo escrito en PC como lo enviado desde el móvil.

> **Estado experimental en `extension.js`:** existen rutas HTTP `/file/approveModification` y `/file/rejectModification` que invocan comandos (`vscMobileBridge.approveModification` / `vscMobileBridge.rejectModification`) **todavía no registrados** en `package.json` ni en `activate()`. No están listas para uso general.

---

## Requisitos

- **VS Code `>= 1.90.0`** (no requiere actualizar si usas `1.108.2` o similar).
- **Node.js `>= 22.12.0`**.
- **Repositorio `vsc-m`** clonado con `npm install` ejecutado.
- *(Opcional)* **`adb`** (`platform-tools`) en el `PATH` para túneles USB o ADB por Wi-Fi.

---

## Instalación (desde la raíz de `vsc-m`)

**Windows (PowerShell):**

```powershell
.\scripts\pack-extension.ps1 -Install -Force
```

Si prefieres generar el `.vsix` primero e instalarlo manualmente, el script imprime la ruta exacta creada en `%TEMP%\vsc-mobile-bridge-0.3.3.vsix` (lee la versión automáticamente desde `package.json`).

Después de instalar, recarga VS Code una vez: **`Ctrl+Shift+P` → `Developer: Reload Window`**.

---

## Comandos y ajustes

| Comando (Command Palette) | ID | Función |
| :--- | :--- | :--- |
| `VSC Mobile: Panel de control` | `vscMobileBridge.menu` | Abre el menú rápido desde la barra inferior |
| `VSC Mobile: Encender todo` | `vscMobileBridge.start` | Inicia puente, Host AHP (`8765`), Vite (`5173`), ADB y túneles |
| `VSC Mobile: Apagar todo` | `vscMobileBridge.stop` | Detiene los procesos gestionados por la extensión y cierra el puente |
| `VSC Mobile: Reiniciar todo` | `vscMobileBridge.restart` | Apaga y vuelve a iniciar todos los servicios |
| `VSC Mobile: Abrir terminal enlazada 2 vías` | `vscMobileBridge.mirrorTerminal` | Crea/muestra la terminal **`VSC Mobile`** con `Start-Transcript` (Windows) |
| `VSC Mobile: Ver estado y clave fija` | `vscMobileBridge.status` | Muestra URL, estado por puerto, clave de 8 dígitos e `ID de equipo`, con botones para copiar URL y clave |

Además, el menú de la barra inferior incluye acciones para **Rotar clave fija**, **Reaplicar túneles USB (`adb reverse`)**, **Activar/Desactivar `autoStart`**, **Configurar ruta del proyecto** y **Ver logs** (`OutputChannel: VSC Mobile`).

| Ajuste | Tipo | Por defecto | Descripción |
| :--- | :--- | :--- | :--- |
| `vscMobileBridge.autoStart` | `boolean` | `true` | Inicia automáticamente los servicios al abrir VS Code |
| `vscMobileBridge.allowLan` | `boolean` | `false` | Permite conexiones directas por red local/Wi-Fi (`AHP_HOST_BIND=0.0.0.0:8765`) sin cable USB ni ADB (`ws://` sin cifrado TLS) |
| `vscMobileBridge.projectPath` | `string` | `""` | Ruta local del repo `vsc-m` (se detecta al abrir la carpeta del proyecto) |

---

## Seguridad

- El servidor HTTP escucha únicamente en **`127.0.0.1`** con puerto efímero y requiere un token Bearer aleatorio por sesión guardado en `%LOCALAPPDATA%\vsc-mobile-bridge\bridge-<hash>.json` (se elimina al detener el puente).
- No usa proposed APIs (`onDidWriteTerminalData`) ni modifica binarios de VS Code.
- No lee ni expone tus API keys de proveedores de IA.
- El archivo temporal de transcript (`%TEMP%\vsc-mobile-term-*.log`) se elimina al cerrar la terminal `VSC Mobile` o desactivar la extensión.

---

## Archivos

- `extension.js` — Lógica de la extensión, servidor loopback y gestión de procesos.
- `package.json` — Manifiesto (`local.vsc-mobile-bridge` `0.3.3`), comandos y ajustes.
- `README.md` — Este documento.

Para la guía completa de la app móvil, conexión sin USB y arquitectura general, consulta el [README principal](../README.md).
