# Despliegue en Hostinger

El repositorio contiene dos aplicaciones independientes. Despliega el frontend estático y la API Node.js como dos aplicaciones Hostinger; el navegador no puede acceder al `localhost` del servidor backend.

## Frontend

- **Root directory:** `frontend`
- **Runtime/package manager:** Node.js 22 / npm
- **Build command:** `npm run build`
- **Output directory:** `dist`
- **Variable de build:** `VITE_API_URL=https://URL_PUBLICA_REAL_DEL_BACKEND`

Sustituye el marcador por la URL HTTPS que Hostinger asigne a la aplicación backend, sin barra final. Vite incorpora esta variable al compilar los archivos estáticos. Cada cambio de `VITE_API_URL` requiere ejecutar otra vez el build y desplegar el frontend.

## Backend

- **Root directory:** `backend`
- **Runtime/package manager:** Node.js 22 / npm
- **Build command:** `npm run build`
- **Build output:** `dist/`
- **Entry file compilado:** `dist/server.js` (fuente: `src/server.ts`)
- **Start script:** `npm start` (`node dist/server.js`)
- **Puerto/host:** el servidor usa `process.env.PORT` y escucha en `0.0.0.0`. No fijes un puerto de producción; Hostinger lo asigna.
- **Health check:** `GET /health` devuelve `{ "status": "ok" }`.

Configura estas variables en hPanel para el backend:

```text
NODE_ENV=production
FRONTEND_URL=https://decisive-mediumpurple-lyrebird-95.hostingersite.com
PORT=<valor que asigna Hostinger>
JWT_SECRET=<secreto aleatorio de al menos 32 caracteres>
INTEGRITY_HMAC_SECRET=<secreto aleatorio distinto de al menos 32 caracteres>
DB_HOST=<host de MySQL accesible desde la aplicación>
DB_PORT=<puerto de MySQL>
DB_USER=<usuario de MySQL>
DB_PASSWORD=<contraseña de MySQL>
DB_NAME=checador_multisucursal
```

`PORT` es leído por el código desde el entorno. Si hPanel lo administra automáticamente, no lo establezcas manualmente. `CORS_ORIGINS` es opcional y sirve para añadir otros orígenes de frontend separados por comas; en producción no se añade `http://localhost:3000`.

## Base de datos y publicación

La API utiliza MySQL mediante las variables `DB_*`. El esquema debe estar creado y el servidor MySQL debe aceptar conexiones desde la aplicación Hostinger. Este repositorio no tiene un script de migraciones; no ejecutes seeds de demostración en producción.

Después de que Hostinger publique el backend, copia su URL HTTPS pública en `VITE_API_URL`, compila el frontend y despliega de nuevo `frontend/dist`. El origen permitido por CORS es `https://decisive-mediumpurple-lyrebird-95.hostingersite.com` mediante `FRONTEND_URL`.

La URL pública del backend, la configuración DNS/SSL, las variables reales y los permisos de red de MySQL deben configurarse desde hPanel. No se inventa ni se codifica esa URL en el repositorio.

## Comandos desde la raíz del repositorio

- `npm run build`: compila backend y frontend, en ese orden; el frontend queda en `frontend/dist`.
- `npm run build:backend`: compila solamente el backend.
- `npm run lint`: ejecuta Oxlint en el frontend.
- `npm run dev:backend`: solo para desarrollo local; no es el comando de inicio de producción.
