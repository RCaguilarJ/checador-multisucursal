# Checador multisucursal

## Primera puesta en marcha

La base de datos `checador_multisucursal` debe tener creadas las tablas del proyecto. Antes de desplegar esta versión, ejecuta una vez `database/migrations/20261216_employee_weekly_schedules.sql` con `checador_multisucursal` seleccionada en phpMyAdmin; agrega los horarios semanales y las columnas de horario previsto en los fichajes. La tabla `users` está vacía, así que primero hay que crear una cuenta de administración.

1. Copia `backend/.env.example` a `backend/.env`.
2. En `backend/.env`, configura la conexión a MySQL, una clave `JWT_SECRET` aleatoria y los datos de la cuenta inicial (`ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME`). La contraseña inicial debe tener al menos 12 caracteres.
3. Desde la raíz del proyecto, ejecuta `npm run bootstrap-admin`. El comando crea la primera cuenta ADMIN solo si todavía no existe una cuenta de administración activa. No modifica bases de datos que ya tengan administrador.
4. Arranca el servidor con `npm run dev:backend` y la interfaz con `npm run dev`.
5. Inicia sesión con el correo y contraseña configurados. En **Cuentas de acceso** podrás crear, editar y eliminar accesos para administración y empleados; al crear o editar empleados, configura sus días y horas laborables.

Las contraseñas se guardan con hash bcrypt. El campo de contraseña al editar una cuenta es opcional; si se deja vacío, se conserva la contraseña actual. Las cuentas con asistencia asociada se desactivan si MySQL impide borrarlas físicamente. No se puede eliminar ni degradar el último administrador activo.

`npm run seed` carga datos de demostración y credenciales conocidas; no es necesario para crear al administrador inicial. Para una base de datos real, utiliza `npm run bootstrap-admin` y define tus propias credenciales.

## Despliegue en producción (Hostinger)

El proyecto se despliega como una sola aplicación Node.js. Express sirve el frontend React compilado desde `frontend/dist` y mantiene las rutas `/api/...`.

### Hostinger

- Root directory: raíz del repositorio.
- Runtime: Node.js 22.
- Build: `npm run build`.
- Inicio: `npm run start:backend` (ejecuta `node backend/dist/server.js`).
- El build genera `frontend/dist` y `backend/dist`.
- El servidor escucha en `0.0.0.0` y usa el `PORT` que Hostinger asigne.
- `VITE_API_URL` y `FRONTEND_URL` deben ser el origen público del mismo sitio.
- Variables de backend: `NODE_ENV=production`, `PORT` (valor asignado por Hostinger), `FRONTEND_URL`, `JWT_SECRET`, `INTEGRITY_HMAC_SECRET`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`.
- `JWT_SECRET` e `INTEGRITY_HMAC_SECRET` deben ser secretos aleatorios distintos de al menos 32 caracteres. No los guardes en Git.

### Frontend

- Vite compila la interfaz a `frontend/dist`; Express la sirve en `/` y aplica fallback SPA a rutas no API.
- Define `VITE_API_URL` antes del build, sin `/api` ni barra final. Su valor queda incorporado al bundle.
- Las rutas `/api/...` se mantienen en Express y las rutas API inexistentes devuelven 404 JSON, no el `index.html`.

Configura los valores reales de base de datos y secretos en hPanel. Consulta [HOSTINGER_DEPLOYMENT.md](HOSTINGER_DEPLOYMENT.md) para la configuración detallada.
