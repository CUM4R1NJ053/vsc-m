# Roadmap y estrategia de releases

Hoja de ruta consolidada con [`docs/reports/PLAN_MAESTRO.md`](reports/PLAN_MAESTRO.md), reflejando con honestidad qué está **listo**, qué está **en curso / experimental** y qué está **pendiente**.

---

## Fases

### Fase 1 — Núcleo local `$0` y sincronización en VS Code *(Completada en su base; pulido en curso)*
- **Listo:**
  - Cliente Preact + Vite + TypeScript + Capacitor `8.7.1` (`minSdkVersion=29`, `targetSdkVersion=36`).
  - Host AHP Node 22 (`host/server.mjs`) con clave fija de **8 dígitos** (`.vsc-bridge/host-auth.json`, `--rotate-key`), `AHP_HOST_BIND` opt-in para LAN y `AHP_ALLOWED_ORIGINS`.
  - Extensión puente `companion-ext/` `v0.3.3` con control a 1 click (`ON / PARCIAL / OFF · Clave: <8 dígitos>`), URL USB/LAN visibles, toggle `allowLan`, auto-inicio y espejo de terminal (`shellIntegration` + `Start-Transcript`).
  - Conexión inalámbrica directa por **red local / LAN** sin cable USB ni ADB (probada en vivo en Infinix X6525 Android 13, envío de mensajes funcional).
  - CI principal `.github/workflows/ci.yml` en verde generando `app-debug.apk` y `app-release-unsigned.apk` (eliminados duplicados rotos `Build_apk.yml` y `android.yml`) + 12 pruebas unitarias + suite E2E WebSocket multiplataforma (Linux + Windows).
  - `scripts/pack-extension.ps1` compatible con PowerShell 5.1 y lectura dinámica de versión desde `package.json`.
- **Por cerrar:**
  - Corregir `scripts/package-vsix.mjs` para que funcione en Windows, Linux y macOS sin dependencias extra.
  - Finalizar o revertir el prototipo experimental de aprobar/rechazar ediciones en `src/app.tsx` (`typecheck` en verde).
  - Limpiar el duplicado local sin seguimiento `.github/workflows/build-apk.yml`.
  - Unificar numeración de versiones entre `package.json`, `android/app/build.gradle`, `companion-ext/package.json` y la etiqueta visual.

### Fase 2 — Experiencia móvil completa y primer APK firmado (`v0.1.0`) *(En curso — base implementada)*
- **Listo (`8ef4f25`):**
  - Revisión de cambios reales (`git status` + `git diff` acotado a `64 KB`, respetando bloqueo de `.env`/llaves) en `Archivos → Cambios` con botón `Pedir ajuste`.
  - Flujo real de aprobación de comandos (`el agente propone, tú apruebas`): riesgo `low`/`medium`/`high`, `cwd`, `✓ Aprobar` / `Rechazar`, historial con `exitCode`/salida y ejecución solo tras aprobación manual.
  - Panel de **Avance en vivo y planes** (barra de progreso, pasos numerados, comentarios con reenvío opcional a VS Code) conectado a turnos reales de `vscode-chat`, `agente-vsc` y aprobaciones.
  - Alertas de solo 2 eventos (`Tarea terminada` / `Necesito tu ayuda`) con `@capacitor/local-notifications@8.3.2` y push opcional `$0` vía `ntfy`.
  - Job opcional `build-android-release-signed` en `.github/workflows/ci.yml` (se activa con `vars.ENABLE_SIGNED_RELEASE == 'true'` y secrets `ANDROID_KEYSTORE_*`).
  - Capturas reales verificadas en Android `13` (`Infinix X6525`).
- **Pendiente:**
  - Configurar `ANDROID_KEYSTORE_*` en GitHub Secrets para publicar el primer **GitHub Release** firmado (compatible con Obtainium, `$0`).
  - Matriz adicional en dispositivos Android `10`, `14` y `16`.
  - Diagrama gráfico y vídeo demostrativo de 30–60 segundos en `docs/assets/`.

### Fase 3 — Seguridad fuerte *(Pendiente — decisión abierta `Issue 1`)*
- Guardar credenciales en **`AndroidKeyStore` + `BiometricPrompt` (`CryptoObject`)** en lugar de `localStorage`.
- Definir el rol exacto de un componente `companion/` para remoto:
  - Opción A: proxy inverso obligatorio antes de exponer cualquier host.
  - Opción B: helper local opcional para hooks y `git worktree`.

### Fase 4 — Acceso remoto sin fricción y multimodal *(Pendiente — decisión abierta `Issue 2`)*
- Soporte de orígenes configurables para `Tailscale serve` / dominios `wss://` propios.
- Emparejamiento por QR (nota: `qrcode` y `jsqr` ya están en `package.json`, pero la interfaz QR aún **no** está implementada).
- Notificaciones push ciegas (BYO `ntfy` / FCM vs backend gratuito propio).
- Adjuntos de imagen/capturas con selector de fotos Android (`Photo Picker`).

### Fase 5 — Distribución pública *(Opcional)*
- **`$0`:** GitHub Releases + Obtainium.
- **Google Play (`$25 USD` único opcional):** política de privacidad publicada, Data Safety, modo demo offline y 15–20 testers (mínimo 12) durante 14 días continuos.

---

## Estructura sugerida para Releases y Changelog

Actualmente **no existen releases publicados**. Cuando se publique el primero, se recomienda:

1. **Versionado SemVer independiente y claro** (por ejemplo tags `v0.1.0`, `v0.2.0` para app/host y `ext-v0.3.2` si la extensión se publica aparte, o alinear ambas en `v0.2.0`).
2. **Crear `CHANGELOG.md`** siguiendo [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/):
   ```markdown
   ## [Unreleased]
   ### Añadido
   ### Cambiado
   ### Corregido
   ### Seguridad

   ## [0.1.0] - AAAA-MM-DD
   - Primer APK firmado y extensión `.vsix` adjunta en GitHub Releases.
   ```
3. **Adjuntos recomendados por cada GitHub Release:**
   - `vsc-mobile-vX.Y.Z.apk` (firmado) + `SHA256SUMS.txt`.
   - `vsc-mobile-bridge-X.Y.Z.vsix` (con `README.md` incluido).
   - Notas cortas en español: *Qué cambió*, *Compatibilidad probada*, *Cómo actualizar*, *Limitaciones conocidas*.
