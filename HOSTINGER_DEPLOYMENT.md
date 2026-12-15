# Despliegue en Hostinger

El repositorio contiene dos aplicaciones independientes. Mantén el frontend estático y la API Node.js como despliegues separados:

- La URL pública `https://good-skyblue-crab-94.hostingersite.com/` debe apuntar al sitio estático del frontend.
- La API debe conservar un dominio o subdominio propio. No apuntes la URL pública del frontend a `backend/dist/server.js`, porque Express solo sirve la API.

## Frontend React

- **Root directory:** `frontend`
- **Runtime/package manager para build:** Node.js 22 / npm
- **Build command:** `npm run build`
- **Output directory:** `dist`
- **Dominio:** asigna `https://good-skyblue-crab-94.hostingersite.com/` al sitio estático compilado, no a la aplicación Node del backend.
- **Variable de build:** `VITE_API_URL=https://<DOMINIO_PUBLICO_DE_LA_API>`

Vite compila la interfaz React a `frontend/dist`. El archivo `frontend/public/.htaccess` se copia al directorio de salida y configura Apache para servir `index.html` en la raíz y como fallback para rutas del frontend. Las peticiones `/api/...` quedan excluidas de ese fallback.

Este frontend no usa React Router ni define rutas URL `/login` o `/dashboard`: la pantalla de login se muestra cuando no hay una sesión activa y el panel se muestra después de iniciar sesión. El fallback permite que rutas del cliente como `/login` carguen el bundle React, pero actualmente la vista no cambia según el path.

`VITE_API_URL` se incorpora en el build, así que debe configurarse antes de compilar. El frontend construye las rutas API añadiendo paths como `/api/v1/auth/login` a esa URL.

## API Node.js

- **Root directory:** `backend`
- **Runtime/package manager:** Node.js 22 / npm
- **Build command:** `npm run build`
- **Build output:** `dist/`
- **Entry file compilado:** `dist/server.js` (fuente: `src/server.ts`)
- **Start command:** `npm start` (`node dist/server.js`)
- **Puerto/host:** el servidor usa `process.env.PORT` y escucha en `0.0.0.0`; deja que Hostinger asigne el puerto.
- **Health checks:** `GET /health` y `GET /api/health`.

Configura en hPanel el dominio o subdominio público de la API. Añade estas variables al entorno de la aplicación backend; no guardes valores secretos en el repositorio:

```text
NODE_ENV=production
FRONTEND_URL=https://good-skyblue-crab-94.hostingersite.com
PORT=<valor que asigna Hostinger>
JWT_SECRET=<secreto aleatorio de al menos 32 caracteres>
INTEGRITY_HMAC_SECRET=<secreto aleatorio distinto de al menos 32 caracteres>
DB_HOST=<host de MySQL accesible desde la aplicación>
DB_PORT=<puerto de MySQL>
DB_USER=<usuario de MySQL>
DB_PASSWORD=<contraseña de MySQL>
DB_NAME=checador_multisucursal
```

En producción, el backend valida `FRONTEND_URL`, las variables `DB_*` y ambos secretos. `FRONTEND_URL` debe ser el origen HTTPS exacto del frontend. CORS permite ese origen. El puerto se toma de `PORT`, proporcionado por Hostinger.

Las rutas API incluyen `POST /api/v1/auth/login`, `GET /api/v1/auth/me`, las rutas administrativas y públicas bajo `/api/v1/auth`, y el registro de asistencia bajo `/api/v1/attendance`. Una ruta desconocida bajo `/api` devuelve un 404 JSON; el backend no sirve ni devuelve el `index.html` del frontend.

## Publicar y comprobar

Desde la raíz del repositorio:

```powershell
npm run build
npm --prefix backend test
```

Configura `VITE_API_URL` en el build del frontend, despliega el contenido de `frontend/dist` en el sitio web de Hostinger y despliega `backend/dist` como aplicación Node.js separada. Si cambia el dominio de la API, actualiza `VITE_API_URL` y vuelve a compilar el frontend. Si cambia el dominio del frontend, actualiza `FRONTEND_URL` en el backend.

La API utiliza MySQL mediante variables `DB_*`. La base de datos debe estar creada y permitir conexiones desde la aplicación Hostinger. No ejecutes seeds de demostración en producción. Los archivos `.env` reales están ignorados por Git.
