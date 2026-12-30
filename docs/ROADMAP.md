# Roadmap y estrategia de releases

Estado actual del proyecto, separando qué ya funciona, qué está en curso y qué queda pendiente.

---

## Fases

### Fase 1: Núcleo local `$0` y sincronización en VS Code *(Completada)*
- **Listo:**
  - Cliente Preact + Vite + TypeScript + Capacitor `8.7.1` (`minSdkVersion=29`, `targetSdkVersion=36`).
  - Host AHP Node 22 (`host/server.mjs`) con clave fija de **8 dígitos** (`.vsc-bridge/host-auth.json`, `--rotate-key`), `AHP_HOST_BIND` opt-in para LAN y `AHP_ALLOWED_ORIGINS`.
  - Extensión puente `companion-ext/` `v0.3.6` con control a 1 click (`ON / PARCIAL / OFF`), clave oculta fuera del panel (solo visible al abrir el menú o estado), caché de modelos (60 s), feed `/activity/live`, URL USB/LAN, toggle `allowLan`, cambio de idioma (`auto`/`es`/`en`), auto-inicio y espejo de terminal (`shellIntegration` + `Start-Transcript`).
  - Cambio de idioma `ES | EN` en la app móvil (`src/i18n.ts`).
  - Conexión inalámbrica directa por **red local / LAN** sin cable USB ni ADB (probada en vivo en Infinix X6525 Android 13).
  - CI principal `.github/workflows/ci.yml` en verde generando `app-debug.apk`, `app-release-unsigned.apk` y `vsc-mobile-bridge-vsix` con pruebas unitarias/seguridad (`Vitest`) y suite E2E WebSocket (Linux + Windows).
  - Workflow `.github/workflows/release.yml` para tags `v*` (`.apk`, `.vsix`, `SHA256SUMS.txt` y borrador de GitHub Release).
  - `scripts/package-vsix.mjs` (pure ESM multiplataforma, sin dependencias) y `scripts/pack-extension.ps1` (PowerShell 5.1) con lectura dinámica de versión e incluyendo `README.md` y `LICENSE.txt`.
- **Por cerrar:**
  - Unificar (o documentar por separado) las versiones entre `package.json` (`0.1.0`), `android/app/build.gradle` (`versionName "1.0"`), `companion-ext/package.json` (`0.3.5`) y la etiqueta visual (`VSC-V1.0.0`).

### Fase 2: Experiencia móvil completa y primer APK firmado (`v0.1.0`) *(En curso)*
- **Listo:**
  - Revisión de cambios reales (`git status` + `git diff` acotado a `64 KB`, `+N`/`-N` exacto, bloqueo de `.env`/llaves), **`✓ Aprobar cambio` (`git add`)** y **`Descartar` (revertir o quitar de stage con confirmación en 2 toques)**, accesible también desde la hoja **`Cambios (N)`** dentro del Chat.
  - Dock inline en Chat para aprobar/rechazar comandos y ver el progreso activo sin cambiar de pestaña.
  - Pasos del agente en vivo (`fs.watch` + limpieza de enlaces y deduplicación en `host/server.mjs`), fijado de sesión `sessionId` y sincronización de `/chat/new` con VS Code.
  - Modo de rendimiento adaptativo **`Auto | Ligero | Completo`** (`src/perf.ts`) para gama baja y dispositivos potentes.
  - Flujo de aprobación manual de comandos (`low`/`medium`/`high`, `cwd`, aprobar/rechazar, historial con `exitCode` y salida).
  - Panel de avance en vivo y planes (barra de progreso, pasos numerados y comentarios con reenvío opcional a VS Code).
  - Alertas de solo 2 eventos (`Tarea terminada` / `Necesito tu ayuda`) con `@capacitor/local-notifications@8.3.2` y push opcional `$0` vía `ntfy`.
  - Job opcional `build-android-release-signed` en `.github/workflows/ci.yml` (`vars.ENABLE_SIGNED_RELEASE == 'true'` y secrets `ANDROID_KEYSTORE_*`).
  - Pre-release firmado **`v0.1.0-beta.4`** con streaming de pasos en vivo por WebSocket (`chat/activityChanged` + `chat/backgroundWorkSet`), caché de `chatSessions` y `vsc-mobile-bridge-0.3.6.vsix`.
  - Capturas reales (incluida barra inferior de VS Code `docs/assets/screenshot-vscode-ext.png` sin clave) y `demo.gif` verificados en Android `13` (`Infinix X6525`).
- **Pendiente:**
  - Matriz adicional en dispositivos Android `10`, `14` y `16`.
  - Diagrama visual estático en `docs/assets/`.

### Fase 3: Seguridad fuerte *(Pendiente)*
- Guardar credenciales en **`AndroidKeyStore` + `BiometricPrompt` (`CryptoObject`)** en lugar de `localStorage`.
- Definir el rol de un componente `companion/` para remoto (proxy inverso obligatorio vs helper local opcional).

### Fase 4: Acceso remoto y multimodal *(Pendiente)*
- Soporte de orígenes configurables para `Tailscale serve` / dominios `wss://` propios.
- Emparejamiento por QR (`qrcode` y `jsqr` ya están en `package.json`, falta la interfaz).
- Notificaciones push ciegas (BYO `ntfy` / FCM vs backend propio gratuito).
- Adjuntos de imagen/capturas con selector de fotos Android (`Photo Picker`).

### Fase 5: Distribución pública *(Opcional)*
- **`$0`:** GitHub Releases + Obtainium.
- **Google Play (`$25 USD` único opcional):** política de privacidad publicada, Data Safety, modo demo offline y 15–20 testers (mínimo 12) durante 14 días continuos.

---

## Estructura de Releases y Changelog

1. **Versionado SemVer claro** (por ejemplo tags `v0.1.0-beta.1`, `v0.1.0` para app/host y versión propia en `companion-ext/package.json`).
2. **`CHANGELOG.md`** en raíz siguiendo [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/), actualizado en cada release.
3. **Adjuntos por cada GitHub Release:**
   - `vsc-mobile-vX.Y.Z.apk` (o `debug` en beta) + `SHA256SUMS.txt`.
   - `vsc-mobile-bridge-X.Y.Z.vsix` (con `README.md` y `LICENSE.txt`).
   - Notas breves: qué cambió, compatibilidad probada, cómo actualizar y limitaciones conocidas.
