# Checador multisucursal

## Primera puesta en marcha

La base de datos `checador_multisucursal` debe tener creadas las tablas del proyecto. La tabla `users` está vacía, así que primero hay que crear una cuenta de administración.

1. Copia `backend/.env.example` a `backend/.env`.
2. En `backend/.env`, configura la conexión a MySQL, una clave `JWT_SECRET` aleatoria y los datos de la cuenta inicial (`ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME`). La contraseña inicial debe tener al menos 12 caracteres.
3. Desde la raíz del proyecto, ejecuta `npm run bootstrap-admin`. El comando crea la primera cuenta ADMIN solo si todavía no existe una cuenta de administración activa. No modifica bases de datos que ya tengan administrador.
4. Arranca el servidor con `npm run dev:backend` y la interfaz con `npm run dev`.
5. Inicia sesión con el correo y contraseña configurados. En **Cuentas de acceso** podrás crear, editar y eliminar accesos para administración y empleados.

Las contraseñas se guardan con hash bcrypt. El campo de contraseña al editar una cuenta es opcional; si se deja vacío, se conserva la contraseña actual. Las cuentas con asistencia asociada se desactivan si MySQL impide borrarlas físicamente. No se puede eliminar ni degradar el último administrador activo.

`npm run seed` carga datos de demostración y credenciales conocidas; no es necesario para crear al administrador inicial. Para una base de datos real, utiliza `npm run bootstrap-admin` y define tus propias credenciales.

## Despliegue en producción (Hostinger)

El proyecto contiene dos aplicaciones. La carpeta `frontend` se publica como sitio estático desde `frontend/dist`. El backend es una aplicación Node.js independiente en `backend`; debe desplegarse como una aplicación Node.js de Hostinger y no está disponible en `localhost` para los visitantes del sitio.

### Backend

- Carpeta de aplicación: `backend`
- Instalar dependencias: `npm ci`
- Build: `npm run build`
- Inicio: `npm start` (ejecuta `node dist/server.js`)
- El servidor escucha en `0.0.0.0` y usa el `PORT` que Hostinger asigne.
- Variables obligatorias: `NODE_ENV=production`, `PORT` (valor asignado por Hostinger), `FRONTEND_URL=https://decisive-mediumpurple-lyrebird-95.hostingersite.com`, `JWT_SECRET`, `INTEGRITY_HMAC_SECRET`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`.
- `JWT_SECRET` e `INTEGRITY_HMAC_SECRET` deben ser secretos aleatorios distintos de al menos 32 caracteres. No los guardes en Git.
- `CORS_ORIGINS` es opcional y acepta orígenes separados por comas. `http://localhost:3000` solo se autoriza fuera de `production`.

Usa `backend/src/env.example` como referencia; no subas ni reemplaces el `backend/.env` local. En Hostinger introduce los valores reales en la configuración de variables de entorno. La base de datos debe aceptar conexiones desde el backend; `127.0.0.1` solo funcionará si MySQL está en el mismo servidor/entorno.

### Frontend

- Carpeta: `frontend`; salida: `frontend/dist`.
- Build: `npm run build` desde la raíz, o `npm run build` en `frontend`.
- Define `VITE_API_URL` en el entorno de build del frontend como la URL HTTPS pública que Hostinger asigne a la aplicación backend, por ejemplo `https://api.tudominio.com` (sin barra final). El dominio de ejemplo no es una URL asignada; usa la URL real del backend una vez desplegado.
- El valor queda incorporado en los archivos estáticos durante el build. Si se cambia, vuelve a compilar y desplegar el frontend.
- Usa `frontend/.env.example` como referencia. En producción no existe fallback a localhost: si falta `VITE_API_URL`, la aplicación muestra un error explícito.

No se puede determinar desde el repositorio el subdominio público que Hostinger asigne al backend, configurar DNS/SSL, ni crear variables o permisos de MySQL en el panel de Hostinger. Esos pasos deben completarse en el panel; después, actualiza `VITE_API_URL` con esa URL y reconstruye el frontend.

Consulta [HOSTINGER_DEPLOYMENT.md](HOSTINGER_DEPLOYMENT.md) para los pasos específicos de publicación de frontend y backend en Hostinger.
