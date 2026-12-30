# Cómo contribuir

¡Gracias por tu interés en mejorar **VSC Mobile**! Este proyecto busca funcionar de forma gratuita (`$0`), en **cualquier Android 10+** y en **VS Code clásico (`1.90–1.128.x`) o moderno (`1.129+`)**.

---

## Cómo puedes ayudar

- **Probar en otros teléfonos Android (10–16+)** y reportar compatibilidad de WebView, teclado y pantalla.
- **Probar en otras versiones de VS Code** (`1.90+`, macOS, Linux, Windows 10/11).
- **Mejorar la documentación**, añadir capturas o grabar una demo de 30–60 s (ver [docs/assets/README.md](docs/assets/README.md)).
- **Corregir errores** o proponer mejoras pequeñas y enfocadas.

---

## Reportar errores o proponer funciones

Usa las plantillas de GitHub Issues:
- [Reportar un error](.github/ISSUE_TEMPLATE/bug_report.yml)
- [Proponer una función](.github/ISSUE_TEMPLATE/feature_request.yml)

> **Seguridad:** no publiques jamás claves fijas, tokens, archivos `.env`, `host-auth.json` ni API keys en un Issue o Pull Request.

---

## Flujo de desarrollo

1. **Haz fork** y crea una rama a partir de `main`:
   ```bash
   git checkout -b fix/nombre-corto
   ```
2. **Instala dependencias:**
   ```bash
   npm install
   ```
3. **Ejecuta las comprobaciones antes de abrir el Pull Request:**
   ```bash
   npm run typecheck
   npm test
   npm run test:e2e
   npm run build
   npm run check:android
   ```
   Si modificaste `companion-ext/extension.js`, verifica también su sintaxis:
   ```bash
   node --check companion-ext/extension.js
   ```
4. **Haz cambios pequeños y claros.** Evita dependencias de pago o que rompan **Android 10 (`minSdkVersion=29`)** o **Node 22**.
5. **Abre el Pull Request** describiendo: qué cambiaste, por qué, en qué versión de VS Code/Android probaste y el resultado real de las pruebas.

---

## Principios del proyecto

- **Cero dependencias de pago (`$0`)** para la app cliente y su infraestructura base.
- **Sin obligar a actualizar VS Code:** cualquier mejora en la extensión debe respetar `engines.vscode: "^1.90.0"`.
- **Simplicidad y honestidad:** documenta qué está probado, qué es experimental y qué no se pudo verificar.
- **Privacidad por defecto:** loopback `127.0.0.1` en local y `wss://` obligatorio fuera de loopback.

---

## Problemas técnicos abiertos de mantenimiento (buenas primeras contribuciones)

- Añadir script `scripts/pack-extension.sh` para instalar/empaquetar fácilmente en macOS y Linux.
- Implementar la interfaz de emparejamiento por código QR (`qrcode` y `jsqr` ya están en `package.json`).
- Migrar el almacenamiento de credenciales de `localStorage` a `AndroidKeyStore` + `BiometricPrompt`.
- Ampliar la matriz de pruebas en dispositivos Android `10`, `14`, `15` y `16` y en VS Code `1.129+`.
