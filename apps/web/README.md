# apps/web

SPA Vite + React (React Router) de Atiende: panel de restaurantes, superadmin y páginas públicas.

## Estructura

- `src/App.tsx`: enrutador raíz (carga perezosa por página) y redirecciones de rutas viejas.
- `src/shell/`: aceptar invitación, elegir organización, retorno de Google y del enlace por correo (`GoogleCallback.tsx` canjea el
  código opaco de `POST /auth/exchange-code` antes de guardar la sesión) y la cuenta del usuario.
- `src/verticals/restaurantes/`: el panel de restaurantes (pedidos, menú, sucursales, clientes, agentes, voz, repartidor, reportes).
- `src/superadmin/`: back office de plataforma bajo `/superadmin/*` (`rutas.ts` declara las páginas y las redirecciones).
- `src/pages/`, `src/components/`, `src/lib/`: páginas públicas, componentes propios de la app y el cliente HTTP contra `apps/api`.

Los componentes visuales salen de `@atiende/ui` (`packages/ui`); las reglas de diseño y sus guards están en `CLAUDE.md`.

## Comandos

- `npm run dev -w @atiende/web`: Vite en local; apunta la API con `VITE_API_BASE_URL`.
- `npm run build -w @atiende/web`: `tsc --noEmit && vite build`. `vercel.json` sirve este build y reescribe las rutas de la API a la
  función de `apps/api` en el mismo dominio (`docs/DEPLOY.md`).
- `npm run test:e2e`: navegador contra el build estático y la API simulada (`docs/QA-E2E.md`).
