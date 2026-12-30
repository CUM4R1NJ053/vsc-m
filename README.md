# VSC Mobile 📱💻

Lleva el poder de VS Code a tu teléfono Android. Este proyecto permite conectar tu móvil a tu PC para chatear con tus agentes de IA, tirar comandos en la terminal y revisar código estés donde estés, sin pagar servidores y de forma privada.

![License](https://img.shields.io/badge/License-MIT-blue.svg)
![Node](https://img.shields.io/badge/Node->=22.12.0-brightgreen.svg)
![Android](https://img.shields.io/badge/Android-10%2B-lightgrey.svg)

---

## 📸 Capturas reales (Android `Infinix X6525`)

| Conexión | Chat + aviso | Cambios (Git Diff) | Aprobar comandos |
| :---: | :---: | :---: | :---: |
| ![Conexión](docs/assets/screenshot-connect.png) | ![Chat](docs/assets/screenshot-chat.png) | ![Cambios](docs/assets/screenshot-diffs.png) | ![Agentes](docs/assets/screenshot-agents.png) |

| Ejecutado + avance | Terminal enlazada | Actividad + alertas | Selector de modelos |
| :---: | :---: | :---: | :---: |
| ![Aprobado](docs/assets/screenshot-approved.png) | ![Terminal](docs/assets/screenshot-terminal.png) | ![Actividad](docs/assets/screenshot-activity.png) | ![Modelos](docs/assets/screenshot-models.png) |

---

## 🔥 ¿Qué puedes hacer con VSC Mobile?

Olvídate de las apps que solo simulan un editor. Esto se conecta **realmente** a tu VS Code de escritorio:

* **IA Sincronizada**: Chatea con Copilot o tus modelos locales desde el teléfono. Si cambias de modelo en el PC, se cambia en el móvil.
* **Terminal Real**: Ejecuta `npm install`, corre tus tests o cualquier comando de consola directamente desde el teléfono.
* **Seguridad Primero**: Conexión protegida por clave de 8 dígitos en local (o `AHP_HOST_TOKEN` fuerte >= 16 caracteres para túneles), comparación en tiempo constante y bloqueo temporal automático (`HTTP 429` con backoff exponencial) tras 5 intentos fallidos.
* **Cero Cables**: Funciona por USB (adb), por Wi-Fi local o incluso desde la calle usando Microsoft Dev Tunnels.
* **Explorador Ligero**: Revisa tus archivos rápido (lectura de hasta 64KB por archivo) con bloqueo automático de archivos sensibles como `.env`.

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
   * Conecta el cable USB y activa la "Depuración USB".
   * Abre `http://127.0.0.1:5173/` en Chrome de tu teléfono.
   * Copia la clave de 8 dígitos que aparece en la barra inferior de VS Code.
   * Toca **Conectar** y listo.

---

## 📋 Estado del Proyecto

Este es un proyecto personal en constante mejora. Aquí el resumen real de lo que hay:

* ✅ **Listo y funcionando**: Chat sincronizado, Terminal, Cambio de Modelos, Pestaña de Agentes conectados, Conexión USB/LAN, Seguridad Anti-Fuerza Bruta (`HTTP 429` + backoff exponencial), empaquetado `.vsix` desde Node.
* 🟡 **En desarrollo**: Notificaciones push (falta `google-services.json`), seguridad biométrica real (`AndroidKeyStore`).
* 🔴 **Por hacer**: Publicación oficial en tiendas, modo offline total.

---

## 🔌 Modos de Conexión

| Modo | Cuándo usarlo | Cómo se activa |
| :--- | :--- | :--- |
| **USB** | En el escritorio | Cable conectado + ADB. |
| **Wi-Fi (LAN)** | En la misma red | Menú VS Code → Configurar exposición → Red Local. |
| **Remoto** | Desde cualquier lugar | Menú VS Code → Microsoft Dev Tunnel. |

---

## ✨ Nota del creador

Este proyecto nació por pura necesidad. Quería usar VS Code desde el teléfono de forma fluida, y cuando salió **Antigravity** de Google me di cuenta de que no era compatible con mi móvil. En lugar de esperar, decidí tomar esa idea, ver cómo estaba hecha y armar mi propia versión que funcionara en cualquier Android. Es una alternativa hecha por y para desarrolladores que buscan esa misma libertad.

---

## 📄 Licencia

MIT - Úsalo, mejóralo o compártelo.
