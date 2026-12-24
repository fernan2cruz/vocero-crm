# API v1, MCP y OAuth con varios negocios

Automatizado en `scripts/e2e-api-varios-negocios.mjs` (`pnpm test:e2e:api-varios`). Necesita `pnpm build` y una base
local vacía cuyo nombre termine en `_varios`. No usa servicios externos.

1. Dos negocios crean su llave. Cada una lista solo sus contactos y recibe 404 al abrir o editar uno del otro.
2. Una app se registra sin sesión: recibe un `client_id` firmado y no se guarda nada. Alterar la firma o la dirección de
   regreso impide autorizar.
3. La misma app se conecta a los dos negocios. Cada token ve solo el suyo, renovar en uno no afecta al otro y un negocio
   no puede desconectar la app del otro.
4. El portal suspende un negocio: su llave, su token y su renovación dejan de servir; el otro sigue. Reactivarlo lo
   devuelve. Desactivar una cuenta apaga sus llaves y sus apps.
5. Con la plataforma encendida, la app de Meta, los roles y la IA del negocio responden `gestionado_por_plataforma`.
6. `API_V1` y `AUTOMATIZACIONES` se encienden y apagan desde el portal sin reiniciar.
