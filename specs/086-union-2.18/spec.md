# 086 — Unión con el proyecto original 2.18.0

**Carril**: ligero. **Rama**: `feat/068-unificar-2.18`. **Base**: 2.5.1 (`2f983c9`), con el módulo de clientes, la
plataforma de varios negocios y la marca Wassapi ya incluidos.

## Qué

Traer todo lo del proyecto original entre la 2.5.2 y la 2.18.0 sin perder nada propio, y hacer que lo nuevo funcione con
varios negocios en la misma instancia. El original supone uno solo.

## Reglas

- **R1** — Las migraciones propias `0026` a `0034` conservan número y fecha. Las del original se numeran `0035` a `0047`
  con su fecha original, para que una base ya desplegada las aplique todas.
- **R2** — Ninguna petición elige «el primer negocio». Sale de la sesión, de la llave o del token; si no se puede saber,
  no hay respuesta.
- **R3** — Un negocio suspendido o una cuenta desactivada no usan la API, no renuevan tokens y no reciben envíos
  automáticos.
- **R4** — Lo que administra la plataforma (IA, cuentas, app de Meta) no se cambia desde el negocio, tampoco por la API v1
  ni el MCP.
- **R5** — Todo consumo de IA que paga la plataforma se mide, incluidas las automatizaciones.
- **R6** — Con `PLATAFORMA` apagada, el comportamiento es el del original.

## Decisiones

- **Registro OAuth sin sesión**: el `client_id` va firmado y no se guarda hasta que alguien de un negocio lo autoriza.
- **Módulos nuevos en el portal** (`AUTOMATIZACIONES`, `API_V1`, `META_APP_ID`, `META_EMBEDDED_CONFIG_ID`), con el entorno
  de respaldo.
- **Rutas de organización de Better Auth**: se cierran las que escriben. Las lecturas del propio negocio siguen abiertas,
  como en el fork; el original las cierra todas.
- **Idiomas**: las pantallas del original están en español y portugués. El portal de plataforma y los diálogos propios de
  clientes (campañas, duplicados, etiquetas, historial y ventas) siguen solo en español.

## Verificación

`pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, los guiones de `scripts/e2e-*.mjs` y la imagen Docker. El
aislamiento entre negocios lo prueba `scripts/e2e-api-varios-negocios.mjs`.
