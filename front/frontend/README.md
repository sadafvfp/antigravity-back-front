# Frontend (React + Vite)

Minimal Persian RTL admin shell for the Django API (`backend.settings.api`).

## Development

1. Start the API service (default dev port **8002**, see `docker-compose.dev.yml`).
2. Copy `.env.example` to `.env.local` if you need overrides.
3. From this directory:

```bash
npm install
npm run dev
```

By default `.env.development` sets `VITE_API_BASE=http://localhost:8002` so the browser calls Django directly (restart `npm run dev` after changing env).

To use the Vite proxy instead, clear `VITE_API_BASE` in `.env.local` and set `VITE_DEV_API_PROXY` if the API is not on `127.0.0.1:8002`.

## Production

On the server (`192.168.1.11`): API on **8002**, frontend container on host **8080**. Copy repo `.env.prod.example` → `.env.prod`, then from repo root:

```bash
docker compose --env-file .env.prod up -d --build
```

Leave `VITE_API_BASE` empty so `/api`, `/auth`, … go through the frontend container nginx to `API_UPSTREAM`. For TLS + subdomains later, see `deploy/nginx.host.example.conf`.

Set `VITE_API_BASE` at image build time only if the browser must call a separate API subdomain (requires Django CORS/CSRF).

Session auth: `GET /api/csrf/` then `POST /auth/login/` (returns `username`, `is_superuser`); session restore via `GET /accounts/profile/` (`uuid`, `username`).

## Backend note

After a full page reload, superuser UI uses `is_superuser` from `GET /accounts/profile/` when present; otherwise only fields returned by that endpoint are available until the user logs in again.
