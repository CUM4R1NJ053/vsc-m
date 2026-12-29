Actúa como un Ingeniero de Software Senior y Especialista en Ciberseguridad trabajando en mi repositorio `CUM4R1NJ053/vsc-m` (https://github.com/CUM4R1NJ053/vsc-m).

## Objetivo
Revisar, endurecer, validar, testear e implementar una arquitectura de **conectividad multi-transporte sin depender de un solo canal** para que `vsc-m` pueda conectarse a VS Code desde cualquier red (USB, Wi-Fi/LAN local, ADB Wi-Fi, Microsoft Dev Tunnels y cualquier túnel `wss://` o VPN externa como Cloudflare Tunnel, Tailscale o ZeroTier), manteniendo costo $0, sin servidores propios y compatible con mi entorno real.

## Contexto conocido del proyecto y entorno
- **PC host:** Windows 10 Enterprise LTSB (`14393` / MiniOS), Intel Core i5 de 4.ª generación, 12 GB RAM.
- **Ubicación/Red:** Venezuela; ciertas VPNs (como Tailscale) pueden sufrir bloqueos o cortes de ISP/DNS, por lo que NO debe depender de un único proveedor ni de VPN obligatoria.
- **Node.js requerido:** `>= 22.12.0`.
- **VS Code:** Clásico/LTSB (`1.90` – `1.128.x`, probado en `1.108.2`) vía `host/server.mjs` + `companion-ext/` (`local.vsc-mobile-bridge`), y moderno (`1.129+`) vía `@microsoft/agent-host-protocol@1.1.0` (`code agent host`).
- **Cliente móvil:** Capacitor `8.7.1`, WebView Chromium `77+` (`es2020`, `chrome77`), Android `10–16+` (`minSdkVersion=29`, `targetSdkVersion=36`, `versionName "1.0"`).
- **Puertos locales:**
  - `8765`: Host AHP WebSocket (`host/server.mjs`). **Único puerto que se debe exponer remotamente.**
  - `5173`: Servidor Vite dev (`npm run dev`). **NUNCA exponer a Internet** (en el APK el frontend ya está empaquetado).
- **Autenticación actual:** Clave fija de 8 dígitos en `.vsc-bridge/host-auth.json` (`--rotate-key`) y soporte de `AHP_HOST_TOKEN` para claves largas. Almacenamiento actual en `localStorage` (`AndroidKeyStore` + biometría pendientes para Fase 3).
- **Invariantes del proyecto que NO debes romper:**
  - La cola offline (`PENDIENTE` / `ESTADO_DESCONOCIDO`) **nunca** se reenvía sola.
  - Explorador de solo lectura (`64 KB`) manteniendo bloqueo de `.env`, `*.jks`, `*.keystore`, `*.pem`, `*.p12`, `*.pfx`, `id_rsa*`.
  - Mantener `ws://` restringido a loopback (`127.0.0.1`) y LAN privada RFC1918 (solo opt-in / debug); exigir `wss://` para cualquier conexión remota fuera de loopback/LAN.
  - No commitear `.vsc-bridge/`, `.env`, `*.apk`, `*.jks`, `*.keystore` ni `*.vsix`.
  - No existe `package-vsix.mjs` funcional aún (usa `require()` en ESM y falta `zip-a`); el empaquetado oficial hoy es `scripts/pack-extension.ps1 -Install -Force`.
- **Estado de versiones/docs a verificar:** `package.json` (`0.1.0`), `companion-ext/package.json` (`0.3.3`), mientras la tabla de docs en `README.md` cita `v0.3.1` en `companion-ext/README.md`.

## Diferencia técnica obligatoria sobre las herramientas integradas de VS Code
1. **`code tunnel` (Remote Tunnels):** Expone la UI web completa en `https://vscode.dev/tunnel/...` (cifrado extremo a extremo SSH/AES-256-CTR por puerto 443). **NO sirve como puente AHP para el APK de `vsc-m`.** Úsalo solo como enlace auxiliar opcional para editar código completo en el navegador cuando haga falta.
2. **`code serve-web`:** Servidor web de VS Code (`127.0.0.1:8000` o `--host 0.0.0.0`). **Solo funciona en red local (LAN)** salvo que se combine con VPN/túnel/port forwarding.
3. **Microsoft Dev Tunnels (panel *Ports* / CLI `devtunnel`):** **SÍ sirve para `vsc-m`.** Crea un túnel saliente HTTPS/WSS por puerto 443 hacia `127.0.0.1:8765`, devolviendo `wss://<id>-8765.<cluster>.devtunnels.ms`.
   - **Límites del plan gratuito de Dev Tunnels a documentar/considerar:** 5 GB/mes de transferencia por usuario, 10 túneles/cuenta, 10 puertos/túnel, 1.500 req HTTP/min por puerto, 20 MB/s y cuerpos HTTP de hasta 16 MB.
   - **Obstáculo crítico Privado vs. Público en WebSocket:**
     - En modo **Privado** (por defecto), Dev Tunnels exige login GitHub/Microsoft mediante cookie de sesión o cabecera `X-Tunnel-Authorization`. El objeto `WebSocket` estándar del navegador / WebView de Capacitor **NO puede enviar cabeceras personalizadas** en el handshake, por lo que fallará si no existe SDK nativo o cookie previa.
     - En modo **Público** (`--allow-anonymous` / *Port Visibility: Public*), el APK conecta directo vía `wss://`, pero **toda la seguridad depende de `host/server.mjs`**. Por eso es obligatorio endurecer la autenticación antes de activar un túnel público.

---

## Plan de ejecución obligatorio (por fases)

### Fase 0 — Diagnóstico de red y entorno local (solo lectura)
Ejecuta y reporta la salida real (sin suposiciones):
1. Versión de Node.js, Git, VS Code (`code --version`), ADB y estado de `devtunnel` CLI (si existe en PATH y si es compatible con Windows 10 LTSB `14393`).
2. Prueba conectividad real hacia los dominios de Dev Tunnels desde mi red:
   - `Test-NetConnection global.rel.tunnels.api.visualstudio.com -Port 443`
   - Verifica también resolución DNS y si hay proxy/bloqueo de ISP o firewall local.
3. Comprueba si existen otros binarios de túnel/VPN instalados (ej. `cloudflared`, `tailscale`, `zerotier-cli`, `ngrok`).
4. **No instales paquetes globales ni modifiques el firewall/sistema sin pedir confirmación explícita.**

### Fase 1 — Auditoría profunda del repositorio (solo lectura antes de editar)
Lee e inspecciona completamente:
- `docs/ARCHITECTURE.md`, `docs/CONNECTIONS.md`, `docs/SECURITY.md`, `docs/ROADMAP.md`, `README.md`, `README.es.md`
- `host/server.mjs` y scripts/pruebas en `host/`
- `src/client.ts` y módulos de conexión/validación de URL/almacenamiento/reintentos
- `companion-ext/` (`package.json`, código fuente, `README.md`, manejo de procesos, `adb reverse`, `allowLan`, barra de estado)
- `scripts/pack-extension.ps1` y `scripts/package-vsix.mjs`
- `.github/workflows/` (`ci.yml` y demás workflows)

Entrega un diagnóstico breve listando:
- Cómo valida actualmente `src/client.ts` las URLs (`ws://` vs `wss://`, regex de puerto `:8765`, paths, trailing slashes).
- Cómo valida `host/server.mjs` el handshake WebSocket, el token/clave, el header `Origin`, si tiene rate limiting o protección contra fuerza bruta, y cómo gestiona `AHP_HOST_TOKEN` vs `.vsc-bridge/host-auth.json`.
- Qué ocurre si el WebView de Capacitor envía `Origin: https://localhost` o `Origin: capacitor://localhost`.
- Cualquier deuda técnica, incompatibilidad con Windows 10 LTSB `14393` o inconsistencia de versiones/docs.

### Fase 2 — Endurecimiento de seguridad (obligatorio antes de habilitar túneles públicos)
Propón e implementa (tras confirmar plan si implica cambios grandes de UX/contrato):
1. **Separación estricta de claves por modo:**
   - Permitir la clave fija de 8 dígitos **únicamente** en USB (`127.0.0.1`) y LAN privada opt-in (si está habilitado).
   - **Rechazar** cualquier exposición remota/pública (`devtunnel --allow-anonymous`, o URL externa sin VPN) si no hay un **`AHP_HOST_TOKEN` fuerte** (mínimo 32 bytes aleatorios en hex/base64url; generar helper para rotarlo sin imprimirlo en logs persistentes ni subirlo a Git).
2. **Protección en `host/server.mjs`:**
   - Comparación en tiempo constante (`crypto.timingSafeEqual`) para el token.
   - **Rate limiting / bloqueo temporal con backoff exponencial** tras intentos fallidos consecutivos de autenticación (considerando que detrás de un túnel/proxy la IP puede ser `127.0.0.1` o venir en `X-Forwarded-For` — analiza cómo no dejar que un atacante bloquee legítimamente o evada el límite, aplicando límite global + ventana deslizante y/o por cabecera de confianza si aplica).
   - Revisión estricta del header `Origin`: permitir explícitamente orígenes esperados de la app/Capacitor (`https://localhost`, `capacitor://localhost`, `http://127.0.0.1:5173`, `http://localhost:5173`) y documentar el caso de clientes sin `Origin`.
   - Logging estructurado mínimo (sin registrar tokens completos) de intentos aceptados/rechazados, origen y modo de conexión.
   - Reafirmar en documentación y UI que **la terminal integrada permite acceso total al sistema de archivos del usuario del PC**, aunque el explorador bloquee `.env` y llaves.
3. **Almacenamiento de credenciales en Android:**
   - Evaluar/preparar ruta limpia para migrar el token remoto desde `localStorage` a almacenamiento seguro (`AndroidKeyStore` + biometría opcional o plugin Capacitor seguro compatible con `minSdkVersion=29`), sin romper el flujo web/loopback ni la compilación en `ci.yml`. Si requiere añadir una dependencia nativa nueva, documentar el plan y validar compatibilidad antes de instalarla.

### Fase 3 — Conectividad multi-transporte sin límites de un solo canal
1. **Validación y normalización de URLs en `src/client.ts`:**
   - Aceptar correctamente:
     - `ws://127.0.0.1:8765` (USB `adb reverse` / loopback)
     - `ws://<IP_RFC1918>:8765` (LAN / Wi-Fi opt-in)
     - `wss://<id>-8765.<cluster>.devtunnels.ms` (**puerto en el subdominio, sin `:8765` al final**)
     - Cualquier `wss://<host>[:<puerto>][/<ruta>]` de túneles externos o proxies inversos (Cloudflare Tunnel, ngrok, Tailscale Serve/Funnel, ZeroTier detrás de TLS, etc.).
   - Normalizar automáticamente `https://` -> `wss://` (y `http://` -> `ws://` solo si es loopback o RFC1918 permitido) y limpiar barras finales innecesarias sin truncar subrutas válidas.
   - Rechazar `ws://` hacia hosts públicos fuera de loopback/RFC1918 con un mensaje claro para el usuario.
   - Mantener compatibilidad con WebView Chromium `77+` (`es2020`, sin APIs recientes sin polyfill).
2. **Integración 1-click en `companion-ext/` (barra inferior `VSC Mobile: ON`):**
   - Soportar un selector claro de modos de conexión (que puedan coexistir sin estorbarse):
     1. **USB (`adb reverse`)** — local `127.0.0.1:8765`.
     2. **Red local (LAN / Wi-Fi)** — `allowLan` (`0.0.0.0:8765`).
     3. **Remoto: Microsoft Dev Tunnel (`devtunnel` CLI)** — detectar binario, guiar `devtunnel user login` una sola vez, crear túnel persistente (`devtunnel create` + `devtunnel port create -p 8765`) para mantener URL estable entre reinicios, iniciar/detener `devtunnel host` exponiendo **solo el puerto `8765`**, exigir `AHP_HOST_TOKEN` fuerte antes de permitir `--allow-anonymous`, capturar la URL `https://...`, convertirla a `wss://...` y mostrarla para copiar (y opcionalmente preparar texto/JSON de emparejamiento listo para QR). Cerrar el proceso limpiamente al desactivar el botón o cerrar VS Code.
     4. **Remoto: Túnel externo / VPN (`wss://` manual)** — permitir registrar una URL propia (Cloudflare Tunnel, Tailscale, ZeroTier, WireGuard, proxy propio) y detectar procesos locales si ya están configurados, para nunca quedar limitado por cuotas de Dev Tunnels (5 GB/mes) o bloqueos regionales.
     5. **Enlace auxiliar opcional:** botón/comando informativo para abrir `code tunnel` (`https://vscode.dev/tunnel/...`) solo como editor web completo de respaldo.
3. **Perfiles de conexión en la app móvil (UI):**
   - Permitir guardar múltiples perfiles con nombre (ej. `USB`, `Wi-Fi PC`, `Dev Tunnel`, `Cloudflare / VPN`) y cambiar rápidamente entre ellos mostrando el transporte activo, estado real y mensaje claro si el túnel está apagado/bloqueado/sin auth, **respetando la regla de no reenviar automáticamente mensajes en cola offline**.
   - Mantener el diseño sin sobrecargar la interfaz actual ni romper el contrato de etiqueta `VSC-V1.0.0 (<versión de VS Code>)`.

### Fase 4 — Pruebas automatizadas y validación real
1. Ejecuta las suites existentes y reporta salidas reales:
   - `npm run typecheck`
   - `npm test`
   - `npm run test:e2e`
   - `npm run build`
   - `npm run check:android`
2. Añade pruebas unitarias y/o de integración para:
   - Validador y normalizador de URLs (`wss://id-8765.cluster.devtunnels.ms`, `https://` -> `wss://`, subrutas, rechazo de `ws://` público, aceptación de `ws://` loopback y RFC1918).
   - Rechazo de clave de 8 dígitos en modo túnel público/remoto y aceptación de `AHP_HOST_TOKEN` fuerte con comparación en tiempo constante.
   - Activación de rate limiting / bloqueo temporal tras intentos fallidos consecutivos.
   - Validación de `Origin` (incluyendo `https://localhost` y `capacitor://localhost`).
   - Parser/wrapper del CLI `devtunnel` (simulado/mockeado) cubriendo: CLI ausente, sesión expirada, túnel persistente ya creado, conversión de URL, fallo de red y cierre limpio de subproceso en Windows.
   - Invariante de cola offline (sin auto-envío tras reconectar en otro transporte).
3. Ejecuta un smoke test guiado paso a paso (sin dejar puertos públicos abiertos al terminar):
   - Paso 1: Verificar `Test-NetConnection global.rel.tunnels.api.visualstudio.com -Port 443`.
   - Paso 2: Levantar `host/server.mjs` en `127.0.0.1:8765` con un `AHP_HOST_TOKEN` aleatorio temporal.
   - Paso 3: Probar reenvío de puerto **solo `8765`** (panel *Ports* de VS Code o `devtunnel`) en modo *Public* temporal.
   - Paso 4: Confirmar qué URL `wss://` entregarme para probar desde datos móviles en mi teléfono.
   - Paso 5: Cerrar/revertir el túnel público a *Private* o detenerlo al concluir.

### Fase 5 — Sincronización de documentación y entregable final
1. Actualiza de forma coherente (solo con lo verificado): `README.md`, `README.es.md`, `docs/CONNECTIONS.md`, `docs/SECURITY.md`, `docs/ARCHITECTURE.md`, y corrige la desalineación `companion-ext` `0.3.3` vs `v0.3.1`.
2. Revisa `scripts/package-vsix.mjs`: solo repáralo si no añade dependencias pesadas ni rompe nada; de lo contrario, documenta claramente el uso de `scripts/pack-extension.ps1 -Install -Force`.
3. **Reglas de seguridad y control:**
   - NO hagas `git push`, ni crees releases, ni subas tokens/secretos.
   - NO dejes ningún túnel público (`--allow-anonymous`) activo permanentemente.
   - Pide confirmación antes de instalar binarios globales, agregar dependencias nativas de Android o hacer cambios destructivos.

## Formato de reporte final que espero
1. Diagnóstico real de Fase 0 (incluyendo si Dev Tunnels es alcanzable desde mi red en Venezuela y compatibilidad en Win 10 LTSB `14393`).
2. Hallazgos reales de Fase 1 en el código (`src/client.ts`, `host/server.mjs`, `companion-ext/`, `scripts/`, workflows).
3. Resumen exacto de archivos creados/modificados y decisiones de diseño/seguridad.
4. Resultados literales de todas las pruebas (`typecheck`, `test`, `test:e2e`, `build`, `check:android` y tests nuevos).
5. Pasos manuales exactos que me toca hacer a mí (login en `devtunnel`, rotación de `AHP_HOST_TOKEN`, prueba desde datos móviles en mi teléfono y cómo alternar a Cloudflare Tunnel / Tailscale / ZeroTier si Dev Tunnels tiene cuota o bloqueo).