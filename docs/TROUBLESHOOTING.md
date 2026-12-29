# Solución de problemas frecuentes

---

## 1. En el teléfono me contesta una IA, pero no llega nada a VS Code

- **Causa:** seleccionaste **`FreeLLMAPI (directo)`** (que etiqueta los mensajes como **`Solo móvil`**) en lugar de **`VS Code (sincronizado)`**.
- **Solución:** toca el chip del modelo en la barra inferior y elige un modelo dentro de **`VS Code (sincronizado)`**. Si ya escribiste el prompt en `FreeLLMAPI (directo)`, usa el botón **`Enviar a VS Code`** debajo del mensaje.

---

## 2. El puente muestra `Not found` o `Recarga VS Code`

- **Causa:** actualizaste o instalaste `companion-ext/` pero VS Code sigue ejecutando la versión previa en memoria.
- **Solución:** pulsa **`Ctrl+Shift+P` → `Developer: Reload Window`** en VS Code. Luego comprueba que la barra inferior muestre **`VSC Mobile: ON`** y la pestaña **Actividad** diga `En vivo (2 vías)`.

---

## 3. Un mensaje apareció como `Cancelado` en el móvil aunque VS Code sí respondió

- **Causa (resuelta en la versión actual):** una carrera de sincronización cuando `POST /chat/send` y el lector de `chatSessions/*.json` coincidían en el mismo instante, provocando que `chatReducer` cancelara el primer turno.
- **Solución:** asegúrate de correr la versión actual de `host/server.mjs` (`Reiniciar todo` en la extensión). Si ocurre con `FreeLLMAPI (directo)` y un error `HTTP 502`, suele ser saturación del modelo upstream: cambia a `auto` u otro modelo del desplegable.

---

## 4. La consola muestra lo que envío desde el teléfono, pero no lo que escribo en el PC

- **Causa:** las terminales abiertas en Windows antiguos (como **Windows 10 LTSB Build `14393`**, sin ConPTY) tienen `hasShellIntegration: false`.
- **Solución:**
  1. En VS Code, abre **`VSC Mobile: ON` → `Abrir terminal enlazada 2 vías (VSC Mobile)`** (o envía un comando desde la pestaña Terminal del móvil).
  2. Escribe siempre dentro de esa pestaña llamada **`VSC Mobile`**, que usa `Start-Transcript` para reflejar ambos lados en tiempo real.
  3. En Windows 10 `1809+`, Windows 11, macOS y Linux con `shellIntegration` activa, cualquier terminal integrada funciona de forma nativa.

---

## 5. `adb devices` sale vacío o `unauthorized`

- Comprueba que el cable sea **de datos** (no solo carga).
- Desbloquea el teléfono y acepta el diálogo de autorización RSA.
- Verifica que *Depuración por USB* siga activa.
- Reaplica túneles desde **`VSC Mobile: ON` → `Reaplicar túneles USB (adb reverse)`**.
- Si usas una versión muy antigua de `Minimal ADB and Fastboot`, sustitúyela por **SDK Platform Tools** oficial de Google.

---

## 6. No puedo conectar por ADB Wi-Fi entre PC y móvil

- Comprueba que ambos dispositivos estén en la **misma subred IP** (por ejemplo ambos en `192.168.0.x`).
- Si el PC está por Ethernet en `172.16.x.x` y el teléfono en Wi-Fi `192.168.0.x`, no hay ruta directa: usa **Tailscale Personal** ([docs/CONNECTIONS.md](CONNECTIONS.md)).

---

## 7. Problemas conocidos del repositorio en su estado actual

| Problema | Estado / Solución temporal |
| :--- | :--- |
| **`npx cap sync android` da `EPERM` en Windows** | Ocurre por bloqueo de archivos de Windows en `android/capacitor-cordova-android-plugins/src`. Reiniciar o cerrar procesos resuelve el bloqueo; no afecta al build en GitHub Actions (Linux). |
| **`Error: EADDRINUSE 127.0.0.1:8765` o `5173`** | Ya hay un host o Vite ejecutándose (por ejemplo iniciado automáticamente por la extensión). Usa **`VSC Mobile: ON` → `Reiniciar todo`** o cierra el proceso previo. |
| **`Error 429 Too Many Requests` al conectar** | Hubo 5 intentos fallidos seguidos desde tu IP; espera el tiempo indicado en `Retry-After` (1 min base con backoff exponencial) y verifica la clave actual. |

---

## 8. `Error 401` o `403` al conectar

- **`401 Unauthorized`:** la clave de 8 dígitos no coincide con `.vsc-bridge/host-auth.json` (quizá se migró o se rotó). Vuelve a copiarla desde el menú de **`VSC Mobile: ON`** (arriba del panel) o **`Ver estado y clave fija`**.
- **`403 Forbidden`:** el header `Origin` del navegador no está en la lista `DEFAULT_ORIGINS` de `host/server.mjs` (ver [docs/CONNECTIONS.md](CONNECTIONS.md)).
