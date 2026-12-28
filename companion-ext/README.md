# VSC Mobile Bridge (Extensión de VS Code)

Extensión local (`local.vsc-mobile-bridge` **`v0.3.3`**) que conecta **VS Code (`>= 1.90.0`)** con **VSC Mobile** en Android (`10–16+`), sin modificar ni obligar a actualizar VS Code (probada en **`1.108.2`** sobre Windows 10 LTSB).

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
| `VSC Mobile: Estado del bot Telegram` | `vscMobileBridge.telegramStatus` | Muestra el estado del bot de Telegram y el chat enlazado |
| `VSC Mobile: Iniciar bot Telegram` | `vscMobileBridge.telegramStart` | Inicia el bot de Telegram para recibir comandos desde el móvil |
| `VSC Mobile: Detener bot Telegram` | `vscMobileBridge.telegramStop` | Detiene el bot de Telegram y cierra la conexión |
| `VSC Mobile: Reiniciar bot Telegram` | `vscMobileBridge.telegramRestart` | Reinicia el bot de Telegram |
| `VSC Mobile: Lista de modelos AI` | `vscMobileBridge.telegramModels` | Muestra la lista de modelos de IA disponibles en VS Code para elegir vía Telegram |
| `VSC Mobile: Abrir chat enlazado` | `vscMobileBridge.telegramChat` | Abre el chat de Telegram enlazado para enviar mensajes al chat de VS Code |

Además, el menú de la barra inferior incluye acciones para **Rotar clave fija**, **Reaplicar túneles USB (`adb reverse`)**, **Activar/Desactivar `autoStart`**, **Configurar ruta del proyecto**, **Ver logs** (`OutputChannel: VSC Mobile`) y **Conectar/Desconectar bot Telegram**.

| Ajuste | Tipo | Por defecto | Descripción |
| :--- | :--- | :--- | :--- |
| `vscMobileBridge.autoStart` | `boolean` | `true` | Inicia automáticamente los servicios al abrir VS Code |
| `vscMobileBridge.allowLan` | `boolean` | `false` | Permite conexiones directas por red local/Wi-Fi (`AHP_HOST_BIND=0.0.0.0:8765`) sin cable USB ni ADB (`ws://` sin cifrado TLS) |
| `vscMobileBridge.projectPath` | `string` | `""` | Ruta local del repo `vsc-m` (se detecta al abrir la carpeta del proyecto) |
| `vscMobileBridge.telegramBotToken` | `string` | `""` | Token del bot de Telegram (obtenido de @BotFather). Configura esto para habilitar la integración con Telegram. |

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

## Tailscale Personal (opción recomendada fuera de casa)

Usa Tailscale para conectar tu PC y teléfono a una red privada virtual, permitiendo usar VSC Mobile con datos móviles (4G) fuera de casa.

### Configuración rápida

1. **Instala Tailscale** en tu PC y teléfono:
   - PC: `tailscale install` o descarga la app
   - Android: Instala la app Tailscale desde Play Store

2. **Inicia sesión** en ambos dispositivos con la misma cuenta de Tailscale

3. **Expone los servicios locales** desde una terminal de PowerShell (en la raíz de `vsc-m`):

```powershell
tailscale serve --bg --https=443 http://127.0.0.1:5173
tailscale serve --bg --https=8766 http://127.0.0.1:8765
```

1. **En el teléfono**, usa estas URLs:
   - App web: `https://<tu-pc>.<tu-tailnet>.ts.net`
   - WebSocket: `wss://<tu-pc>.<tu-tailnet>.ts.net:8766`

2. **Pega tu clave fija** una vez y marca *Recordar este dispositivo* en la app móvil

### ¿Por qué Tailscale funciona con datos móviles?

- Usa **WireGuard** para crear una red virtual privada
- Todo el tráfico viaja por **`wss://`** (WebSocket seguro con TLS)
- No requiere abrir puertos en tu router
- Costo: **$0** para uso personal (5 GB/mes límite con Dev Tunnels si prefieres esa opción)

### Comandos útiles

| Acción | Comando |
| :--- | :--- |
| Ver estatus Tailscale | `- tailscale status` |
| Detener publicación | `- tailscale serve --delete --https=443 http://127.0.0.1:5173` |
| Listar publicaciones activas | `- tailscale serve list` |

> **Nota de seguridad:** Tailscale cifra todo el tráfico. A diferencia del modo LAN (`ws://` sin cifrado), Tailscale (`wss://`) es seguro para usar en cualquier red, incluidas redes públicas y datos móviles.
