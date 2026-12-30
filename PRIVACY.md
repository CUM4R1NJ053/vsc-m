# Política de privacidad / Privacy Policy

**Última actualización / Last updated:** 30 de diciembre de 2026

**VSC Mobile** es un proyecto de código abierto bajo licencia MIT diseñado para funcionar **sin servidores propios, sin cuentas de usuario, sin anuncios y sin telemetría**.

> **English summary:** VSC Mobile collects zero telemetry, has no author-operated backend, requires no account, and shows no ads. All data stays on your PC and phone unless you explicitly route traffic through a third-party AI provider, tunnel, or `ntfy` topic of your choice.

---

## 1. Datos que NO recopilamos

El proyecto **no** recopila, almacena ni envía a servidores del autor:
- tu código fuente, diffs ni archivos del workspace;
- tus mensajes de chat ni comandos/salidas de terminal;
- tus claves fijas, tokens ni API keys;
- datos personales, analíticas, ubicación ni identificadores de publicidad.

---

## 2. Qué se guarda localmente en tus dispositivos

| Dato | Dónde se guarda | Para qué sirve | Cómo borrarlo |
| :--- | :--- | :--- | :--- |
| **ID de equipo y clave fija** | PC: `.vsc-bridge/host-auth.json` | Autenticar tu teléfono contra tu PC | Elimina el archivo o ejecuta `npm run host -- --rotate-key` |
| **Clave fija recordada (opcional)** | Teléfono: `localStorage` | Auto-conectar sin volver a pegarla | Pulsa **`Olvidar clave guardada`** o borra datos de la app |
| **Última URL, modelo y preferencia de alertas** | Teléfono: `localStorage` | Recordar tu configuración local (`alerts-enabled.v1`, etc.) | Borra datos del sitio o la app |
| **Cola de mensajes sin conexión** | Teléfono: `localStorage` | No perder prompts cuando se corta la red | Pulsa **`Descartar`** en la pestaña **Actividad** |
| **Aprobaciones, tareas y alertas recientes** | PC: solo en memoria RAM de `host/server.mjs` | Coordinar aprobaciones y progreso en vivo | Se limpia al reiniciar `host/server.mjs` |
| **Token temporal del puente VS Code** | PC: `%LOCALAPPDATA%\vsc-mobile-bridge\bridge-<hash>.json` | Comunicación local `127.0.0.1` entre host y extensión | Se elimina automáticamente al apagar la extensión |
| **Log temporal de terminal (solo Windows sin ConPTY)** | PC: `%TEMP%\vsc-mobile-term-*.log` | Espejar PC ↔ móvil vía `Start-Transcript` | Se elimina al cerrar la terminal `VSC Mobile` o desactivar la extensión |

En Android, la app declara **`android:allowBackup="false"`** para evitar copias automáticas de sus datos locales en la nube.

---

## 3. Servicios de terceros (elegidos por ti)

VSC Mobile solo contacta servicios externos que **tú configures expresamente**:
- **GitHub Copilot / extensiones instaladas en VS Code:** cuando usas **`VS Code (sincronizado)`**, los mensajes se procesan según la política de privacidad de ese proveedor.
- **FreeLLMAPI / endpoint OpenAI-compatible:** si usas **`FreeLLMAPI (directo)`**, los últimos 12 turnos del chat se envían al `baseUrl` configurado en tu `settings.json` de VS Code.
- **Túneles o VPNs externos (Microsoft Dev Tunnels, Tailscale, Cloudflare Tunnel, etc.):** si configuras acceso fuera de USB ([docs/CONNECTIONS.md](docs/CONNECTIONS.md)), el tráfico atraviesa el servicio que elegiste.
- **`ntfy` (push opcional):** solo si pegas una URL `https://ntfy.sh/<topic>` (o tu propio servidor `ntfy`) en **Actividad → Alertas**, el host envía únicamente el título y cuerpo breve del evento (`done` / `needs_help`), **nunca** tu clave fija ni tus archivos.

---

## 4. Permisos en Android (`AndroidManifest.xml`)

| Permiso | Estado real en el código | Para qué se usa |
| :--- | :--- | :--- |
| **`INTERNET`** | Activo | Conectar por WebSocket/HTTP con tu PC |
| **`POST_NOTIFICATIONS`** | Activo (opcional, Android 13+) | Mostrar alertas locales si activas el interruptor en **Actividad → Alertas** |
| **`USE_BIOMETRIC`** | Reservado (sin usar aún) | Previsto para futura protección con huella + `AndroidKeyStore` |

---

## 5. Contacto

Si tienes dudas sobre privacidad o encuentras un problema relacionado con datos sensibles, contacta al mantenedor desde [CUM4R1NJ053 en GitHub](https://github.com/CUM4R1NJ053).
