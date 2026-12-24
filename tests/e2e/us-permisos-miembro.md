# Permisos del miembro

Automatizado en `scripts/e2e-permisos-miembro.mjs` (`pnpm test:e2e:permisos`), contra una base local y descartable cuyo
nombre termine en `_permisos`, sin `PLATAFORMA`.

1. Un `member` recibe 403 en cada escritura de configuración y la base no cambia.
2. Las rutas de equipo de Better Auth que escriben responden 404 para el miembro y el administrador.
3. El miembro sigue leyendo conversaciones, contactos, conocimiento y etapas, y da de alta contactos.
4. El propietario y un `admin` sí configuran.
5. En Agente, Contactos, Pipeline y Laboratorio, el miembro no ve los botones que darían 403; el administrador sí.
