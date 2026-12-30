# Guía de instalación y uso inicial

Esta guía separa tres caminos claros: **descarga rápida**, **instalación avanzada** (PC + teléfono) y **desarrollo**.

---

## Requisitos previos (en lenguaje sencillo)

### En tu PC (Windows, Linux o macOS)

- **Visual Studio Code `>= 1.90.0`:** el programa donde abres tus proyectos. **No necesitas actualizarlo** si tu equipo usa una versión clásica (por ejemplo `1.108.2`).
- **Node.js `>= 22.12.0` (LTS):** el motor que ejecuta el servidor local y la compilación de la app.
- **Git:** para descargar el código del repositorio.
- **ADB (`platform-tools` de Google):** solo necesario para conectar el teléfono por cable USB o ADB por Wi-Fi.
- *(Opcional)* **FreeLLMAPI** o **GitHub Copilot:** para elegir modelos de IA dentro del chat.
- *(Opcional)* **JDK 21 + Android SDK 36:** únicamente si quieres compilar el APK en tu propio PC (normalmente conviene hacerlo gratis en GitHub Actions).

### En tu teléfono

- **Android 10 o superior** (`API 29` – `API 36`).
- **Android System WebView / Chrome actualizado** (compatible con Chromium `77+`).
- Para conectar por USB: activa *Ajustes → Información del teléfono → toca 7 veces Número de compilación* y luego *Opciones de desarrollador → Depuración por USB*.

---

## 1. Descarga rápida (usuarios finales)

> **Estado actual:** existe el release firmado [**`v0.4.0`**](https://github.com/CUM4R1NJ053/vsc-m/releases/tag/v0.4.0) con `vsc-mobile-release.apk` (`versionCode 2`) y `vsc-mobile-bridge-0.4.0.vsix` (si vienes de un APK debug anterior, desinstálalo una sola vez antes de instalar el firmado).

Si prefieres descargar un artefacto recién compilado desde GitHub Actions:

1. Haz fork o abre el repositorio en GitHub: <https://github.com/CUM4R1NJ053/vsc-m>
2. Ve a la pestaña **Actions** → workflow **`CI`** (`.github/workflows/ci.yml`).
3. Ejecuta **`Run workflow`** (o abre la última ejecución exitosa en `main`).
4. Descarga el artefacto **`vsc-mobile-ahp-debug`** (`app-debug.apk`, retención de 7 días).
5. Instálalo en tu Android habilitando *"Instalar apps desconocidas"* solo para tu gestor de archivos/navegador.

> También puedes usar la app **sin instalar APK** abriendo `http://127.0.0.1:5173/` en Chrome del teléfono una vez configurado el túnel USB (`adb reverse`).

---

## 2. Instalación avanzada (PC + extensión + teléfono)

### Paso 1: Descargar e instalar dependencias

```bash
git clone https://github.com/CUM4R1NJ053/vsc-m.git
cd vsc-m
npm install
```

### Paso 2: Instalar la extensión de VS Code (`v0.4.0`)

En **Windows (PowerShell)**, desde la raíz del proyecto:

```powershell
.\scripts\pack-extension.ps1 -Install -Force
```

> **Nota:** también puedes generar el `.vsix` en cualquier plataforma con `npm run package:vsix` (pure ESM, sin dependencias externas).

Luego recarga VS Code una sola vez:

- Pulsa **`Ctrl+Shift+P`** → **`Developer: Reload Window`**.

La extensión se auto-inicia con VS Code (`vscMobileBridge.autoStart: true`) y muestra **`VSC Mobile: ON`** (o `PARCIAL` / `OFF`) en la barra inferior.

### Paso 3: Conectar por primera vez

1. Conecta tu teléfono Android por cable USB (acepta el aviso de depuración RSA en pantalla si aparece).
2. En VS Code, haz click en **`VSC Mobile: ON`** en la barra inferior:
   - Si algún servicio está en `OFF`, pulsa **`Encender todo`**.
   - Si el túnel USB no estaba listo cuando conectaste el cable, pulsa **`Reaplicar túneles USB (adb reverse)`**.
   - Dentro del panel verás la **URL** (`ws://127.0.0.1:8765`) y la **clave de 8 dígitos** (oculta fuera del panel para protegerla en pantalla y capturas); haz click en cualquiera para copiarla.
3. En tu teléfono abre **`http://127.0.0.1:5173/`** (o el APK debug).
4. Pega la URL (si cambiaste de USB a Wi-Fi/Tailscale) y la **clave de 8 dígitos**, deja marcada **`Recordar este dispositivo (auto-conectar al abrir)`** y pulsa **Conectar**.
5. La barra superior del teléfono mostrará **`VSC v0.4.0 (<tu versión de VS Code>)`**.

### Paso 4: Uso inicial de las 5 pestañas

- **Chat:** selecciona un modo/modelo tocando el chip inferior. Cuando hay pendientes, puedes **aprobar/rechazar comandos**, ver la **barra de progreso** y abrir la hoja **`Cambios (N)`** (visor verde/rojo con **`✓ Aprobar cambio`**, **`Descartar`** y **`Pedir ajuste`**) sin salir del Chat.
  - **`VS Code (sincronizado)`** fija la sesión abierta en VS Code, sincroniza **`Nueva conversación`** y refleja pasos del agente (`tool`, archivos editados, progreso) y mensajes en ambos lados.
  - **`FreeLLMAPI (directo)`** responde solo en el móvil (`Solo móvil`) e incluye el botón **`Enviar a VS Code`**.
  - **`VS Code · Cola agente-vsc`** envía tareas a la cola global si tienes `hermes.agente-vsc`.
  - **`Eco local (dev)`** sirve para probar streaming y cancelación sin consumir cuota.
- **Archivos:** alterna entre **`Cambios (Git Diff)`** (`+`/`-` exacto, bloqueo de secretos, aprobar con `git add`, revertir en 2 toques y **`Pedir ajuste`**) y **`Explorar`** (solo lectura hasta `64 KB`).
- **Terminal:** abre **`TERMINAL VSC (Enlazada)`** en la carpeta real del proyecto con `Ctrl+C`, `Limpiar` e historial rápido; pulsa **`Usar Local`** para abrir una shell independiente.
- **Actividad:** estado del PC, selector **`Idioma (ES | EN)`**, selector **`Rendimiento (Auto | Ligero | Completo)`**, modos disponibles, **Alertas (solo cuando importa)** (locales + `ntfy` opcional) y **Cola sin conexión**.
- **Agentes:** aprobaciones manuales (`✓ Aprobar` / `Rechazar` con nivel de riesgo), **Avance en vivo y planes** (barra de progreso, pasos y comentarios) y lista de agentes AHP conectados.

### Modo manual (sin auto-inicio de la extensión)

Si prefieres arrancar cada servicio desde terminal:

```bash
npm run host          # Host AHP en ws://127.0.0.1:8765 (genera o lee .vsc-bridge/host-auth.json)
npm run host -- --rotate-key   # Invalida la clave anterior y genera una nueva
npm run dev           # Interfaz Vite en http://127.0.0.1:5173
```

Y aplica los túneles USB:

```bash
adb reverse tcp:5173 tcp:5173
adb reverse tcp:8765 tcp:8765
```

---

## 3. Desarrollo

### Comandos reales del `package.json`

| Comando | Qué hace |
| :--- | :--- |
| `npm run dev` | Levanta el servidor Vite (`127.0.0.1:5173`) |
| `npm run host` | Inicia el host AHP en Node 22 (`127.0.0.1:8765`) |
| `npm run typecheck` | Ejecuta `tsc --noEmit` |
| `npm test` | Corre las pruebas unitarias, i18n y de seguridad con Vitest |
| `npm run test:e2e` | Corre la suite E2E WebSocket (`host/e2e-smoke.mjs`) en carpetas temporales aisladas |
| `npm run build` | Compila la app web de producción en `dist/` (`es2020`, `chrome77`) |
| `npm run check:versions` | Valida que `package.json`, `companion-ext/package.json` y `android/app/build.gradle` compartan la misma versión |
| `npm run package:vsix` | Genera `dist/vsc-mobile-bridge-0.4.0.vsix` en Node 22+ sin dependencias externas |
| `npm run check:android` | Verifica que `android/variables.gradle` conserve `minSdkVersion=29` y `targetSdkVersion=36` |
| `npm run cap:sync` | Ejecuta `cap sync android` (usar `CAP_ENV=dev` para dev loopback/LAN) |

### Compilar APK en local (opcional)

Requiere **JDK 21** y **Android SDK 36** (`platforms;android-36`, `build-tools;36.0.0`):

```bash
npm run build
CAP_ENV=dev npx cap sync android
cd android
bash ./gradlew assembleDebug --no-daemon
```

El APK queda en `android/app/build/outputs/apk/debug/app-debug.apk`.
En Windows es recomendable usar el workflow [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) en Linux para evitar instalar Android Studio o sufrir bloqueos `EPERM`.
