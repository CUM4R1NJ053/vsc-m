# VSC Mobile Bridge

Extensión de VS Code que convierte tu editor en el centro de control para desarrollar y sincronizar apps móviles.

## Qué hace

**Control a 1 click desde la barra inferior:** muestra `VSC Mobile: ON` / `PARCIAL` / `OFF` y gestiona automáticamente:
- Puente local de VS Code (`127.0.0.1`)
- Host AHP (`127.0.0.1:8765`)
- Interfaz web Vite (`127.0.0.1:5173`)
- Servidor ADB y túneles `adb reverse`

**Sincronización 2 vías:** sincroniza conversaciones, modelo IA y terminal entre PC y móvil.

**Terminal compartida:** refleja comandos y salida entre PC y móvil.

## Comandos

| Comando | Descripción |
|---------|-------------|
| `VSC Mobile: Encender todo` | Levanta puente, Host AHP (8765), Web App (5173), ADB y túneles |
| `VSC Mobile: Apagar todo` | Detiene procesos y cierra el puente |
| `VSC Mobile: Reiniciar todo` | Apaga y vuelve a encender todo limpio |
| `VSC Mobile: Ver estado` | Muestra estado por servicio y clave fija |
| `VSC Mobile: Abrir terminal enlazada` | Terminal compartida 2 vías |

## Instalación

Empaqueta e instala `companion-ext/` como `.vsix`:

```powershell
# Ejecutar desde la raíz del proyecto vsc-m
.\scripts\pack-extension.ps1
# O manualmente:
code --install-extension companion-ext\extension.vsix --force
```

## Uso

Haz click en **`VSC Mobile: ON`** en la barra de estado inferior para abrir el panel de control.

## Conexión sin cable USB

Usa Tailscale o ADB por Wi-Fi para conectarte sin USB:

```bash
# ADB por WiFi (misma red)
adb tcpip 5555
adb connect <IP-TELÉFONO>:5555
adb reverse tcp:5173 tcp:5173
adb reverse tcp:8765 tcp:8765
```

## Archivos

- `extension.js` - Código de la extensión
- `package.json` - Configuración del paquete
- `README.md` - Este documento