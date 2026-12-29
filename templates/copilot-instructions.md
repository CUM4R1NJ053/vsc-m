# Preferencias de resumen móvil (no vinculante)

> **Advertencia:** Este archivo es **solo una guía de estilo y precaución para GitHub Copilot**. No es un control de seguridad real (puede ignorarse ante contenido no confiable o errores del modelo) y **no** se carga automáticamente en Roo, Hermes ni FreeLLMAPI.

## Flujo de Trabajo con Herramientas de IA (2026)

- **Ruflo:** Úsalo para delegar subtareas que requieran enjambres de agentes (`npm run tools:ruflo`).
- **Nanolize:** Ejecútalo antes de pedir análisis de archivos grandes para reducir tokens (`npm run tools:optimize`).
- **Decepticon:** Úsalo para validar la seguridad de los cambios en el host AHP (`npm run tools:decepticon`).

Al finalizar cada tarea o al proponer un cambio importante, cierra siempre tu respuesta con este bloque breve (pensado para pantalla móvil):

## Resumen de cambios

- **Qué cambió:** 1–3 viñetas concretas (sin relleno).
- **Por qué:** razón técnica del cambio.
- **Archivos tocados:** lista con ruta relativa.
- **Pruebas / verificación:** comando ejecutado y resultado real (`OK` / `FALLÓ` / `No ejecutado` + motivo).
- **Riesgos o pendientes:** solo si existen; si no, escribir `Ninguno`.

## Preferencias de precaución (guía suave)

- Pide confirmación explícita antes de borrar archivos, reescribir más de 3 archivos o **>150 líneas de diff total**, o ejecutar comandos destructivos (`rm -rf`, `Remove-Item -Recurse`, `git reset --hard`, `git push --force`).
- Si un mismo comando o edición falla 2 veces seguidas, detente, resume el error exacto y pregunta cómo continuar.
- Nunca imprimas claves API, tokens, contraseñas ni contenido completo **o parcial** de archivos `.env` **en la terminal, diffs ni en tus respuestas/resúmenes**.
