# Goldfish Annotated Review Report (EGM + Ponytail + ECC)

**Status:** resolved (15 `PROPOSE FIX` aplicados el 22/12/2026 en la raíz de `vsc-m/`; 3 `ESCALATE` abiertos en `PLAN_MAESTRO.md` §2)  
**Targets:**
- [PLAN_MAESTRO.md](file:///c:/Users/ADMIN/Desktop/vsc-m/PLAN_MAESTRO.md) (`full file`)
- [FASE_0_PRUEBAS.md](file:///c:/Users/ADMIN/Desktop/vsc-m/FASE_0_PRUEBAS.md) (`full file`)
- [templates/copilot-instructions.md](file:///c:/Users/ADMIN/Desktop/vsc-m/templates/copilot-instructions.md) (`full file`)

**Veredictos crudos de los 3 revisores Goldfish aislados (contexto limpio, solo lectura):**
- `egm-comprehension`: **`comprehension unclear`** (14 hallazgos: 3 Blocker, 9 Major, 2 Nit)
- `egm-design_critic` (Zoom-Out + Critic): **`design needs revision`** (15 hallazgos: 4 Blocker, 8 Major, 3 Nit)
- `egm-implementation_readiness` + `ponytail-review`: **`implementation not ready`** (17 hallazgos: 6 Blocker, 7 Major, 4 Nit)

**Estado real de los frameworks en esta PC (verificado en disco):**
- **EGM:** Skills `egm*` y `eg-*` instaladas; **falta** el plugin completo (`resources/execution_instructions.md`, `resources/document_standards/*.md`, `agents/*.md`). La revisión corrió con 3 subagentes `research` aislados siguiendo las reglas inline de `egm-review` / `eg-new-feature`.
- **Ponytail:** **Instalado completo** (`C:\Users\ADMIN\.gemini\config\skills\ponytail*` y `C:\Users\ADMIN\BibliotecaSkills\ponytail`).
- **ECC (Everything Claude Code):** Solo skills guía (`ecc-guide`, `ecc-recipes`, `configure-ecc`, `ecc-tools-cost-audit`); **no** están instalados `commands/`, `agents/` ni `hooks/`. Se aplica la disciplina de receta (`ecc-recipes`): secuencia `Plan/PRD → Build/Check → Review → Gate` con condición explícita de parada (sin inventar slash commands locales inexistentes).

---

## Resumen Zoom-Out (falso compromiso central)

El plan actual intenta sostener al mismo tiempo cinco propiedades que chocan entre sí:
1. Cliente móvil ligero conectado directo a `code agent host`.
2. Costo operativo `\$0` sin servidor propio.
3. Redacción de secretos antes de salir de la PC, firma Keystore verificada y `preToolUse`.
4. Push en segundo plano resistente a OEMs y compatible con F-Droid.
5. Soporte multi-agente (`Hermes` + `Roo` + `Copilot`) en 8 semanas (~56–80 h en bloques de 10–15 min).

**Solución estructural (EGM + Ponytail):** Separar estrictamente **MVP personal local (`Fase 0 → Fase 1–2`)** con mínimo código y `\$0` real de las capacidades de **remoto, seguridad fuerte y distribución pública (`Fase 3–5`)**.

---

## Hallazgos Priorizados y Sugerencias de Resolución (`egm-resolve`)

### [Issue 1] [`critic-1-1`, `comp-1`] — Severity: **Blocker**
* **Affected Scope:** `PLAN_MAESTRO.md` (veredicto ejecutivo, §1, §3 Fases 2–3, §4)
* **Discrepancy Description:** `companion/` figura como `"opcional ligero"` aunque concentra la verificación de firma `AndroidKeyStore`, `preToolUse`, redacción de secretos **antes de salir de la PC**, árbol completo y `git worktree`. Sin `companion/` no existe nada que verifique firmas ni redactar antes de transmitir; con él, deja de ser auxiliar y se convierte en un **proxy inverso AHP completo**. Además, `preToolUse` vive en el runtime del agente (`.github/hooks/*.json`, fail-open ante timeout), no en el transporte AHP.
* **Rationale:** Riesgo de falsa seguridad en Fases 1–2 y subestimación enorme de arquitectura/esfuerzo en Fase 3.
* ***AI Suggestion:*** **ESCALATE** (decisión de arquitectura del dueño del producto)
* ***Justification:*** Hay dos modelos válidos fuera de los archivos: (A) `companion/` es **proxy obligatorio** para remoto (cerrando `code agent host` al exterior y presupuestando el proxy); (B) `companion/` es solo **helper local opcional** para hooks `.github/hooks/*.json` + `git worktree` (asumiendo que el tráfico remoto confía en el túnel/host sin redacción previa). En ambos casos, **eliminar de Fase 2** cualquier sugerencia de que la redacción visual evita fugas.
* ***Proposed Edit:***
  * Location: `PLAN_MAESTRO.md` §1, §3 Fases 2–3, §4
  * Change: Tras confirmación del usuario (Opción A o B), fijar el modelo de amenaza explícito de Fases 1–2 (solo loopback USB `adb reverse`), quitar la promesa de seguridad de la redacción visual en cliente, y definir el rol exacto de `companion/`.

---

### [Issue 2] [`critic-1-3`, `comp-3`] — Severity: **Blocker**
* **Affected Scope:** `PLAN_MAESTRO.md` (§0, §1 Push/Distribución/Relay, §2, §3 Fase 4, §4 `relay/`)
* **Discrepancy Description:** Choque directo entre `\$0` sin servidor, `FCM` (HTTP v1 exige Service Account privada en backend, no puede ir en el APK), `ntfy.sh` público (depende de FCM en Play y tiene rate limits `429`), `relay/` WSS accesible desde Internet (requiere dominio/IP/TLS/disponibilidad fuera de CGNAT), y **F-Droid** (rechaza FCM/GMS privativos y complica builds Capacitor/npm offline reproducibles).
* **Rationale:** En la práctica no hay push confiable con app cerrada sin backend emisor (o credenciales propias de cada usuario en su PC) ni distribución F-Droid con FCM.
* ***AI Suggestion:*** **ESCALATE** (decisión de producto: personal/BYO vs multi-usuario)
* ***Justification:*** El usuario debe decidir entre: (A) **modo dueño único / BYO** (tú o cada usuario pone su propia config FCM/`ntfy` en su PC, `\$0` real sin backend central), o (B) **modo público multi-usuario** (reconocer que requiere un backend emisor gratuito con cuota limitada, p. ej. Cloudflare Worker + FCM, y asumir que F-Droid requeriría un flavor separado sin GMS/FCM).
* ***Proposed Edit:***
  * Location: `PLAN_MAESTRO.md` §0, §1, §2, §3 Fases 4–5, §4
  * Change: Separar modo personal/BYO de modo público; sacar **F-Droid** del plan base hasta definir build flavor sin FCM; explicitar quién emite FCM/`ntfy` y cómo se hospeda `relay/` (y su E2EE) a `\$0`.

---

### [Issue 3] [`ready-1-1`, `critic-1-6a`, `comp-7`] — Severity: **Blocker**
* **Affected Scope:** `FASE_0_PRUEBAS.md` (`Bloque 0.0`, paso 4)
* **Discrepancy Description:** `echo console.log("hola"); > index.js` es inválido en Windows PowerShell 5.1: `;` separa comandos, `echo` imprime en pantalla y `> index.js` crea un archivo vacío (además, `>` en PS 5.1 usa UTF-16 LE con BOM).
* **Rationale:** Rompe literalmente el arranque de `test-ahp` en la primera prueba.
* ***AI Suggestion:*** **PROPOSE FIX**
* ***Justification:*** Error sintáctico comprobado en PowerShell 5.1.
* ***Proposed Edit:***
  * Location: `FASE_0_PRUEBAS.md`, `Bloque 0.0` paso 4
  * Change: Reemplazar ``echo console.log("hola"); > index.js`` por ``'console.log("hola");' | Set-Content -Path index.js -Encoding utf8``.

---

### [Issue 4] [`ready-1-2`, `critic-1-6b/c/d`, `comp-4`, `comp-6`, `comp-8`] — Severity: **Blocker**
* **Affected Scope:** `FASE_0_PRUEBAS.md` (`Bloques 0.0–0.4`)
* **Discrepancy Description:** Faltan pasos ejecutables y hay orden invertido:
  1. `Bloque 0.3` (conectar `Hostline / AgentHost Client` a `test-ahp`) va **antes** de `Bloque 0.4` (iniciar `code agent host` en `test-ahp`) y no aclara si es `AgentHost Client` en Play Store (ni su package ID verificable) vs `Hostline` (documentado sobre todo en iOS).
  2. `Bloque 0.0` no aclara si VS Code `1.150+` ya está en canal estable o solo en Insiders, ni dice que `8765` es un puerto arbitrario (sin servidor escuchando no valida conectividad real).
  3. `Bloque 0.1` no verifica si Copilot CLI está instalado/su versión ni si `/remote on` funciona en plan gratuito (`\$0`).
  4. `Bloque 0.2` no indica dónde pegar la clave JSON, ni que en Insiders es perfil separado, ni advierte que `Continue on → Mobile` requiere **GitHub Environments** (vía Dev Tunnels solo abre web).
  5. `Bloque 0.4` no indica **cómo** inspeccionar el host (p. ej. snippet Node 22 con `WebSocket`), ni pide registrar puerto, bind (`127.0.0.1` vs LAN), `connectionToken`/auth, política de `Origin`, TLS, `protocolVersions`, soporte de hooks `preToolUse`, adjuntos imagen/audio ni lectura automática de `.github/copilot-instructions.md`.
* **Rationale:** Sin estos datos Fase 0 produce falsos negativos/positivos y bloquea Fase 1.
* ***AI Suggestion:*** **PROPOSE FIX**
* ***Justification:*** Cada punto es concreto, verificable y indispensable para ejecutar Fase 0 en una sola pasada sin improvisar.
* ***Proposed Edit:***
  * Location: `FASE_0_PRUEBAS.md` (reordenar `0.3` ↔ `0.4` y completar prerrequisitos en `0.0`–`0.4`)
  * Change: (a) Invertir orden: primero inspeccionar/iniciar `code agent host` (`0.3`) y luego conectar la app de terceros (`0.4`); (b) detallar `settings.json` de usuario, requisito de GitHub Environments para `Continue on → Mobile`, check de Copilot CLI + plan gratuito; (c) quitar el nombre `Hostline` como app de Play Store sin verificar e indicar búsqueda/ID verificable en `0.4`; (d) añadir campos obligatorios de captura (`puerto`, `bind`, `auth/connectionToken`, `Origin`, `TLS`, `protocolVersions`, canales reales, fallback si no hay cambio de modelo, soporte de hooks y adjuntos) y mención a un cliente de prueba en Node 22.

---

### [Issue 5] [`critic-1-2`, `ready-1-3`] — Severity: **Blocker**
* **Affected Scope:** `PLAN_MAESTRO.md` (§1, §2 `Cleartext ws://`, §3 Fase 1)
* **Discrepancy Description:** Faltan restricciones críticas entre Capacitor 8 WebView y `code agent host`:
  1. Capacitor 8 sirve bajo `https://localhost` (`androidScheme: 'https'`); abrir `ws://localhost` es **mixed content** y `network_security_config.xml` solo **no** lo resuelve (hace falta `android.allowMixedContent`, `server.androidScheme: 'http'` o cliente WebSocket nativo).
  2. Los servidores AHP pueden validar el header `Origin` (CSWSH): `https://localhost` será rechazado salvo allowlist o cliente nativo.
  3. `window.WebSocket` **no** permite enviar `Authorization: Bearer ...`. No está definido cómo pasa el `connectionToken` (query string filtra en logs, subprotocolo, o comando AHP `authenticate` tras `ahp-root://`).
  4. No están pineados la versión npm de `@microsoft/agent-host-protocol`, `protocolVersions`, ni las URIs/comandos exactos para listar sesiones, streaming, enviar prompt y cancelar.
* **Rationale:** En Fase 1 la app puede compilar y aun así no lograr conectar al host AHP.
* ***AI Suggestion:*** **PROPOSE FIX**
* ***Justification:*** Hallazgo técnico verificado. No debe escribirse código de Fase 1 hasta cerrar la tabla de contrato AHP al final de Fase 0 (`Bloque 0.3` nuevo).
* ***Proposed Edit:***
  * Location: `PLAN_MAESTRO.md` §2 y §3 Fase 1
  * Change: Añadir sección *"Contrato mínimo AHP (se completa al cerrar Fase 0)"* con 5 campos obligatorios (`versión npm`, `protocolVersions`, `Origin/CORS`, `mecanismo connectionToken` fuera de logs, `estrategia Mixed Content / WS nativo`, y `URIs/comandos`) + bind obligatorio a `127.0.0.1` en PC durante Fase 1.

---

### [Issue 6] [`ready-1-4`, `critic-1-8`, `critic-1-15`] — Severity: **Blocker**
* **Affected Scope:** `PLAN_MAESTRO.md` (§0, §1, §2, §4 `android/`)
* **Discrepancy Description:**
  1. `android/` está marcado como `"Generado por Capacitor"`, pero Capacitor 8 genera **`minSdkVersion = 24`** (no `29`) y no trae `src/debug/res/xml/network_security_config.xml`. Si no se versiona `android/` o no hay script reproducible, esos parches se pierden en CI.
  2. `target: ['es2020', 'chrome87']` no cubre Android 10 con System WebView sin actualizar (**Chromium ~74–77** de fábrica en Android 10, mientras Capacitor 8 admite desde Chrome 60).
  3. El **Infinix Smart 8** corre **Android 13 (Go Edition)** con 3–4 GB de RAM: no prueba API 29–30, 31–32 ni 34–36, y el plan no define cómo probar Android 10–12 y 14–16 antes de Fase 5 sin instalar Android Studio.
* **Rationale:** Desalineación real con la promesa *"que funcione con Android 10 o 12 en adelante"*.
* ***AI Suggestion:*** **PROPOSE FIX**
* ***Justification:*** Todos los puntos son verificables y evitan regresiones silenciosas de `minSdk` y pantallas blancas en Android 10.
* ***Proposed Edit:***
  * Location: `PLAN_MAESTRO.md` §0, §2, §3 Fases 1–2/5, §4
  * Change: Versionar `android/` (o usar script único de parche post-`cap add`) + aserción CI de `minSdkVersion == 29` y `targetSdkVersion == 36`; documentar `capacitor.config.ts` y `network_security_config.xml` solo en `debug`; cambiar Vite `target` a compatible con Chromium 77 o declarar `minWebViewVersion` con pantalla de aviso accionable si el WebView es antiguo; anotar Infinix Smart 8 como `Android 13 Go Edition` y definir matriz gratuita de prueba (emulador SDK API 29/34/36 o Firebase Test Lab Spark) desde Fase 2.

---

### [Issue 7] [`critic-1-4`] — Severity: **Blocker**
* **Affected Scope:** `PLAN_MAESTRO.md` (§2 Android 10–16+, §3 Fases 2–3)
* **Discrepancy Description:**
  1. En **Android 10 (API 29)** **no se permite combinar `DEVICE_CREDENTIAL` con `CryptoObject`** (`CryptoObject` exige `BIOMETRIC_STRONG`; `setAllowedAuthenticators` llegó en API 30). No se define fallback si el equipo no tiene biometría Clase 3 ni manejo de `KeyPermanentlyInvalidatedException`.
  2. `targetSdk 36` activa requisitos ausentes en §2: **edge-to-edge obligatorio** desde `targetSdk 35` (`WindowInsets`/safe areas), límite **6 h / 24 h** en `foregroundServiceType="dataSync"` desde Android 15 (`onTimeout()` + `stopSelf()`, o crash `ForegroundServiceDidNotStopInTimeException`), y **alineación a 16 KB** para cualquier librería `.so` nativa.
* **Rationale:** Crashes y controles tapados por barras del sistema en Android 10 y 15–16.
* ***AI Suggestion:*** **PROPOSE FIX**
* ***Justification:*** Hallazgo técnico correcto de la plataforma Android.
* ***Proposed Edit:***
  * Location: `PLAN_MAESTRO.md` §2 y §3 Fases 2–3
  * Change: Especificar `androidx.biometric:biometric` con ruta explícita API 29 (`BIOMETRIC_STRONG` + `setNegativeButtonText`, política sin biometría fuerte, re-vinculación ante `KeyPermanentlyInvalidatedException`); añadir `WindowInsets` edge-to-edge, alineación 16 KB para `.so` y posponer *Foreground Service* a Fase 4 (o especificar tipo exacto + `onTimeout()`).

---

### [Issue 8] [`ready-1-5`, `critic-1-14`] — Severity: **Blocker**
* **Affected Scope:** `PLAN_MAESTRO.md` (§0, §1, §4 `.github/workflows/`)
* **Discrepancy Description:** Faltan versiones pineadas (`preact`, `vite`, `typescript`, `@capacitor/*` 8.x, `@microsoft/agent-host-protocol`), `appId`/`appName`, auditoría de **JDK 21** (exigido por Capacitor 8 / Gradle 8.14.3 / AGP 8.13.0) y espacio en disco, y especificación ejecutable de GitHub Actions (`runs-on`, Node 22, JDK 21, SDK API 36, `npm ci`, `tsc --noEmit`, `vite build`, `cap sync android`, `./gradlew assembleDebug`, `retention-days` y firma persistente por Secrets para actualizaciones). Además, el plazo `31 de agosto de 2026` ya está vencido al `22/12/2026` (es requisito vigente, no futuro).
* **Rationale:** Sin esto Fase 1 no es reproducible en una sola pasada y en repos privados los artefactos llenan la cuota gratis.
* ***AI Suggestion:*** **PROPOSE FIX**
* ***Justification:*** Falta real de especificación de build/CI.
* ***Proposed Edit:***
  * Location: `PLAN_MAESTRO.md` §0 y §3 Fase 1 / §4
  * Change: Añadir fila `JDK 21 / Android SDK / disco` en §0; redactar `"vigente desde el 31 de agosto de 2026"`; añadir tabla de pines de paquetes + pasos exactos de un único `ci.yml` con `retention-days: 7` y nota de Secrets para release keystore en Fase 2.

---

### [Issue 9] [`ready-1-6`] — Severity: **Blocker**
* **Affected Scope:** `PLAN_MAESTRO.md` §4 (`vsc-mobile-ahp/`) vs workspace actual `c:\Users\ADMIN\Desktop\vsc-m`
* **Discrepancy Description:** `c:\Users\ADMIN\Desktop\vsc-m` no tiene `.git` (`False`) y tiene nombre distinto a `vsc-mobile-ahp/`. No se define dónde se inicializa Git ni qué se ignora (PDFs, `node_modules/`, `dist/`, APKs, keystores).
* **Rationale:** Impide arrancar Fase 1 y GitHub Actions.
* ***AI Suggestion:*** **ESCALATE** (preferencia de ubicación del repo del usuario)
* ***Justification:*** Decisión del usuario si inicializa `.git` aquí mismo (`vsc-m`) o crea una carpeta/repo aparte `vsc-mobile-ahp/`.
* ***Proposed Edit:***
  * Location: `PLAN_MAESTRO.md` §4
  * Change: Tras decisión del usuario, documentar una sola ruta raíz, `git init` y `.gitignore` explícito.

---

### [Issue 10] [`comp-2`, `critic-1-7`, `ready-1-15`] — Severity: **Major**
* **Affected Scope:** `PLAN_MAESTRO.md` §3 Fase 0 y `FASE_0_PRUEBAS.md` (`Compuerta Go / No-Go`)
* **Discrepancy Description:** La compuerta mezcla `≥2 fricciones` con `"90 % de tu caso"`, omite `Continue on → Web/Mobile` (Agent Host), no distingue apps oficiales de terceros, no exige que las 2 fricciones sean bloqueantes/recurrentes (ni resolubles en Fase 1–2 en vez de background OEM de Fase 4), y carece de 3 verificaciones binarias eliminatorias del host AHP (`Bloque 0.4` antiguo).
* **Rationale:** Permite declarar `GO` por preferencias cosméticas y chocar con límites del host en Fase 2.
* ***AI Suggestion:*** **PROPOSE FIX**
* ***Justification:*** Critica válida y alineada con Ponytail (`ultra`: no construir si no se justifica).
* ***Proposed Edit:***
  * Location: `PLAN_MAESTRO.md` §3 Fase 0 y `FASE_0_PRUEBAS.md` (`Compuerta Go / No-Go`)
  * Change: Unificar un único criterio objetivo: **GO solo si** (1) hay ≥2 fricciones recurrentes/bloqueantes **no** resolubles con configuración ni con GitHub Mobile / `Continue on → Web` / app AHP existente, **y** resolubles en Fase 1–2; y (2) `code agent host` supera las 3 pruebas binarias (handshake/auth compatible, envío+streaming+cancelación, canales reales confirmados).

---

### [Issue 11] [`ready-1-11`, `ready-1-12`, `ready-1-13`, `ready-1-16`, `ready-1-17`] — Severity: **Major (Ponytail Lean)**
* **Affected Scope:** `PLAN_MAESTRO.md` §1, §3 Fases 1–5, §4
* **Discrepancy Description:** Sobre-ingeniería / abstracciones especulativas antes de pasar Fase 0:
  - Wrapper `HostTransport` y carpeta `src/transport/` duplican `AhpTransport` + `WebSocketTransport` ya provistos por `@microsoft/agent-host-protocol`.
  - Monorepo `mobile/` + 7 subcarpetas stub (`companion/`, `relay/`, `security/`, `platform/`, `redaction/`, `tabs/`, `ahp/`) para fases futuras opcionales.
  - Dos workflows CI duplicados (`ci-mobile.yml` + `android-apk.yml`) gastando minutos gratis de GitHub Actions y preparando `AAB` antes de Fase 5.
  - *Foreground Service* adelantado a Fase 2 sin necesidad remota.
  - Múltiples opciones listadas en paralelo para Fase 4–5 (3 transportes, 2 push, 4 canales).
  - Carpeta `src/redaction/` en cliente genera falsa sensación de seguridad.
  - Duplicación de auditoría PC y compuerta Go/No-Go entre `PLAN_MAESTRO.md` y `FASE_0_PRUEBAS.md`.
* **Rationale:** Ponytail: *"the best code is the code never written"*. Reduce a menos de la mitad la superficie de Fase 1 sin sacrificar seguridad ni compatibilidad Android 10–16+.
* ***AI Suggestion:*** **PROPOSE FIX**
* ***Justification:*** Cada poda preserva intactos los requisitos del usuario (`\$0`, Android 10–16+, seguridad en fronteras de confianza).
* ***Proposed Edit:***
  * Location: `PLAN_MAESTRO.md` §1, §3, §4
  * Change: Eliminar `HostTransport` (usar `WebSocketTransport` directo contra `AhpTransport`), arrancar plano (`src/main.tsx`, `src/app.tsx`, `src/queue.ts`, `src/client.ts`), fusionar CI en un solo `ci.yml` (`assembleDebug`, `AAB` solo en Fase 5), mover *Foreground Service* fuera de Fase 2, quitar `src/redaction/` de Fase 1, y dejar `FASE_0_PRUEBAS.md` como fuente única de pruebas/compuerta (enlazada desde `PLAN_MAESTRO.md`).

---

### [Issue 12] [`critic-1-5`, `comp-5`] — Severity: **Major**
* **Affected Scope:** `PLAN_MAESTRO.md` §0 y §1 (`\$0`, Copilot Free, Actions, Dev Tunnels)
* **Discrepancy Description:** La auditoría afirma `"Cero dependencias de pago (\$0) para desarrollar, probar u operar"` sin separar costos de la **app** vs cuotas de terceros (Copilot Free tiene tope mensual y restringe selección de modelo a modo automático, chocando con el selector dinámico de Fase 2; Dev Tunnels 5 GB/mes devuelve `429` sin tier pago; GitHub Actions privado limita almacenamiento de artefactos).
* **Rationale:** Expectativa engañosa al usuario en uso diario.
* ***AI Suggestion:*** **PROPOSE FIX**
* ***Justification:*** Aclarar cuotas reales y requisitos de proveedor (Copilot Free vs BYOK/plan pago) evita sorpresas.
* ***Proposed Edit:***
  * Location: `PLAN_MAESTRO.md` §0 y §1
  * Change: Distinguir `\$0 en la app e infraestructura propia` vs `cuotas del proveedor de IA / túnel BYO`; añadir check de Copilot CLI + plan en Fase 0, manejo de `429` en Dev Tunnels y `retention-days` en Actions.

---

### [Issue 13] [`critic-1-9`, `ready-1-7`, `ready-1-8`] — Severity: **Major**
* **Affected Scope:** `PLAN_MAESTRO.md` §3 Fases 1–3 (`PENDIENTE`, `Always allow`, `git worktree`, anti-bucle, pruebas)
* **Discrepancy Description:** Faltan contratos clave de fiabilidad y pruebas:
  - Cola `PENDIENTE` sin persistencia (`localStorage`), esquema (`id`, `sessionUri`, `text`, `createdAt`), idempotencia (`clientRequestId` / estado `ESTADO_DESCONOCIDO` si cae red antes del ACK), bloqueo contra doble clic ni manejo de sesión eliminada.
  - `Always allow` sin TTL, nonce, alcance (herramienta/repo/sesión) ni revocación.
  - `git worktree` en Windows sin cubrir `EBUSY` (VS Code/TS server/antivirus), `core.longpaths`, `node_modules`/`.env`, limpieza y locks entre agentes.
  - Anti-bucle solo en cliente no frena el bucle con móvil dormido/cerrado/sin red.
  - Fase 1 sin checklist binaria ni tests unitarios (ej. Vitest usando `InMemoryTransport` de `@microsoft/agent-host-protocol/client`).
* **Rationale:** Riesgo de acciones duplicadas, corrupción de repo en Windows y Fase 1 sin criterio observable de término.
* ***AI Suggestion:*** **PROPOSE FIX**
* ***Justification:*** Ponytail: *"lazy code without its check is unfinished"*. Añadir pruebas mínimas con `InMemoryTransport` y reglas explícitas de datos evita bugs costosos.
* ***Proposed Edit:***
  * Location: `PLAN_MAESTRO.md` §3 Fases 1–3
  * Change: Añadir esquema `localStorage` + `clientRequestId` + `ESTADO_DESCONOCIDO`, checklist binaria de 7 criterios de salida de Fase 1 + test mínimo Vitest con `InMemoryTransport`, TTL/alcance/revocación en `Always allow`, notas de `git worktree` en Windows, y marcar anti-bucle cliente solo como *alerta visual mientras hay conexión*.

---

### [Issue 14] [`critic-1-10`, `comp-11`] — Severity: **Major**
* **Affected Scope:** `PLAN_MAESTRO.md` §1 (SDK Kotlin), §3 (cronograma 8 semanas, Fase 4 Hermes/Roo)
* **Discrepancy Description:** (a) 8 semanas (~56–80 h en micro-bloques de 10–15 min) es irreal para todo lo listado en Fases 1–4, sobre todo depurando Kotlin/Gradle a ciegas vía CI; (b) `hermes.agente-vsc`, `rooveterinaryinc.roo-cline` y `freellmapi-vscode` no han sido auditados para saber si exponen API adaptable a AHP; (c) el descarte del SDK Kotlin no cita versión/commit/fecha exacta del repo `microsoft/agent-host-protocol`.
* **Rationale:** Evita promesas falsas de calendario y apuestas técnicas sin evidencia.
* ***AI Suggestion:*** **PROPOSE FIX**
* ***Justification:*** Reemplazar el cronograma rígido por estimaciones realistas basadas en hitos y sacar Hermes/Roo del compromiso principal hasta auditar sus APIs.
* ***Proposed Edit:***
  * Location: `PLAN_MAESTRO.md` §1, §3 y §0
  * Change: Mover fechas de Fases 3–5 a estimaciones por hito sin compromiso de semana fija; anotar que `hermes.agente-vsc`/`roo-cline` requieren auditoría de API aparte (fuera del alcance base); indicar que compilar el micro-plugin Kotlin de Fase 3 requerirá JDK 21 + Android SDK CLI local (no a ciegas por CI); y citar `microsoft/agent-host-protocol` (`clients/kotlin/AGENTS.md`) con fecha `22/12/2026`.

---

### [Issue 15] [`critic-1-11`] — Severity: **Major**
* **Affected Scope:** `PLAN_MAESTRO.md` §0, §1 (Tailscale/ZeroTier), §3 Fase 5 (Play Store)
* **Discrepancy Description:** (a) Los planes gratuitos **Personal** de Tailscale y ZeroTier restringen uso comercial; (b) Play Store (cuentas personales post nov-2023) exige **interacción real**, Data Safety, política de privacidad pública, justificación/video de `foregroundServiceType` y **modo demo** para revisores que no tienen un PC con VS Code AHP.
* **Rationale:** Posible rechazo en Play Console y choque legal si la app llega a monetizarse.
* ***AI Suggestion:*** **PROPOSE FIX**
* ***Justification:*** Requisito real de cumplimiento.
* ***Proposed Edit:***
  * Location: `PLAN_MAESTRO.md` §1 y §3 Fase 5
  * Change: Marcar Tailscale/ZeroTier Personal como *"solo uso personal no comercial"* y añadir `modo demo offline` + checklist de Data Safety / video FGS a Fase 5.

---

### [Issue 16] [`critic-1-12`, `ready-1-10`, `comp-9`] — Severity: **Major**
* **Affected Scope:** `templates/copilot-instructions.md` (todo el archivo), `PLAN_MAESTRO.md` §1, `FASE_0_PRUEBAS.md` `Bloque 0.5`
* **Discrepancy Description:** La regla anti-secretos solo dice `"en la terminal"` (omite respuestas de chat, resúmenes y diffs) y `"contenido completo"` (omite fragmentos de `.env`). Además, un archivo `.github/copilot-instructions.md` es **guía suave no vinculante** (vulnerable a omisión/prompt injection y no frena stdout de subprocesos) y **solo aplica a GitHub Copilot**, no a Roo/Hermes. `FASE_0_PRUEBAS.md` tampoco prueba las reglas de seguridad ni precisa con qué agente, prompt ni repeticiones evaluar `"Consistente"`.
* **Rationale:** Evita confiar la seguridad real a un prompt y hace reproducible `Bloque 0.5`.
* ***AI Suggestion:*** **PROPOSE FIX**
* ***Justification:*** Cambio pequeño, de alto valor y cero código.
* ***Proposed Edit:***
  * Location: `templates/copilot-instructions.md` y `FASE_0_PRUEBAS.md` `Bloque 0.5`
  * Change: Ampliar a *"en la terminal, diffs ni respuestas/resúmenes, ni fragmentos de `.env`"*; añadir advertencia superior de que es **solo preferencia no vinculante para Copilot (no control de seguridad)**; precisar prompt fijo, 2 ejecuciones, 1 prueba de acción destructiva y nota sobre alcance exclusivo para Copilot.

---

### [Issue 17] [`comp-10`, `comp-12`] — Severity: **Major**
* **Affected Scope:** `PLAN_MAESTRO.md` (términos y comportamientos sin definir)
* **Discrepancy Description:** No se desarrollan ni precisan: sigla `AHP` (Agent Host Protocol), `BYO` (*Bring Your Own* — el usuario trae su cuenta/túnel/PC), significado exacto de `aviso de 5 GB/mes`, modo de `voz` (STT nativo vs subida de audio), controles exactos de la barra superior fija, y qué ocurre con `.github/copilot-instructions.md` en Fase 3+.
* **Rationale:** Un lector nuevo o implementador no debe adivinar definiciones.
* ***AI Suggestion:*** **PROPOSE FIX**
* ***Justification:*** No se contesta un hallazgo de comprensión (`egm-resolve`).
* ***Proposed Edit:***
  * Location: `PLAN_MAESTRO.md` §1 y §3
  * Change: Expandir `AHP` y `BYO` en la primera mención y precisar en una línea cada comportamiento citado.

---

### [Issue 18] [`ready-1-9`, `ready-1-14`, `comp-13`, `comp-14`, `critic-1-13`] — Severity: **Nit**
* **Affected Scope:** `PLAN_MAESTRO.md` (§0, §2, §3 Fase 2, Fase 5), `FASE_0_PRUEBAS.md` (`Bloque 0.0`, `0.4`, `0.5`), `templates/copilot-instructions.md`
* **Discrepancy Description:** Lista agrupada de Nits verificables:
  - `PLAN_MAESTRO.md` §0 omite `google.geminicodeassist@2.113.0` y acorta `rolando-s-solutions.freellmapi-vscode@0.2.0`.
  - `PLAN_MAESTRO.md` §3 Fase 2 no precisa si `TerminalTab` es solo lectura o interactiva (ANSI/teclas) ni límites de truncado/paginación en diffs/logs para 3–4 GB RAM.
  - `PLAN_MAESTRO.md` §0/veredicto: aclarar `\$0` en app + `\$25 USD` único opcional de Play Store desde el primer párrafo.
  - `PLAN_MAESTRO.md` §2: `FLAG_IMMUTABLE` aplica desde API 31+ (no solo 34+); precisar en qué fase entra `"¿No llegan alertas?"`; en Fase 5 probar también Android 11/13/15 o justificar muestra `10/12/13 Go/15-16`.
  - `FASE_0_PRUEBAS.md`: unificar `code agent host --help` en `0.0` y `0.4`; quitar suposición previa de `--idle-timeout`; añadir nota de `PATH` si se descarga `platform-tools`, autorización RSA (`unauthorized`) y `git config user.name/email` antes de `git commit`; indicar `"Pruebas / verificación"` igual que en la plantilla y `">150 líneas de diff"`.
  - `PLAN_MAESTRO.md`: añadir tabla breve de 3 filas resumiendo qué se conservó/descartó de los 3 PDFs para que el título `"Análisis Comparativo"` se sostenga por sí mismo.
* **Rationale:** Pulido barato que elimina ambigüedad menor y desalineaciones entre archivos.
* ***AI Suggestion:*** **PROPOSE FIX** (todos baratos y útiles)
* ***Justification:*** Corrigen inconsistencias reales entre los 3 archivos sin añadir complejidad.
* ***Proposed Edit:***
  * Location: `PLAN_MAESTRO.md`, `FASE_0_PRUEBAS.md`, `templates/copilot-instructions.md`
  * Change: Aplicar los ajustes puntuales enumerados arriba en una sola pasada tras aprobación del usuario.

---

## Receta de flujo ECC + Ponytail para la ejecución siguiente

*(No inventamos comandos ECC locales porque `commands/` no está instalado; seguimos la estructura de receta `ecc-recipes` adaptada a tus herramientas reales)*:
- **Familia equivalente:** `PRD/Plan → Build/Check → Review → Gate`
- **Secuencia recomendada:**
  1. Cerrar este `egm-resolve` (`PLAN_MAESTRO.md` v3, `FASE_0_PRUEBAS.md` v2, `templates/copilot-instructions.md` v2).
  2. Ejecutar **Fase 0** (sin código) y rellenar la compuerta **Go / No-Go**.
  3. **STOP** si es `NO-GO`; si es `GO`, pasar a **Fase 1** (`eg-new-feature` + reglas `ponytail` *full*: proyecto plano + `WebSocketTransport` directo + 1 test Vitest con `InMemoryTransport` + 1 `ci.yml` + `eg-precommit-review` al final).
- **Condición explícita de parada:** Máximo **2 rondas limpias consecutivas** en EGM o tope de **5 rondas**; en Fase 1, parada al cumplir las 7 pruebas binarias en el Infinix Smart 8.

---

## Resumen de conteo

- **Total issues consolidados:** 18 (9 Blocker, 8 Major, 1 grupo Nit)
- **Accepted & applied (`PROPOSE FIX`):** 15 (aplicados en `PLAN_MAESTRO.md` v3, `FASE_0_PRUEBAS.md` v2 y `templates/copilot-instructions.md` v2 en la raíz `c:\Users\ADMIN\Desktop\vsc-m\`)
- **ESCALATE (permanecen abiertos en `PLAN_MAESTRO.md` §2):** 3 (`Issue 1` rol de `companion/`, `Issue 2` push/relay personal vs público, `Issue 9` ubicación de `.git` en `vsc-m` vs `vsc-mobile-ahp`)
- **CONTEST:** 0
- **DECLINE:** 0
- **Unaddressed issues:** solo los 3 `ESCALATE` y el llenado de la tabla §4 al cerrar `Bloque 0.3` de Fase 0.
