# Política de privacidad

**Última actualización:** 23 de diciembre de 2026

**VSC Mobile** es un proyecto de código abierto bajo licencia MIT diseñado para funcionar **sin servidores propios, sin cuentas de usuario, sin anuncios y sin telemetría**.

---

## 1. Datos que NO recopilamos

El proyecto **no** recopila, almacena ni envía a servidores del autor:
- tu código fuente ni tus archivos del workspace;
- tus mensajes de chat ni comandos de terminal;
- tus claves fijas, tokens ni API keys;
- datos personales, analíticas, ubicación ni identificadores de publicidad.

---

## 2. Qué se guarda localmente en tus dispositivos

| Dato | Dónde se guarda | Para qué sirve | Cómo borrarlo |
| :--- | :--- | :--- | :--- |
| **ID de equipo y clave fija** | PC: `.vsc-bridge/host-auth.json` | Autenticar tu teléfono contra tu PC | Elimina el archivo o ejecuta `npm run host -- --rotate-key` |
| **Clave fija recordada (opcional)** | Teléfono: `localStorage` | Auto-conectar sin volver a pegarla | Pulsa **`Olvidar clave guardada`** o borra datos del navegador/app |
| **Última URL y modelo elegido** | Teléfono: `localStorage` | Recordar tu configuración local | Borra datos del sitio o la app |
| **Cola de mensajes sin conexión** | Teléfono: `localStorage` | No perder prompts cuando se corta la red | Pulsa **`Descartar`** en la pestaña **Actividad** |
| **Token temporal del puente VS Code** | PC: `%LOCALAPPDATA%\vsc-mobile-bridge\bridge-<hash>.json` | Comunicación local `127.0.0.1` entre host y extensión | Se elimina automáticamente al apagar la extensión |
| **Log temporal de terminal (solo Windows sin ConPTY)** | PC: `%TEMP%\vsc-mobile-term-*.log` | Espejar PC ↔ móvil vía `Start-Transcript` | Se elimina al cerrar la terminal `VSC Mobile` o desactivar la extensión |

En Android, la app declara **`android:allowBackup="false"`** para evitar copias automáticas de sus datos locales en la nube.

---

## 3. Servicios de terceros (elegidos por ti)

VSC Mobile solo contacta servicios externos que **tú configures expresamente**:
- **GitHub Copilot / extensiones instaladas en VS Code:** cuando usas **`VS Code (sincronizado)`**, los mensajes se procesan según la política de privacidad de ese proveedor.
- **FreeLLMAPI / endpoint OpenAI-compatible:** si usas **`FreeLLMAPI (directo)`**, los últimos 12 turnos del chat se envían al `baseUrl` configurado en tu `settings.json` de VS Code.
- **Tailscale / túneles externos:** si configuras acceso sin USB ([docs/CONNECTIONS.md](docs/CONNECTIONS.md)), el tráfico atraviesa el servicio que hayas elegido.

---

## 4. Permisos en Android

La app Android (`AndroidManifest.xml`) solicita únicamente:
- **`android.permission.INTERNET`:** necesario para abrir la conexión WebSocket con tu PC.

---

## 5. Contacto

Si tienes dudas sobre privacidad o encuentras un problema relacionado con datos sensibles, contacta al mantenedor desde [CUM4R1NJ053 en GitHub](https://github.com/CUM4R1NJ053).
