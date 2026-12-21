# Despliegue en Hostinger

El backend Express sirve la interfaz React compilada. Despliega el repositorio como una sola aplicación Node.js para que el mismo dominio atienda `/`, las rutas del frontend y `/api/...`.

## Aplicación Hostinger

- **Root directory:** raíz del repositorio (donde está este `package.json`), no `backend`.
- **Runtime/package manager:** Node.js 22 / npm.
- **Build command:** `npm run build`.
- **Start command:** `npm run start:backend`.
- **Entry file del backend:** `backend/dist/server.js`, compilado desde `backend/src/server.ts`.
- **Puerto/host:** Hostinger proporciona `PORT`; el servidor lo usa y escucha en `0.0.0.0`.
- **Frontend compilado:** `frontend/dist`.
- **Health checks:** `GET /health` y `GET /api/health`.

El build de la raíz compila el backend y el frontend. Express sirve `frontend/dist` usando una ruta absoluta calculada desde `backend/dist/app.js`; el root directory del despliegue debe conservar ambas carpetas. No configures el root de Hostinger como `backend`, porque entonces no estará disponible el directorio compilado del frontend.

Asigna `https://good-skyblue-crab-94.hostingersite.com/` a esta aplicación Node.js. El frontend y la API quedan en el mismo origen.

Para una base ya existente, respáldala. Si todavía no aplicaste la migración de horarios anterior, ejecuta `database/migrations/20261216_employee_weekly_schedules.sql` primero; después ejecuta una sola vez `database/migrations/20261217_attendance_evidence_and_audit.sql`. Si ya existe `employee_weekly_schedules` y las columnas `scheduled_*_snapshot`, ejecuta únicamente la 20261217. Antes, revisa que no existan varios registros abiertos por empleado (consulta en README). Para que cada fichaje nuevo conserve la tolerancia usada en su cálculo de retraso, ejecuta también `database/migrations/20261220_attendance_grace_period_snapshot.sql` antes de desplegar esta versión. Para una base nueva, importa `database/schema.sql`, que ya incluye esta columna, y no ejecutes migraciones encima.

Los turnos extraordinarios con fecha específica reutilizan `employee_schedules.work_date`; no requieren ALTER ni una migración adicional si ya existe esa tabla y su columna `work_date`.

## Variables de entorno

Configura estas variables en hPanel para la aplicación. Define `VITE_API_URL` en el entorno de build con el origen público de esta misma aplicación; no incluyas `/api` ni una barra final.

```text
NODE_ENV=production
VITE_API_URL=https://good-skyblue-crab-94.hostingersite.com
FRONTEND_URL=https://good-skyblue-crab-94.hostingersite.com
PORT=<valor que asigna Hostinger>
JWT_SECRET=<secreto aleatorio de al menos 32 caracteres>
INTEGRITY_HMAC_SECRET=<secreto aleatorio distinto de al menos 32 caracteres>
DB_HOST=<host de MySQL accesible desde la aplicación>
DB_PORT=<puerto de MySQL>
DB_USER=<usuario de MySQL>
DB_PASSWORD=<contraseña de MySQL>
DB_NAME=checador_multisucursal
ATTENDANCE_UPLOADS_DIR=<ruta absoluta persistente y escribible para fotos>
```

`VITE_API_URL` se incorpora en el build del frontend. Si cambia el dominio público, actualiza tanto `VITE_API_URL` como `FRONTEND_URL` y vuelve a compilar. El backend valida en producción el origen HTTPS, las variables `DB_*` y ambos secretos. Nunca guardes valores secretos en Git ni incluyas archivos `.env` en el despliegue.

No uses una carpeta del paquete de despliegue para `ATTENDANCE_UPLOADS_DIR`: puede reemplazarse en la siguiente publicación. Antes de aceptar fichajes reales, confirma que la ruta persiste tras reiniciar/re-desplegar y que el usuario Node puede escribir y leer fotos. Configura copia diaria de esa ruta y un volcado consistente de MySQL hacia almacenamiento externo, conserva al menos 400 días y realiza una prueba de restauración. Si el plan de hosting no ofrece almacenamiento persistente externo al despliegue, no cumple la conservación solicitada hasta añadir un proveedor de objetos duradero.

Después de aplicar la migración existente, vuelve a guardar el PIN de cada empleado en **Cuentas de acceso**: los PIN antiguos no contienen el índice HMAC nuevo. El kiosco está disponible en `/?terminal=1`; limita físicamente el acceso a la tableta y protege el dispositivo, ya que el PIN de cuatro cifras es un factor de conveniencia, no sustituye la autenticación individual.

## Rutas

- `GET /` y rutas del frontend como `/login` sirven el `frontend/dist/index.html`; Vite deja los JS, CSS e imágenes compilados en esa misma carpeta.
- Los recursos estáticos se sirven antes del fallback SPA.
- Las rutas API se registran antes de servir el frontend. `GET /api/health` continúa respondiendo desde la API.
- Las rutas `/api` inexistentes devuelven un 404 JSON y nunca el HTML de React.
- El frontend no usa React Router ni define rutas URL `/login` o `/dashboard`; el fallback permite cargar la app en esas URL, pero la vista depende de la sesión.

## Comandos desde la raíz del repositorio

En PowerShell, antes de compilar:

```powershell
$env:VITE_API_URL = "https://good-skyblue-crab-94.hostingersite.com"
npm run build
npm --prefix backend test
```

En hPanel, usa esos mismos comandos de build e inicio y conserva el root directory en la raíz del repositorio. La API utiliza MySQL mediante variables `DB_*`; la base de datos debe estar creada y permitir conexiones desde la aplicación. No ejecutes seeds de demostración en producción.
