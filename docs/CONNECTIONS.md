# Conexiones: USB, ADB por Wi-Fi y Tailscale

Por seguridad, el cliente móvil bloquea `ws://` sin cifrar fuera de `127.0.0.1` / `localhost`. Cualquier conexión remota fuera de `adb reverse` **exige `wss://` (TLS)**.

| Método | ¿Funciona fuera de casa / 4G? | Cifrado | Dificultad | Costo |
| :--- | :---: | :---: | :---: | :---: |
| **USB (`adb reverse`)** | No (cable) | Loopback USB | Muy fácil | `$0` |
| **ADB por Wi-Fi** | No (mismo Wi-Fi / subred) | Loopback por ADB | Media | `$0` |
| **Tailscale Personal** *(recomendado sin cable)* | Sí | WireGuard + HTTPS/`wss://` | Fácil | `$0` (uso personal) |
| **Dev Tunnels / Cloudflare Tunnel** | Sí | HTTPS/`wss://` | Media | `$0` con límites |

---

## 1. Cable USB (`adb reverse`) — recomendado para empezar

1. Activa *Opciones de desarrollador → Depuración por USB* en tu Android.
2. Conecta el cable y acepta el cuadro de autorización RSA en el teléfono.
3. Si usas la extensión **`VSC Mobile Bridge`**, haz click en **`VSC Mobile: ON`** → **`Reaplicar túneles USB (adb reverse)`**.
4. O hazlo manualmente en terminal:
   ```bash
   adb devices
   adb reverse tcp:5173 tcp:5173
   adb reverse tcp:8765 tcp:8765
   adb reverse --list
   ```
5. En el teléfono usa:
   - App web: `http://127.0.0.1:5173/`
   - Host WebSocket: `ws://127.0.0.1:8765`

> **Nota Windows:** si el proceso `adb` se cierra, el túnel `adb reverse` se cae. La extensión mantiene `adb nodaemon server` activo en segundo plano mientras esté encendida.

---

## 2. ADB por Wi-Fi (sin cable, en el mismo router)

Sirve cuando tu PC y tu teléfono están conectados **exactamente a la misma red local (misma subred LAN)**.

### Android 10
Conecta el cable USB **una sola vez**:
```bash
adb tcpip 5555
adb connect <IP_DEL_TELEFONO>:5555
adb reverse tcp:5173 tcp:5173
adb reverse tcp:8765 tcp:8765
```
Después puedes desconectar el cable.

### Android 11 o superior
1. Activa *Opciones de desarrollador → Depuración inalámbrica*.
2. Toca *Emparejar dispositivo con código* y ejecuta:
   ```bash
   adb pair <IP>:<PUERTO_EMPAREJAR>
   adb connect <IP>:<PUERTO_CONEXION>
   adb reverse tcp:5173 tcp:5173
   adb reverse tcp:8765 tcp:8765
   ```

> **Limitación frecuente:** si tu PC está por cable en una subred (por ejemplo `172.16.x.x`) y tu teléfono por Wi-Fi en otro router (`192.168.0.x`), no se alcanzarán por LAN. Usa **Tailscale** en ese caso. *(Radmin VPN no cuenta con cliente oficial para Android.)*

---

## 3. Tailscale Personal (sin cable, cualquier Wi-Fi o 4G)

Opción recomendada para usar VSC Mobile lejos del escritorio sin abrir puertos públicos en tu router.

1. Crea una cuenta personal gratuita en Tailscale e instala la app en tu **PC** y en tu **Android**.
2. Inicia sesión en ambos dispositivos con la misma cuenta.
3. Con los servicios locales activos (`npm run dev` en `5173` y `npm run host` en `8765`, o desde la extensión de VS Code), expónlos de forma privada con HTTPS/`wss://`:
   ```bash
   tailscale serve --bg --https=443 http://127.0.0.1:5173
   tailscale serve --bg --https=8766 http://127.0.0.1:8765
   ```
4. En el teléfono abre:
   - App web: `https://<tu-pc>.<tu-tailnet>.ts.net`
   - Host WebSocket: `wss://<tu-pc>.<tu-tailnet>.ts.net:8766`
5. Pega tu **clave fija** una vez y marca *Recordar este dispositivo*.

> **Importante:** no uses `tailscale funnel` (exposición pública a Internet) si no comprendes los riesgos; `tailscale serve` solo es visible dentro de tu red privada. Para builds APK de producción recuerda que `capacitor.config.ts` usa `https` por defecto (`CAP_ENV=dev` solo es para loopback `http`/`ws://`).

---

## 4. Otras alternativas (`wss://` con límites)

- **Microsoft Dev Tunnels (BYO):** gratuito hasta **`5 GB/mes`** por usuario; al alcanzar el límite devuelve `HTTP 429`. No existe `code agent host` en VS Code `< 1.129`.
- **Cloudflare Tunnel (`cloudflared`):** el modo *quick tunnel* genera una URL `wss://` temporal (cambia al reiniciar). Útil para pruebas rápidas.

> **Advertencia sobre `Origin`:** `host/server.mjs` solo permite por defecto orígenes loopback (`localhost`, `127.0.0.1`, `https://localhost`, `capacitor://localhost`). Al conectar una web app desde otro dominio (como `*.ts.net`), es posible que debas pasar los orígenes permitidos al host (`options.origins`) o usar la app instalada con Capacitor. *(La configuración por variable de entorno de orígenes aún no está implementada en `host/server.mjs`.)*
