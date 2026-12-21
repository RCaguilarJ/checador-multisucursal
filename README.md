# Checador multisucursal

## Primera puesta en marcha

Para una instalación nueva, crea la base `checador_multisucursal` e importa `database/schema.sql` en phpMyAdmin antes de crear el administrador. El esquema incluye cuentas, sucursales, turnos múltiples, asistencia y auditoría.

Para una base ya existente, respáldala. Si aún no tiene `employee_weekly_schedules` ni las columnas `scheduled_*_snapshot`, aplica primero `database/migrations/20261216_employee_weekly_schedules.sql`; después aplica una sola vez `database/migrations/20261217_attendance_evidence_and_audit.sql`. Si ya aplicaste la migración 20261216 para la versión previa, ejecuta únicamente la 20261217. Para que las nuevas fichas guarden la tolerancia usada en el retraso, aplica también `database/migrations/20261220_attendance_grace_period_snapshot.sql` antes de desplegar esta versión. En instalaciones nuevas, `database/schema.sql` ya incluye la columna.

La migración nueva agrega varias jornadas semanales por empleado/sucursal, evidencia fotográfica de salida, PIN de terminal y registros verificables de correcciones. Los PIN ya existentes deben volver a asignarse desde **Cuentas de acceso** para habilitarlos en kiosco.

Antes de crear el índice de una sola entrada abierta, comprueba que no haya empleados con fichajes abiertos duplicados:

```sql
SELECT user_id, COUNT(*) AS open_records
FROM attendance_logs
WHERE check_out_at IS NULL
GROUP BY user_id
HAVING COUNT(*) > 1;
```

Si aparecen filas, revisa y resuelve cada caso antes de migrar; no cierres registros automáticamente.

1. Copia `backend/.env.example` a `backend/.env`.
2. En `backend/.env`, configura la conexión a MySQL, una clave `JWT_SECRET` aleatoria y los datos de la cuenta inicial (`ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME`). La contraseña inicial debe tener al menos 12 caracteres.
3. Desde la raíz del proyecto, ejecuta `npm run bootstrap-admin`. El comando crea la primera cuenta ADMIN solo si todavía no existe una cuenta de administración activa. No modifica bases de datos que ya tengan administrador.
4. Arranca el servidor con `npm run dev:backend` y la interfaz con `npm run dev`.
5. Inicia sesión con el correo y contraseña configurados. En **Cuentas de acceso** podrás crear, editar y eliminar accesos para administración y empleados; al crear o editar empleados, configura sus días y horas laborables.

Las contraseñas y PIN se guardan con bcrypt; el PIN también tiene un índice HMAC para autenticar de forma rápida sin recorrer todas las cuentas. El campo de contraseña al editar una cuenta es opcional; si se deja vacío, se conserva la contraseña actual. Las cuentas con asistencia asociada se desactivan si MySQL impide borrarlas físicamente. No se puede eliminar ni degradar el último administrador activo.

Los empleados pueden tener varios turnos por día en distintas sucursales; sus horas se interpretan en la zona horaria de cada sucursal. Administración también puede agregar turnos extraordinarios para una fecha específica; se guardan en `employee_schedules.work_date` y no alteran el horario semanal. Las salidas, igual que las entradas, requieren selfie y validación GPS. La terminal compartida se abre en `/?terminal=1`; los intentos fallidos de PIN se limitan por IP. Las consultas permiten descargar el CSV completo y usar la impresión del navegador para guardar la vista actual como PDF.

Las correcciones de entrada/salida requieren motivo y guardan antes/después, administrador, fecha y una huella encadenada. No borran el evento de auditoría. La evidencia fotográfica debe respaldarse diariamente en un destino externo, mantener al menos 400 días de copias y probar periódicamente una restauración; el sistema no elimina fotos automáticamente.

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
- `ATTENDANCE_UPLOADS_DIR` debe apuntar a una ruta absoluta y persistente, escribible por Node.js y fuera del directorio que se reemplaza al desplegar. El backend se niega a iniciar en producción si no está configurada.
- `JWT_SECRET` e `INTEGRITY_HMAC_SECRET` deben ser secretos aleatorios distintos de al menos 32 caracteres. No los guardes en Git.

### Frontend

- Vite compila la interfaz a `frontend/dist`; Express la sirve en `/` y aplica fallback SPA a rutas no API.
- Define `VITE_API_URL` antes del build, sin `/api` ni barra final. Su valor queda incorporado al bundle.
- Las rutas `/api/...` se mantienen en Express y las rutas API inexistentes devuelven 404 JSON, no el `index.html`.

Configura los valores reales de base de datos y secretos en hPanel. Consulta [HOSTINGER_DEPLOYMENT.md](HOSTINGER_DEPLOYMENT.md) para la configuración detallada.
