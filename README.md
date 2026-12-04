# Checador multisucursal

## Primera puesta en marcha

La base de datos `checador_multisucursal` debe tener creadas las tablas del proyecto. La tabla `users` está vacía, así que primero hay que crear una cuenta de administración.

1. Copia `backend/src/env.example` a `backend/.env`.
2. En `backend/.env`, configura la conexión a MySQL, una clave `JWT_SECRET` aleatoria y los datos de la cuenta inicial (`ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME`). La contraseña inicial debe tener al menos 12 caracteres.
3. Desde la raíz del proyecto, ejecuta `npm run bootstrap-admin`. El comando crea la primera cuenta ADMIN solo si todavía no existe una cuenta de administración activa. No modifica bases de datos que ya tengan administrador.
4. Arranca el servidor con `npm run dev:backend` y la interfaz con `npm run dev`.
5. Inicia sesión con el correo y contraseña configurados. En **Cuentas de acceso** podrás crear, editar y eliminar accesos para administración y empleados.

Las contraseñas se guardan con hash bcrypt. El campo de contraseña al editar una cuenta es opcional; si se deja vacío, se conserva la contraseña actual. Las cuentas con asistencia asociada se desactivan si MySQL impide borrarlas físicamente. No se puede eliminar ni degradar el último administrador activo.

`npm run seed` carga datos de demostración y credenciales conocidas; no es necesario para crear al administrador inicial. Para una base de datos real, utiliza `npm run bootstrap-admin` y define tus propias credenciales.
