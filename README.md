# VSC Mobile (`VSC-V1.0.0`)

Controla el chat de agentes, los modelos, los archivos y la terminal integrada de **Visual Studio Code** desde cualquier teléfono **Android 10 o superior** (`minSdkVersion = 29`, `targetSdkVersion = 36`), con **costo de infraestructura \$0** y **sin obligar a actualizar VS Code**.

---

## Compatibilidad universal

| Entorno | Versiones soportadas | Cómo se conecta |
| :--- | :--- | :--- |
| **VS Code (clásico / LTSB)** | `1.90` – `1.128.x` (probado en `1.108.2`) | Host Node 22 (`host/server.mjs`) + extensión puente local `companion-ext/` (`local.vsc-mobile-bridge`) |
| **VS Code (moderno)** | `1.129+` (con `code agent host`) | Directo contra `code agent host` nativo (mismo cliente AHP) |
| **Android** | Android **10 a 16+** (`API 29` – `API 36`) | WebView Chromium `77+`, build compilado con `target: ['es2020', 'chrome77']` |
| **PC Host** | Windows 10/11, Linux o macOS | Node.js `>= 22.12.0` + Git |

> En equipos antiguos (por ejemplo Windows 10 Enterprise 2016 LTSB) donde no conviene actualizar VS Code, este proyecto mantiene compatibilidad total mediante el puente local `companion-ext/`.

---

## Arquitectura

```text
[Android 10–16+ · Preact + Vite + TS + Capacitor 8.7.1]
   └─ @microsoft/agent-host-protocol@1.1.0 (WebSocket JSON-RPC)
         │  Dev / USB: ws://127.0.0.1:8765 vía adb reverse
         │  Remoto (Fase 4): wss:// (TLS obligatorio)
         ▼
[host/server.mjs · Node 22 · @ahpd/sdk@0.17.1]
   ├─ VS Code (sincronizado) ──► companion-ext/ (127.0.0.1 + token)
   │     ├─ Reutiliza el mismo chat abierto + lee chatSessions/*.json
   │     ├─ Sincroniza modelo en ambos lados (vscode.lm + modelSelector)
   │     └─ Enlaza terminal integrada (shellIntegration + sendText)
   ├─ VS Code · Cola agente-vsc ──► ~/.agents/agente-vsc/cola (opcional)
   ├─ FreeLLMAPI (directo) ──► Lee freellmapi.* desde settings.json en runtime
   └─ Terminal local (fallback) ──► PowerShell/shell en la carpeta del proyecto
```

---

## Requisitos previos

### En el PC
1. **Node.js `>= 22.12.0`** (recomendado Node 22 LTS).
2. **Visual Studio Code `>= 1.90.0`** (no hace falta actualizar si usas `1.108.2` o similar).
3. **Git**.
4. **ADB (`platform-tools`)** para pruebas por cable USB en Android.
5. *(Opcional)* Extensión **FreeLLMAPI** instalada y configurada en tu `settings.json` de VS Code si quieres usar modelos adicionales en modo `Solo móvil` o dentro del selector de VS Code.
6. *(Opcional)* **JDK 21 + Android SDK 36** solo si deseas compilar el APK en local; el repo ya incluye `.github/workflows/ci.yml` para compilarlo gratis en GitHub Actions.

### En el teléfono
- **Android 10 o superior** (cualquier marca/modelo con WebView Chromium `77+`).
- Para probar por USB: **Opciones de desarrollador → Depuración por USB** activada y Chrome/WebView actualizado.

---

## Instalación paso a paso

### 1. Clonar e instalar dependencias
```bash
git clone <url-de-tu-repo>
cd vsc-m
npm install
```

### 2. Instalar la extensión de control en VS Code (`companion-ext/` v0.3.1)
Esta extensión **enciende/apaga/reinicia a 1 click** todo lo necesario desde la barra inferior de VS Code (`VSC Mobile: ON / OFF / PARCIAL`), se **auto-inicia junto a VS Code** (desactivable en el menú) y enlaza el **mismo chat**, el **selector de modelo** y la **terminal integrada** en VS Code `1.90` – `1.128.x`:

**Windows (PowerShell):**
```powershell
$vsix = "$env:TEMP\vsc-mobile-bridge-0.3.1.vsix"
$stage = "$env:TEMP\vsc-mobile-bridge-stage"
Remove-Item -Recurse -Force $stage,$vsix -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force "$stage\extension" | Out-Null
Copy-Item companion-ext\package.json, companion-ext\extension.js "$stage\extension\"
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText("$stage\[Content_Types].xml", '<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension=".json" ContentType="application/json"/><Default Extension=".js" ContentType="application/javascript"/><Default Extension=".vsixmanifest" ContentType="text/xml"/></Types>', $utf8)
[IO.File]::WriteAllText("$stage\extension.vsixmanifest", '<?xml version="1.0" encoding="utf-8"?><PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011"><Metadata><Identity Language="en-US" Id="vsc-mobile-bridge" Version="0.3.1" Publisher="local"/><DisplayName>VSC Mobile Bridge</DisplayName><Description xml:space="preserve">1-click controller and local loopback bridge for VSC Mobile.</Description><Categories>Other</Categories></Metadata><Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/><Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets></PackageManifest>', $utf8)
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$fs = [IO.File]::Open($vsix, [IO.FileMode]::Create); $zip = New-Object IO.Compression.ZipArchive($fs, 'Create')
foreach ($pair in @(@('[Content_Types].xml',"$stage\[Content_Types].xml"),@('extension.vsixmanifest',"$stage\extension.vsixmanifest"),@('extension/package.json',"$stage\extension\package.json"),@('extension/extension.js',"$stage\extension\extension.js"))) {
  $e = $zip.CreateEntry($pair[0]); $s = $e.Open(); $b = [IO.File]::ReadAllBytes($pair[1]); $s.Write($b,0,$b.Length); $s.Close()
}
$zip.Dispose(); $fs.Close()
code --install-extension $vsix --force
```

Después, en VS Code ejecuta: **`Ctrl+Shift+P` → `Developer: Reload Window`**.

**Panel de control a 1 click (barra inferior de VS Code):**
Haz click en **`VSC Mobile: ON` / `OFF` / `PARCIAL`** en la barra de estado inferior para:
- **Encender todo** (puente VS Code + Host AHP `8765` + Web App `5173` + túneles `adb reverse`)
- **Apagar todo** / **Reiniciar todo**
- **Ver estado y copiar clave fija** / **Rotar clave fija**
- **Abrir terminal enlazada 2 vías (`VSC Mobile`)** — espeja PC ↔ móvil incluso en Windows antiguos sin ConPTY/`shellIntegration`
- **Reaplicar túneles USB** (`adb reverse`)
- **Activar/Desactivar inicio automático con VS Code** (`vscMobileBridge.autoStart`)
- **Configurar ruta del proyecto** (si abres otro workspace distinto al repo `vsc-m`)
- **Ver logs** (`OutputChannel: VSC Mobile`)

### 3. Modo manual (opcional, si no usas el auto-inicio de la extensión)
```bash
npm run host
```
La primera vez crea `.vsc-bridge/host-auth.json` (ignorado por Git) y muestra en consola:
- **`ID de equipo`** (formato `###-###-###`)
- **`Clave fija`** (persistente entre reinicios)

Para cambiar/invalidar la clave fija en cualquier momento:
```bash
npm run host -- --rotate-key
```

### 4. Iniciar la interfaz web y el túnel USB
En otra terminal:
```bash
npm run dev
```
Conecta tu teléfono por USB y abre los túneles locales:
```bash
adb reverse tcp:5173 tcp:5173
adb reverse tcp:8765 tcp:8765
```
Abre **`http://127.0.0.1:5173/`** en el navegador de tu teléfono (o instala el APK debug).

### 5. Conectarte desde el teléfono (una sola vez)
1. Verifica que la URL sea `ws://127.0.0.1:8765`.
2. Pega tu **Clave fija** (la que imprime `npm run host` o la que está en `.vsc-bridge/host-auth.json`).
3. Deja marcada la casilla **`Recordar este dispositivo (auto-conectar al abrir)`** y toca **Conectar**.
4. La barra superior mostrará **`VSC-V1.0.0 (<version>)`** (por ejemplo **`VSC-V1.0.0 (1.108.2)`**).

---

## Modos y pestañas

### Pestañas inferiores
- **Chat:** conversación principal. En modo **`VS Code (sincronizado)`** reutiliza el mismo chat abierto en VS Code y muestra etiquetas en cada turno:
  - `En ambos · VS Code` — enviado desde el móvil y reflejado en VS Code.
  - `Desde VS Code (PC)` — escrito en VS Code y espejado en el móvil.
  - `Solo móvil` — enviado directo a FreeLLMAPI sin pasar por VS Code.
- **Archivos:** explorador seguro de solo lectura del workspace (vista previa hasta 64 KB; bloquea `.env`, `*.jks`, `*.keystore`, `*.pem`, `*.p12`, `*.pfx` e `id_rsa*`).
- **Terminal:** enlazada por defecto a la **terminal integrada de VS Code** (`Enlazada`), con la ruta real (`cwd`), `Ctrl+C`, `Limpiar`, chips de historial rápido y botón **`Usar Local` / `Enlazar VSC`** para alternar con una shell independiente.
- **Actividad:** estado del equipo (carpeta activa, puente VS Code en vivo, modelo sincronizado), resumen de los modos disponibles y **Cola sin conexión** (los mensajes escritos sin red se guardan aquí y nunca se reenvían solos).

### Modos en el selector de modelo
| Modo | ¿Usa el chat de VS Code? | Modelos disponibles |
| :--- | :--- | :--- |
| **`VS Code (sincronizado)`** | Sí (mismo chat + 2 vías + modelo sincronizado) | Todos los modelos registrados en VS Code (`vscode.lm.selectChatModels()`, ej. Copilot y FreeLLMAPI) |
| **`VS Code · Cola agente-vsc`** | Sí (cola global `hermes.agente-vsc`) | Worker configurado en VS Code |
| **`FreeLLMAPI (directo)`** | No (`Solo móvil`, incluye botón `Enviar a VS Code`) | Favoritos de `settings.json` + lista viva de `/v1/models` |
| **`Eco local (dev)`** | No | Simulador Node 22 para probar streaming y cancelación |

---

## Conexión sin cable USB (`$0`)

Sí puedes conectarte sin cable USB. Hay **3 opciones gratuitas** (el cliente bloquea `ws://` fuera de `127.0.0.1`, así que fuera de `adb reverse` se exige `wss://` cifrado):

| Opción | ¿Funciona en otra red / 4G? | Qué necesitas | Costo |
| :--- | :--- | :--- | :--- |
| **1. Tailscale Personal** *(recomendado)* | Sí | Cuenta gratis personal + app Tailscale en PC y Android + `tailscale serve` (`wss://`) | `$0` (uso personal) |
| **2. ADB por Wi-Fi** | No (mismo router/Wi-Fi) | Teléfono y PC en la **misma subred** + `adb tcpip 5555` (Android 10) o *Depuración inalámbrica* (Android 11+) | `$0` |
| **3. Dev Tunnels / Cloudflare Tunnel** | Sí | CLI `devtunnel` (`5 GB/mes`, `HTTP 429` al llegar al tope) o `cloudflared` (URL temporal en quick tunnel) | `$0` con límites |

### Opción A: Tailscale Personal (la más cómoda y segura)
1. Instala **Tailscale** en el PC y en tu Android e inicia sesión con la misma cuenta personal.
2. En el PC expón los servicios locales solo hacia tu red privada con HTTPS/`wss://`:
   ```bash
   tailscale serve --bg --https=443 http://127.0.0.1:5173
   tailscale serve --bg --https=8766 http://127.0.0.1:8765
   ```
3. En el teléfono abre `https://<tu-pc>.<tu-tailnet>.ts.net` y conecta con `wss://<tu-pc>.<tu-tailnet>.ts.net:8766` y tu **clave fija**.

### Opción B: ADB por Wi-Fi (mismo Wi-Fi, sin instalar apps extra)
- **Android 10:** conecta el cable una vez y ejecuta:
  ```bash
  adb tcpip 5555
  adb connect <IP_DE_TU_TELEFONO>:5555
  adb reverse tcp:5173 tcp:5173
  adb reverse tcp:8765 tcp:8765
  ```
  Ya puedes desconectar el cable.
- **Android 11+:** activa *Opciones de desarrollador → Depuración inalámbrica*, empareja con `adb pair <ip>:<puerto_emparejar>`, luego `adb connect <ip>:<puerto_conexion>` y aplica los mismos `adb reverse`.
- **Importante (verificado en este equipo):** si el PC está por cable en una subred distinta (ej. `172.16.125.139`) y el móvil en otro router Wi-Fi (ej. `192.168.0.102`), no se verán directo por LAN; usa **Tailscale** o pon ambos en la misma red. *(Nota: Radmin VPN no tiene cliente oficial para Android.)*

---

## Compilar el APK para Android 10–16+

El proyecto usa **Capacitor `8.7.1`** con **`minSdkVersion = 29`** y **`targetSdkVersion = 36`**.
- El workflow [`.github/workflows/ci.yml`](.github/workflows/ci.yml) corre `typecheck`, `test`, `test:e2e`, `build`, `check:android`, `cap sync android` y `./gradlew assembleDebug` en Linux con JDK 21 + SDK 36 (`$0`).
- Para distribuir fuera de Google Play (`$0`), publica los APKs firmados en **GitHub Releases** (compatible con Obtainium).

---

## Seguridad

- **Solo loopback (`127.0.0.1`)** en desarrollo; el cliente bloquea `ws://` remoto (exige `wss://` fuera de loopback).
- **Nunca subas secretos al repo:** `.gitignore` ya excluye `.vsc-bridge/`, `.env`, `*.jks`, `*.keystore`, `*.apk`, `*.vsix` y `*.pdf`.
- `host/server.mjs` lee `freellmapi.apiKey` en tiempo de ejecución desde `%APPDATA%\Code\User\settings.json`; jamás se copia al código, al APK ni a los logs.
- En producción remota (Fase 3+), la clave fija se migra de `localStorage` a **AndroidKeyStore + BiometricPrompt**.

---

## Scripts de verificación

```bash
npm run typecheck      # Verifica TypeScript (tsc --noEmit)
npm test               # Pruebas unitarias (Vitest)
npm run test:e2e       # E2E WebSocket: auth fija/rotación, 401/403, archivos, cola, streaming, FreeLLMAPI, terminal y sync 2 vías
npm run build          # Build de producción (dist/)
npm run check:android  # Verifica minSdkVersion=29 y targetSdkVersion=36
```

---

## Limitaciones conocidas (honestas)

- **Salida PC → móvil de la terminal de VS Code:**
  - En VS Code `>= 1.93` con `shellIntegration` activa (Windows 10 `1809+`/11, macOS, Linux), la extensión espeja **todas** las terminales de forma nativa.
  - En equipos sin `shellIntegration` / ConPTY (por ejemplo **Windows 10 LTSB `14393`**), la extensión crea automáticamente la terminal **`VSC Mobile`** con `Start-Transcript` para reflejar en tiempo real tanto lo escrito en PC como lo enviado desde el teléfono. *(Las terminales abiertas manualmente antes de activar `VSC Mobile` no envían salida al teléfono.)*
- **Programas de pantalla completa en terminal (`vim`, `htop`):** la vista móvil muestra texto plano sin secuencias VT (`isPty: false`).
- **Modelos en el desplegable de VS Code:** solo pueden seleccionarse en VS Code los modelos registrados por tus extensiones instaladas (el resto de modelos de `/v1/models` sigue disponible en `FreeLLMAPI (directo)`).
- **Windows + `cap sync android`:** en algunos equipos Windows puede bloquearse `android/capacitor-cordova-android-plugins/src` con `EPERM`; no afecta al desarrollo web ni al CI en Linux.
- **Requerimientos de red en Windows (`adb reverse`):** mientras pruebas por USB, mantén corriendo `npm run host`, `npm run dev` y el servidor `adb` (con los túneles `5173` y `8765`).

---

## Estructura del proyecto

- `src/` — App móvil Preact + TypeScript (`app.tsx`, `client.ts`, `queue.ts`, `icons.tsx`, `styles.css`, `queue.test.ts`).
- `host/` — Host AHP independiente en Node 22 (`server.mjs`, `e2e-smoke.mjs`).
- `companion-ext/` — Extensión puente y panel de control 1-click de VS Code ([companion-ext/README.md](companion-ext/README.md)).
- `android/` — Proyecto Android generado por Capacitor (`minSdkVersion=29`, `targetSdkVersion=36`).
- `scripts/` — Checks de SDK (`check-android-sdk.mjs`).
- `.github/workflows/ci.yml` — Verificación y build de APK debug en GitHub Actions.
- `PLAN_MAESTRO.md` — Plan técnico y decisiones de arquitectura.
