# Despliegue en Hostinger

El repositorio contiene dos aplicaciones independientes. Despliega el frontend estático y la API Node.js como dos aplicaciones Hostinger; el navegador no puede acceder al `localhost` del servidor backend.

## Frontend

- **Root directory:** `frontend`
- **Runtime/package manager:** Node.js 22 / npm
- **Build command:** `npm run build`
- **Output directory:** `dist`
- **Variable de build:** `VITE_API_URL=https://playful-mediumblue-goat-90.hostingersite.com`

Configura esta variable en Hostinger antes de compilar. Vite la incorpora a los archivos estáticos. Si cambia la URL pública del backend, actualiza la variable, ejecuta otra vez el build y despliega el frontend.

## Backend

- **Root directory:** `backend`
- **Runtime/package manager:** Node.js 22 / npm
- **Build command:** `npm run build`
- **Build output:** `dist/`
- **Entry file compilado:** `dist/server.js` (fuente: `src/server.ts`)
- **Start script:** `npm start` (`node dist/server.js`)
- **Puerto/host:** el servidor usa `process.env.PORT` y escucha en `0.0.0.0`. No fijes un puerto de producción; Hostinger lo asigna.
- **Health check:** `GET /health` devuelve `{ "status": "ok" }`.

Configura estas variables en hPanel para el backend. Los nombres marcados con `<...>` son valores que debes proporcionar desde hPanel; no se guardan en el repositorio:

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

En producción, el backend valida que estén definidas `PORT`, `FRONTEND_URL`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `JWT_SECRET` e `INTEGRITY_HMAC_SECRET`; también comprueba los puertos, el origen HTTPS y que ambos secretos tengan al menos 32 caracteres. El proceso informa solo los nombres de las variables ausentes o inválidas, nunca sus valores. `PORT` lo asigna Hostinger y el código lo lee desde el entorno. En producción CORS permite únicamente el origen configurado en `FRONTEND_URL`; `http://localhost:3000` solo se acepta en desarrollo.

## Base de datos y publicación

La API utiliza MySQL mediante las variables `DB_*`. El esquema debe estar creado y el servidor MySQL debe aceptar conexiones desde la aplicación Hostinger. Este repositorio no tiene un script de migraciones; no ejecutes seeds de demostración en producción.

Configura `VITE_API_URL=https://playful-mediumblue-goat-90.hostingersite.com` en el frontend antes de compilar y desplegar `frontend/dist`. El origen permitido por CORS es `https://decisive-mediumpurple-lyrebird-95.hostingersite.com` mediante `FRONTEND_URL`.

El dominio configurado para el backend es `https://playful-mediumblue-goat-90.hostingersite.com`. La configuración DNS/SSL, los valores secretos y los permisos de red de MySQL deben configurarse desde hPanel. Los archivos `.env` reales están ignorados por Git y no se incluyen en el despliegue desde el repositorio.

## Comandos desde la raíz del repositorio

- `npm run build`: compila backend y frontend, en ese orden; el frontend queda en `frontend/dist`.
- `npm run build:backend`: compila solamente el backend.
- `npm run lint`: ejecuta Oxlint en el frontend.
- `npm run dev:backend`: solo para desarrollo local; no es el comando de inicio de producción.
