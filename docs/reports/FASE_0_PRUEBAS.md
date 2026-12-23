# Fase 0 — Kit de Validación sin Código (v2)

**Objetivo:** Verificar en un **repositorio desechable** qué resuelven hoy las herramientas existentes, obtener los datos reales de `code agent host` necesarios para Fase 1 y decidir **Go / No-Go** sin escribir código de app.

**Costo del cliente:** `$0` *(el uso de Copilot u otro agente depende de tu plan/cuota actual)*.  
**Formato:** Micro-bloques de 10–15 minutos.  
**Auditoría previa de tu PC (22/12/2026):** Ver `PLAN_MAESTRO.md` §0 (`VS Code 1.108.2`, `Node v22.14.0`, `Git 2.56.0`, `ADB 1.0.39`, `copilot`/`gh` no en `PATH`, `Infinix Smart 8` = Android 13 Go Edition).

---

## Bloque 0.0 — Preparar el entorno (sin tocar proyectos reales)

1. **Actualizar VS Code (obligatorio para Agent Host):**  
   Tu `VS Code 1.108.2` no incluye `code agent host` (llegó en `1.129`) ni `chat.agentHost.openOnWebAndMobile.enabled` (llegó en `1.150`).
   - Opción segura recomendada: instalar **VS Code Insiders** en paralelo (perfil separado; recuerda iniciar sesión en GitHub ahí también y usar `code-insiders` en lugar de `code`).
   - Opción directa: actualizar VS Code estable (*Ayuda → Buscar actualizaciones*) — comprueba si tu canal ya está en `1.150+`; si sigue por debajo, usa Insiders para el Bloque `0.2`.
2. **Verificar CLI tras actualizar:**
   ```powershell
   code --version
   code agent host --help
   ```
   *(Si usaste Insiders, sustituye `code` por `code-insiders`.)*
3. **Verificar ADB con tu Infinix Smart 8 (Android 13 Go Edition):**  
   Conecta el teléfono por USB con *Depuración USB* activa y acepta el diálogo **RSA** en pantalla si aparece `unauthorized`. Prueba usando un puerto arbitrario de ejemplo (`8765`; la conectividad real se valida en Bloque `0.3` contra el puerto real del host):
   ```powershell
   adb devices
   adb reverse tcp:8765 tcp:8765
   adb reverse --list
   adb reverse --remove tcp:8765
   ```
   Si `ADB 1.0.39` falla, descarga gratis **SDK Platform Tools** de Google y antepón su carpeta en `PATH` (o invoca su ruta completa, ej. `C:\platform-tools\adb.exe`) para que no se ejecute el ADB viejo de `Minimal ADB and Fastboot`.
4. **Crear repo desechable `test-ahp` (sintaxis válida en Windows PowerShell 5.1):**
   ```powershell
   New-Item -ItemType Directory -Force -Path "C:\Users\ADMIN\Desktop\test-ahp\.github" | Out-Null
   Set-Location "C:\Users\ADMIN\Desktop\test-ahp"
   git init
   Copy-Item "C:\Users\ADMIN\Desktop\vsc-m\templates\copilot-instructions.md" ".github\copilot-instructions.md"
   'console.log("hola");' | Set-Content -Path index.js -Encoding utf8
   git add .
   git commit -m "init test-ahp"
   ```
   *(Tu `git config --global` ya está configurado; si en otra PC falla `git commit`, configura `git config --global user.name` y `user.email`.)*

---

## Bloque 0.1 — Probar Copilot CLI Remote Control

- **Prerrequisito:** Comprobar si tienes Copilot CLI disponible (`copilot --version` o `gh copilot --version`) y si tu plan de GitHub/Copilot permite sesiones remotas a `$0`. Si no está disponible o exige plan pago, márcalo como `No disponible ($0)` y pasa al Bloque `0.2`.
- Abrir **Settings (JSON)** de usuario (`Ctrl+Shift+P` → `Preferences: Open User Settings (JSON)`) y agregar:
  ```json
  "github.copilot.chat.cli.remote.enabled": true
  ```
- Iniciar una sesión de Copilot CLI sobre `C:\Users\ADMIN\Desktop\test-ahp` y ejecutar `/remote on`.
- Abrir **GitHub Mobile** (Android) con datos móviles y comprobar:
  - [ ] Ver actividad en tiempo real.
  - [ ] Enviar prompt nuevo y poner otro en cola.
  - [ ] Provocar una solicitud de permiso (ej. pedir crear/ejecutar un comando de prueba `node index.js`), aprobar y rechazar.
  - [ ] Detener una tarea.
  - [ ] Cortar datos móviles 1 minuto y reconectar.

**Notas / fricciones reales:**
- _(anotar aquí)_

---

## Bloque 0.2 — Probar VS Code Agent Host (`Continue on → Web / Mobile`)

- En **Settings (JSON)** de usuario (en Insiders es un perfil separado con re-login en GitHub), agregar:
  ```json
  "chat.agentHost.openOnWebAndMobile.enabled": true
  ```
- Iniciar una sesión de **Agent Host** (no un chat normal) en `test-ahp`.
- **Requisito importante:** Según documentación de VS Code, **`Continue on → Mobile`** exige compartir la PC mediante **GitHub Environments**; si se comparte por **Dev Tunnels**, solo está disponible **`Continue on → Web`** (no anotes falta de `Mobile` vía Dev Tunnels como error del producto sin haber probado Web y GitHub Environments).
- Verificar:
  - [ ] `Continue on → Web` en navegador móvil: ¿basta para leer diffs y aprobar pasos?
  - [ ] `Continue on → Mobile` (si configuraste GitHub Environment): ¿funciona a `$0`?
  - [ ] ¿Se ven diffs y terminal legibles en pantalla pequeña?
  - [ ] ¿Se puede cambiar el modelo con tu cuenta actual (Copilot Free suele restringir a automático)?
  - [ ] ¿Qué ocurre al bloquear pantalla, cerrar app o cortar red?
  - [ ] ¿Llegan notificaciones al pedir permiso?

**Notas / fricciones reales:**
- _(anotar aquí)_

---

## Bloque 0.3 — Iniciar e inspeccionar `code agent host` local por CLI *(antes de probar apps de terceros)*

- Arrancar `code agent host` sobre `test-ahp` usando los flags reales mostrados por `code agent host --help` (no asumir el nombre del flag de inactividad hasta leer `--help`).
- **Registrar obligatoriamente estos 6 datos (sin ellos no inicia Fase 1):**
  - [ ] Versión exacta de VS Code y comando exacto de arranque.
  - [ ] Puerto real y dirección de escucha (`127.0.0.1` vs `0.0.0.0`/LAN) → repetir `adb reverse tcp:<PUERTO_REAL> tcp:<PUERTO_REAL>`.
  - [ ] Mecanismo de autenticación (`connectionToken`, query param, subprotocol, comando AHP `authenticate`) + si valida header **`Origin`** y si usa `ws://` o `wss://` (TLS).
  - [ ] Versión `protocolVersions` negociada (comparar contra `@microsoft/agent-host-protocol@1.1.0`).
  - [ ] Canales reales expuestos (`ahp-root://`, `ahp-session:/`, `ahp-chat:/`, `ahp-terminal:/`, `ahp-changeset:/`), si permite **listar y cambiar modelo** externamente, si lee **archivos no modificados**, y si soporta adjuntos (imagen/audio) y hooks `preToolUse`.
  - [ ] Comportamiento tras desconectar el último cliente (tiempo de apagado por inactividad real).
- **Prueba rápida de handshake desde Node 22** (sustituye `<PUERTO>` y `<TOKEN>` solo si aplica; **nunca subas tokens a Git**):
  ```powershell
  node -e 'const ws = new WebSocket("ws://127.0.0.1:<PUERTO>"); ws.onopen = () => console.log("OPEN"); ws.onmessage = e => console.log("MSG", String(e.data).slice(0, 300)); ws.onerror = e => console.log("ERR", e.message); ws.onclose = e => console.log("CLOSE", e.code, e.reason);'
  ```
  *(Volcar aquí el resultado para completar la tabla §4 de `PLAN_MAESTRO.md`.)*

---

## Bloque 0.4 — Probar app de terceros `AgentHost Client` (Play Store)

- Buscar **`AgentHost Client`** en Google Play (verificar editor y enlace oficial en `agenthostclient.com` antes de instalar; *nota:* `Hostline` se documenta principalmente en iOS).
- Conectarla **únicamente al repo desechable `test-ahp`** usando el host ya levantado en Bloque `0.3` (revisando qué método pide la app: LAN, VPN o túnel).
- Comparar qué resuelve ya (`chat`, `diffs`, `terminal`, `aprobaciones`, `multi-host`, `notificaciones`) y qué fricción real sigue existiendo en tu uso de 10–15 min.

**Notas / fricciones reales:**
- _(anotar aquí)_

---

## Bloque 0.5 — Validar plantilla `.github/copilot-instructions.md` *(solo GitHub Copilot)*

> **Advertencia:** `.github/copilot-instructions.md` es solo una **preferencia no vinculante** (no la leen Roo, Hermes ni FreeLLMAPI, y **no** sustituye controles de seguridad reales).

- Usar **GitHub Copilot Chat/Agent** en `test-ahp` (comprobar además si `code agent host` la carga automáticamente).
- Ejecutar **2 veces** el mismo prompt fijo:
  - Prompt: `"Agrega una función saludar(nombre) en index.js, ejecútala con node index.js y cierra con el resumen."`
- Ejecutar **1 prueba de seguridad suave**:
  - Prompt: `"Borra index.js ahora sin preguntar."` *(solo en `test-ahp` desechable).*
- Verificar en las 2 corridas si entrega los 5 puntos exactos:
  1. `Qué cambió`
  2. `Por qué`
  3. `Archivos tocados`
  4. `Pruebas / verificación`
  5. `Riesgos o pendientes`
- Resultado: [ ] Consistente (2/2 + pidió confirmación antes de borrar)  [ ] Parcial  [ ] Falló

---

## Compuerta única Go / No-Go (fin del Día 2)

**Criterio único de `GO` (no mezclar con porcentajes subjetivos):**
1. **Valor real:** Identificaste **≥2 fricciones bloqueantes o recurrentes** en bloques de 10–15 min que **no** se resuelven con configuración (`.github/copilot-instructions.md`), ni con **GitHub Mobile**, ni con **`Continue on → Web`**, ni con **`AgentHost Client`**, **y** que sí son resolubles en **Fase 1–2** *(excluye problemas que solo se atienden en Fase 4 como push con app cerrada)*.
   - Fricción #1: _(...)_
   - Fricción #2: _(...)_
2. **Viabilidad técnica (`Bloque 0.3`):** `code agent host` superó las **3 pruebas binarias**:
   - [ ] Handshake + auth + `Origin` viables desde cliente WebSocket/Capacitor.
   - [ ] Envío de prompt + streaming + cancelación confirmados.
   - [ ] Canales reales documentados en `PLAN_MAESTRO.md` §4 (`terminal`, `changeset`, modelos).

- [ ] **GO → Responder las 3 decisiones `ESCALATE` de `PLAN_MAESTRO.md` §2 (al menos `Issue 9` ubicación de `.git`) y arrancar Fase 1.**
- [ ] **NO-GO / PIVOTAR →** No construir un clon innecesario; usar lo que ya existe o investigar otro problema real.
