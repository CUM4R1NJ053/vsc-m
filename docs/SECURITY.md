# Seguridad

Este documento describe con honestidad qué controles existen **hoy** y qué riesgos debes tener en cuenta antes de usar **VSC Mobile** fuera de un entorno local USB.

---

## Modelo de amenaza por fase

| Entorno | Nivel actual | Qué protege hoy | Qué falta |
| :--- | :---: | :--- | :--- |
| **USB local (`adb reverse` / `127.0.0.1`)** | **Recomendado** | Loopback estricto, clave fija de `8 dígitos` (`10⁸`), validación de `Origin`, bloqueo de archivos sensibles | Almacenamiento protegido por hardware (`AndroidKeyStore`) |
| **Red local / LAN (opt-in `allowLan`, APK debug)** | **Solo redes de confianza** | `AHP_HOST_BIND` default `127.0.0.1`, clave de 8 dígitos, `ws://` restringido a RFC1918/loopback en `src/client.ts` | Cifrado TLS (`wss://`) — usa Tailscale en redes compartidas |
| **Red privada (`Tailscale serve` + `wss://`)** | **Aceptable uso personal** | Cifrado WireGuard + TLS + clave fija | Biometría, expiración/revocación por dispositivo y gestión de `origins` |
| **Internet público / multi-usuario** | **No recomendado aún** | El cliente bloquea `ws://` remoto | Relay ciego, proxy endurecido, Keystore, auditoría completa |

---

## Controles implementados hoy

1. **Loopback estricto por defecto (`127.0.0.1`) y LAN opt-in:**
   - `host/server.mjs` solo escucha en `127.0.0.1:8765` por defecto. Solo se abre en `0.0.0.0` cuando activas explícitamente `AHP_HOST_BIND=0.0.0.0` o `vscMobileBridge.allowLan: true`.
   - `companion-ext/extension.js` solo escucha en `127.0.0.1` con puerto dinámico y Bearer token aleatorio por sesión (comparado con `crypto.timingSafeEqual`).
2. **Validación de transporte, origen y anti-fuerza bruta:**
   - `src/client.ts` rechaza `ws://` hacia cualquier host público (solo permite `ws://` en loopback o LAN privada RFC1918 / `*.local`; exige `wss://` en hosts públicos).
   - `host/server.mjs` interpone una compuerta HTTP/WS que valida el header `Origin` (`403` si no está permitido en HTTP y WebSocket; ampliable con `AHP_ALLOWED_ORIGINS`), compara el token en tiempo constante (`SHA-256` + `crypto.timingSafeEqual`), aplica rate limiting por IP con backoff exponencial (`429` + `Retry-After` tras 5 intentos fallidos, con poda TTL y límite de entradas) y registra eventos de seguridad con el token enmascarado.
   - `AHP_HOST_TOKEN` exige al menos 16 caracteres (recomendado 32+ bytes aleatorios para túneles públicos) y nunca se imprime en stdout.
   - En Android, `cleartext: isDevBuild` en `capacitor.config.ts` y `network_security_config.xml` bloquean tráfico sin cifrar globalmente en **release** (permitiendo solo loopback `127.0.0.1` / `localhost` para `adb reverse`). El modo LAN `ws://` existe únicamente en builds **debug**.
3. **Clave fija persistente y rotación:**
   - Generada por defecto con `crypto.randomInt(0, 100_000_000)` (`8 dígitos`, formato `^\d{8}$`) y guardada en `.vsc-bridge/host-auth.json` (excluido por `.gitignore`).
   - Las claves de 8 dígitos (`10⁸` combinaciones) están pensadas para uso local (`127.0.0.1` + USB `adb reverse` o malla privada Tailscale). Si expones el host fuera de loopback o a redes no confiables, define un `AHP_HOST_TOKEN` largo por variable de entorno.
   - Puede rotarse en cualquier momento con `npm run host -- --rotate-key` o desde la extensión de VS Code (**`Rotar clave fija`**).
   - Si una URL pegada incluye `?tkn=`, el cliente lo extrae y lo limpia antes de guardar la URL en `localStorage`.
4. **Protección de archivos sensibles, diffs, aprobaciones y secretos:**
   - `createSafeResources()` y `host/remote-control.mjs` (`getWorkspaceDiffs` / `getFileDiff`) bloquean la lectura remota de `.env`, `.env.*`, `*.jks`, `*.keystore`, `*.pem`, `*.p12`, `*.pfx` e `id_rsa*` (`403`) y rechazan path traversal (`400`).
   - Las aprobaciones de comandos (`POST /api/approvals/request` + `decide`) nunca ejecutan nada de forma automática, clasifican riesgo (`low` / `medium` / `high`), expiran tras 10 minutos e impiden doble ejecución (`409`).
   - El push opcional vía `ntfy` exige `https://` (solo `http://` en loopback) y jamás incluye tokens ni contenido de archivos.
   - `host/server.mjs` lee `freellmapi.apiKey` en tiempo de ejecución desde `%APPDATA%\Code\User\settings.json`; jamás lo imprime ni lo incluye en el bundle o el APK.
   - `android:allowBackup="false"` en `android/app/src/main/AndroidManifest.xml`.
   - `.gitignore` excluye `.env`, `.env.*`, `.vsc-bridge/`, `*.apk`, `*.aab`, `*.jks`, `*.keystore`, `keystore.properties`, `google-services.json`, `*.vsix`, `tmp/` y `*.pdf`.
5. **Seguridad de la cola offline:**
   - Los mensajes escritos sin conexión se guardan en `PENDIENTE` y **nunca se auto-envían al reconectar**, evitando ejecuciones accidentales o duplicadas.
   - Los envíos interrumpidos pasan a `ESTADO_DESCONOCIDO` para revisión manual.

---

## Advertencias importantes

- **Claves en `localStorage`:** en el modo actual (Fase 1–2), si marcas *Recordar este dispositivo*, la clave fija se guarda en `localStorage` del navegador/WebView. En dispositivos compartidos o sin bloqueo de pantalla, desactiva esa casilla o usa **`Olvidar clave guardada`**.
- **Terminal enlazada = ejecución real:** cualquiera que tenga tu clave fija puede ejecutar comandos de shell en tu PC dentro de tu carpeta de usuario. Trátala como una contraseña de acceso remoto (similar a AnyDesk/SSH).
- **`templates/copilot-instructions.md` NO es un control de seguridad:** es únicamente una guía de estilo y precaución para Copilot (el modelo puede ignorarla).
- **Build de CI y firma de APK:** nunca subas archivos `.jks`, `.keystore` ni contraseñas al repositorio. Para firmar APKs en Fase 2+, usa exclusivamente **GitHub Secrets**.
- **Revisa `git status` y `git diff` antes de publicar:** nunca subas archivos temporales, `host-auth.json`, `.env` ni keystores.

---

## Reportar una vulnerabilidad

Si encuentras una vulnerabilidad de seguridad (fuga de tokens, bypass de `Origin`, lectura de archivos bloqueados, etc.), **no publiques detalles ni credenciales en un Issue público**. Contacta al mantenedor directamente desde el perfil de GitHub [CUM4R1NJ053](https://github.com/CUM4R1NJ053) indicando los pasos para reproducirla.
