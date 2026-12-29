# VSC Mobile 📱💻

Lleva el poder de VS Code a tu teléfono Android. Este proyecto permite conectar tu móvil a tu PC para chatear con tus agentes de IA, tirar comandos en la terminal y revisar código estés donde estés, sin pagar servidores y de forma privada.

![License](https://img.shields.io/badge/License-MIT-blue.svg)
![Node](https://img.shields.io/badge/Node->=22.12.0-brightgreen.svg)
![Android](https://img.shields.io/badge/Android-10%2B-lightgrey.svg)

---

## 🔥 ¿Qué puedes hacer con VSC Mobile?

Olvídate de las apps que solo simulan un editor. Esto se conecta **realmente** a tu VS Code de escritorio:

*   **IA Sincronizada**: Chatea con Copilot o tus modelos locales desde el teléfono. Si cambias de modelo en el PC, se cambia en el móvil.
*   **Terminal Real**: Ejecuta `npm install`, corre tus tests o cualquier comando de consola directamente desde el teléfono.
*   **Seguridad Primero**: Conexión protegida por clave de 8 dígitos (estilo AnyDesk) y baneo automático si alguien intenta adivinar tu clave.
*   **Cero Cables**: Funciona por USB (adb), por Wi-Fi local o incluso desde la calle usando Microsoft Dev Tunnels.
*   **Explorador Ligero**: Revisa tus archivos rápido (lectura de hasta 64KB por archivo) con bloqueo automático de archivos sensibles como `.env`.

---

## 🛠️ Instalación Rápida (en 5 minutos)

Necesitas tener **Node.js 22+**, **Git**, **VS Code** y **ADB** instalados en tu PC.

1. **Clona el repositorio:**
   ```bash
   git clone https://github.com/CUM4R1NJ053/vsc-m.git
   cd vsc-m
   npm install
   ```

2. **Instala la extensión en tu VS Code:**
   Abre una terminal PowerShell dentro de la carpeta del proyecto y corre:
   ```powershell
   .\scripts\pack-extension.ps1 -Install -Force
   ```
   *(Luego recarga VS Code con `Developer: Reload Window`)*.

3. **Conecta tu teléfono:**
   *   Conecta el cable USB y activa la "Depuración USB".
   *   Abre `http://127.0.0.1:5173/` en Chrome de tu teléfono.
   *   Copia la clave de 8 dígitos que aparece en la barra inferior de VS Code.
   *   Toca **Conectar** y listo.

---

## 📋 Estado del Proyecto

Este es un proyecto personal en constante mejora. Aquí el resumen real de lo que hay:

*   ✅ **Listo y funcionando**: Chat sincronizado, Terminal, Cambio de Modelos, Conexión USB/LAN, Seguridad Anti-Fuerza Bruta.
*   🟡 **En desarrollo**: Notificaciones push, seguridad biométrica (huella), empaquetado `.vsix` desde Node.
*   🔴 **Por hacer**: Publicación oficial en tiendas, modo offline total.

---

## 🔌 Modos de Conexión

| Modo | Cuándo usarlo | Cómo se activa |
| :--- | :--- | :--- |
| **USB** | En el escritorio | Cable conectado + ADB. |
| **Wi-Fi (LAN)** | En la misma red | Menú VS Code → Configurar exposición → Red Local. |
| **Remoto** | Desde cualquier lugar | Menú VS Code → Microsoft Dev Tunnel. |

---

## ✨ El porqué de este proyecto (Nota Personal)

Llevaba tiempo con la idea de poder manejar mis proyectos de VS Code desde el móvil, algo ligero pero real. Cuando Google lanzó la app de **Antigravity**, me encantó el concepto, pero me llevé la decepción de que no era compatible con mi teléfono.

En lugar de quedarme con las ganas, usé esa frustración como motor. Analicé cómo funcionaba su lógica, conecté los puntos con lo que ya venía pensando y decidí construir mi propia alternativa. **VSC Mobile** es el resultado de querer llevar esa misma libertad a cualquier dispositivo Android, sin dejar a nadie fuera.

---

## �📄 Licencia

MIT - Úsalo, mejóralo o compártelo.