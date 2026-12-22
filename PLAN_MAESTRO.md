# Análisis Comparativo y Plan Maestro v4: App Móvil para Agentes (sin actualizar VS Code)

**Fecha:** 22 de diciembre de 2026  
**Estado:** `FASE 1 INICIADA EN LOCAL` — **Cambio crítico de arquitectura:** este equipo corre **Windows 10 Enterprise 2016 LTSB (Build `14393`)** con **Intel Core i5-2400** y **`VS Code 1.108.2` fijo** (no se actualiza). Por eso el host en PC **ya no depende de `code agent host` (`1.129+`)**, sino de un **host AHP independiente en Node 22** compatible tanto con `VS Code 1.108.2` como con cualquier `code agent host` futuro (`1.129+`).

**Documentos relacionados:**
- Histórico de los 3 PDFs y reporte Goldfish resuelto: [goldfish_review_report.md](file:///c:/Users/ADMIN/Desktop/vsc-m/goldfish_review_report.md)
- Guía de pruebas manuales (actualizada para equipos con VS Code `1.129+` o host Node 22): [FASE_0_PRUEBAS.md](file:///c:/Users/ADMIN/Desktop/vsc-m/FASE_0_PRUEBAS.md)

---

## 0. Hardware y software real auditado (22/12/2026)

| Componente | Detectado | Impacto arquitectónico |
| :--- | :--- | :--- |
| **Sistema operativo** | `Windows 10 Enterprise 2016 LTSB` (`10.0.14393`) | Explica por qué **VS Code `1.108.2`** es la última versión estable que funciona en este equipo. **No se actualiza.** |
| **CPU / RAM** | `Intel Core i5-2400 @ 3.10GHz` · `11.8 GB RAM` | Evitar Android Studio/emuladores pesados locales; compilar APK en GitHub Actions (`$0`). |
| **VS Code** | `1.108.2` (subcomandos: `chat`, `serve-web`, `tunnel`) | **Sin `code agent host`** (`1.129+`) ni `chat.agentHost.openOnWebAndMobile.enabled` (`1.150`). |
| **Node.js** | `v22.14.0` | Compatible con **Capacitor `8.7.1`**, **`@microsoft/agent-host-protocol@1.1.0`** y **`@ahpd/sdk@0.17.1`** (`>=22.1`). |
| **Git** | `2.56.0.windows.4` (`user.name` / `user.email` listos) | Listo en `c:\Users\ADMIN\Desktop\vsc-m`. |
| **Java / Android SDK** | JRE `1.8.0_511` (`javac`: no, `ANDROID_HOME`: vacío) | Compilación Android en la nube vía `.github/workflows/ci.yml` (JDK 21 + SDK 36). |
| **ADB** | `1.0.39` (`Minimal ADB and Fastboot`, 2017) | Sin teléfono conectado en la auditoría; probar `adb reverse` al conectar el móvil (o usar `platform-tools` oficial gratis). |
| **Disco `C:`** | `346.5 GB` libres | Espacio suficiente. |
| **Extensiones IA en VS Code** | `github.copilot@1.388.0`, `github.copilot-chat@0.36.2` / `0.48.1`, `google.geminicodeassist@2.113.0`, `rooveterinaryinc.roo-cline@3.51.1`, `hermes.agente-vsc@1.2.0`, `rolando-s-solutions.freellmapi-vscode@0.2.0`, `freellmapi.freellmapi-provider@1.0.0` | Ninguna expone `agentHost` ni `cli.remote.enabled`. El host AHP en Node 22 permite desacoplarse de la versión de VS Code. |
| **Teléfono actual de pruebas** | `Infinix Smart 8` (**Android 13 Go Edition** + XOS) | Objetivo técnico sigue siendo **Android 10–16+** (`minSdkVersion = 29` / `targetSdkVersion = 36`). |

---

## 1. Arquitectura v4 (independiente de la versión de VS Code · `$0`)

```text
[Android 10–16+ · Preact + Vite + TS + Capacitor 8.7.1]
   └─ @microsoft/agent-host-protocol@1.1.0 (/client + /ws)
         │  Fase 1: ws://127.0.0.1:<puerto> vía adb reverse (USB loopback)
         ▼
[Cualquier Host AHP estándar]
   ├─ En ESTE PC (VS Code 1.108.2, sin actualizar): host/ Node 22 (`@ahpd/sdk@0.17.1`)
   │     ├─ Fase 1: Host AHP local real (sesiones, streaming, cancelación, pruebas de corte)
   │     └─ Fase 2–3 (opcional): adaptador a proveedor OpenAI-compatible local o cola/CLI
   └─ En PCs con VS Code 1.129+: `code agent host` nativo (mismo cliente Android, cero cambios)
```

### Decisiones clave (`$0` + Ponytail)
- **App cliente e infraestructura propia: `$0`.** *(Cuotas de modelos de IA, túneles externos como Dev Tunnels [5 GB/mes por usuario, HTTP `429`] o registro opcional único de `$25 USD` en Google Play son externos.)*
- **Stack móvil pineado a Node 22:** `preact` + `vite` + `typescript` + `@capacitor/core`, `@capacitor/cli`, `@capacitor/android` **`8.7.1`** (`minSdkVersion = 29`, `targetSdkVersion = 36`, **compatibilidad con Android 10 WebView Chromium 77+**). *(Capacitor `9.2.0` pide Node 24+ y `targetSdk 37`; queda para actualización futura.)*
- **Sin abstracciones innecesarias (Ponytail):** Se usa `WebSocketTransport` directo de `@microsoft/agent-host-protocol/ws` (sin wrapper `HostTransport`), estructura plana `src/`, un solo `.github/workflows/ci.yml` (`assembleDebug`, `CAP_ENV=dev`, `bash ./gradlew`, `retention-days: 7`, check `minSdk==29`/`targetSdk==36`), sin `Foreground Service` en Fase 1–2, sin `src/redaction/` en cliente. `npm run host` usa dependencias de desarrollo (`@ahpd/sdk`, `ws`), por lo que corre desde el repo con `npm install`.
- **Seguridad honesta en Fase 1:** Loopback estricto `127.0.0.1` (sin exposición LAN/remota abierta). Token de sesión en `host/` validado en handshake/auth; **no** hardcodear jamás API keys en el repo ni en el APK.
- **Compatibilidad Android 10–16+:**
  - `minSdkVersion = 29` (override explícito sobre el default `24` de Capacitor 8) y `targetSdkVersion = 36` (**vigente** en Google Play desde el 31/08/2026).
  - WebView de Android 10 salió de fábrica con **Chromium ~74–77** → Vite compila con target compatible (`chrome77`/`es2020`) y `src/main.tsx` incluye chequeo mínimo de soporte (`WebSocket`, `localStorage`, `crypto.randomUUID` con fallback).
  - Mixed Content en Capacitor Android: `capacitor.config.ts` documenta `server.androidScheme: 'http'` **solo en dev** o estrategia explícita de `ws://` sobre loopback (`network_security_config.xml` en `src/debug/`). **En producción remota (Fase 4)** se exigirá `wss://` (HTTPS/TLS).
  - `targetSdk 36` edge-to-edge (`env(safe-area-inset-*)` + `viewport-fit=cover`).
  - API 29 (`BiometricPrompt` + `CryptoObject`) y API 33–36 (`POST_NOTIFICATIONS`, Photo Picker, `foregroundServiceType` + `onTimeout()` en `dataSync`, alineación 16 KB `.so`) aplican en Fases 2–4.

---

## 2. Fases actualizadas

- **Fase 1 (EN CURSO — ahora mismo, 100 % verificable en este PC sin actualizar VS Code):**
  - `src/main.tsx`, `src/app.tsx`, `src/client.ts` (`AhpClient` + `WebSocketTransport`), `src/queue.ts` (`localStorage`, `clientRequestId`, `ESTADO_DESCONOCIDO`, **sin auto-envío al reconectar**).
  - `host/server.mjs`: host AHP real en Node 22 (`@ahpd/sdk@0.17.1`) ligado a `127.0.0.1`, con streaming real, historial multi-turno (últimos 12 turnos en OpenAI-compatible), cancelación idempotente, **clave fija persistente tipo AnyDesk** en `.vsc-bridge/host-auth.json` (git-ignored, regenerable con `npm run host -- --rotate-key`) y autodetección en runtime de **FreeLLMAPI** desde `%APPDATA%\Code\User\settings.json` (sin hardcodear ni loguear claves).
  - Cliente (`src/app.tsx` + `src/client.ts`): guardado opcional de clave fija (`Recordar este dispositivo` + auto-conexión al abrir + `Olvidar clave guardada`), selector searchable de agentes/modelos (`message.model.id`) y puentes reales para `VS Code 1.108.2` (`freellmapi`, `agente-vsc`, `vscode-chat` 1-sentido, `local-echo`).
  - Pruebas automatizadas: `Vitest` (+ `InMemoryTransport`) + test real end-to-end por WebSocket contra `host/server.mjs`.
  - CI: `.github/workflows/ci.yml` (`npm ci`, `tsc --noEmit`, `vitest run`, `vite build`, `cap sync android`, check `minSdk==29`/`targetSdk==36`, `assembleDebug`, `retention-days: 7`).
- **Fase 2 — UI 3 pestañas + backend real para `VS Code 1.108.2` + `v0.1` APK:**
  - Barra superior fija + pestañas `Archivos/Diffs` (`ahp-changeset:/`), `Agente` (resumen estructurado + aprobaciones con TTL/alcance/revocación), `Terminal` (solo lectura con truncado para 3–4 GB RAM).
  - Conector de agente real en `host/` para este equipo sin actualizar VS Code: p. ej. endpoint OpenAI-compatible configurado por variable de entorno (sin hardcodear claves) y/o lectura/envío a la cola local de `hermes.agente-vsc` (tras auditar su formato).
  - Signing keystore vía GitHub Secrets → `v0.1` APK firmado en GitHub Releases.
  - Matriz de pruebas: Infinix Smart 8 (**Android 13 Go**) + emulador/test lab API `29`, `34` y `36`.
- **Fase 3 — Seguridad fuerte (`companion/` + plugin Kotlin Keystore API 29+):**
  - Decisiones abiertas antes de Fase 3: `Issue 1` (A: proxy obligatorio para remoto vs B: helper local de hooks/worktrees). Instalar JDK 21 + Android SDK CLI local antes de depurar Kotlin.
- **Fase 4 — Salida a la calle (`$0`) y multimodal:**
  - Decisiones abiertas antes de Fase 4: `Issue 2` (A: push/FCM/`ntfy` BYO personal vs B: backend emisor gratuito público).
  - Un solo transporte remoto principal primero (Dev Tunnels BYO [5 GB/mes, `429`], Tailscale/ZeroTier Personal [no comercial], o relay ciego self-hosted).
- **Fase 5 — Distribución pública (opcional):**
  - `$0`: GitHub Releases + Obtainium.
  - Google Play (`$25 USD` único opcional): Data Safety, política de privacidad, modo demo offline y 15–20 testers (mínimo 12) durante 14 días continuos.

---

## 3. Decisiones `ESCALATE` registradas

- **`Issue 9` (raíz Git):** Se usa `c:\Users\ADMIN\Desktop\vsc-m` directamente (`git init` + `.gitignore` ignorando `planes/*.pdf`, `node_modules/`, `dist/`, APKs y secretos) siguiendo la instrucción *"trabaja por tu cuenta"*.
- **`Issue 1` (`companion/` en Fase 3):** Pendiente para antes de Fase 3 (Opción A: proxy obligatorio para remoto / Opción B: helper local opcional).
- **`Issue 2` (push/relay en Fase 4):** Pendiente para antes de Fase 4 (Opción A: personal/BYO / Opción B: público multi-usuario).
