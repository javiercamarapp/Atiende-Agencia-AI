# Shell de la app

Pantallas comunes de `apps/web` fuera de los paneles:

- `AceptarInvitacion.tsx`: acepta el token de `/auth/accept-invite`.
- `SeleccionarOrganizacion.tsx`: cuando el staff pertenece a más de una organización.
- `SinOrganizacion.tsx`: estado vacío cuando el login no resuelve ninguna membresía.
- `SeleccionarVertical.tsx`: página raíz `/`.
- `GoogleCallback.tsx`: retorno de "Sign in with Google" y del enlace por correo; canjea el código opaco de la URL en
  `POST /auth/exchange-code` por `{token, refreshToken}` antes de guardar la sesión.
- `BillingRegreso.tsx`: regreso del checkout de Stripe.
- `cuenta/`: cuenta del usuario.
- `use-document-title.ts`: título de la pestaña.
