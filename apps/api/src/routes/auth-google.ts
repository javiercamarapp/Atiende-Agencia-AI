// "Sign in with Google" para staff — las 6 verticales comparten esta ruta (mismo
// criterio que `routes/auth.ts`: el JWT propio es el único mecanismo de sesión real,
// Google es solo un proveedor de identidad, ADR-004). Dos rutas:
//   - GET /auth/google/iniciar   -- arma `state`/`nonce`/PKCE (firmados, ver
//     @atiende/core-auth::signOAuthState), redirige a Google.
//   - GET /auth/google/callback  -- intercambia el código, verifica el id_token,
//     vincula/resuelve la cuenta y emite el MISMO JWT propio que /auth/login (ver
//     `issueSession` importado de ./auth.ts) -- redirige de vuelta al panel.
//
// Sin `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`/`GOOGLE_OAUTH_REDIRECT_BASE_URL`
// configuradas (`deps.env.googleOAuth === null`), AMBAS rutas responden 503
// explícito -- el botón "Continuar con Google" de cada Login.tsx se declara
// honestamente deshabilitado en ese caso, nunca se finge un flujo que no puede
// completarse (mismo criterio que el resto de integraciones opcionales de este
// monorepo: resend/stripe/llmProviders).
//
// ALCANCE de este pase: solo `purpose=login` (staff YA existente, dado de alta por
// invitación o registro con contraseña) -- iniciar sesión con Google NUNCA da de
// alta una organización nueva por sí solo (ver el comentario de la migración
// `..._0008_staff_google_identity.sql` para por qué el auto-registro vía Google
// queda fuera de esta pasada).
import { Hono } from "hono";
import { rateLimit } from "@atiende/core-ratelimit";
import {
  buildAuthorizationUrl,
  computeCodeChallenge,
  exchangeAuthorizationCode,
  generateCodeVerifier,
  generateNonce,
  GoogleOAuthError,
  authMiddleware,
  signOAuthState,
  verifyGoogleIdToken,
  verifyOAuthState,
} from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { avisarCambioDeCuenta } from "../correo-cuenta.ts";
import { generarTokenDeCuenta } from "../corte-sesiones.ts";
import { Errors } from "../errors.ts";
import { readJsonCapped, requestActor } from "../http-security.ts";
import { atarNavegador, esElMismoNavegador } from "../navegador-oauth.ts";
import { exigirContrasenaActual } from "../reautenticacion.ts";
import { EXCHANGE_CODE_TTL_MS } from "./auth.ts";
import { completarRegistroConGoogle } from "./registro-restaurantes.ts";
import type { AppDeps } from "../deps.ts";

const CALLBACK_PATH = "/auth/google/callback";

const VERTICALS = ["restaurantes"] as const;
type Vertical = (typeof VERTICALS)[number];
function isVertical(v: unknown): v is Vertical {
  return typeof v === "string" && (VERTICALS as readonly string[]).includes(v);
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const VINCULAR_RATE_LIMIT = { max: 10, windowMs: 5 * 60_000 } as const;

/** Regreso del flujo "vincular Google" a Seguridad de la cuenta: ruta ARMADA aqui (vertical de la lista cerrada
 *  que viaja firmada en el `state` + slug validado por regex), nunca una URL recibida del navegador (sin
 *  redireccion abierta). */
function vincularRetornoUrl(appBaseUrl: string, vertical: Vertical, orgSlug: string | undefined, resultado: string): URL {
  const url = new URL(orgSlug && SLUG_RE.test(orgSlug) ? `/${vertical}/${orgSlug}/seguridad` : `/${vertical}/login`, appBaseUrl);
  url.searchParams.set("google_link", resultado);
  return url;
}

function noConfigurado() {
  return Errors.serviceUnavailable("Google: pendiente de configurar en este entorno (GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET/GOOGLE_OAUTH_REDIRECT_BASE_URL).");
}

/** URL de login (con `?google_error=...`) a la que el callback redirige tras
 *  cualquier fallo -- SIEMPRE al login genérico de la vertical (nunca a un `/login`
 *  ambiguo): cada Login.tsx lee `google_error` de su propio querystring. */
function loginUrl(appBaseUrl: string, vertical: string): URL {
  return new URL(`/${vertical}/login`, appBaseUrl);
}

export function authGoogleRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();

  // Lectura pública (sin sesión, GET simple) para que cada Login.tsx decida si
  // dibujar el botón "Continuar con Google" habilitado o honestamente
  // deshabilitado. Sin esto, un Login.tsx tendría que ADIVINAR si las
  // credenciales están configuradas, o mostrar el botón siempre habilitado y
  // dejar que el usuario descubra el 503 hasta después de hacer clic.
  app.get("/auth/google/status", (c) => c.json({ configured: deps.env.googleOAuth !== null }));

  app.get("/auth/google/iniciar", async (c) => {
    const google = deps.env.googleOAuth;
    if (!google) throw noConfigurado();

    const vertical = c.req.query("vertical");
    if (!isVertical(vertical)) throw Errors.validation("vertical inválida o ausente.");

    // La cookie que ata el flujo a este navegador debe quedar en el mismo dominio al que regresa Google.
    const canonico = new URL(google.redirectBaseUrl);
    const host = c.req.header("host");
    if (host && host !== canonico.host && c.req.query("canonico") === undefined) {
      const url = new URL("/auth/google/iniciar", canonico);
      url.searchParams.set("vertical", vertical);
      url.searchParams.set("canonico", "1");
      return c.redirect(url.toString(), 302);
    }

    const codeVerifier = generateCodeVerifier();
    const codeChallenge = computeCodeChallenge(codeVerifier);
    const nonce = generateNonce();
    const redirectUri = `${google.redirectBaseUrl}${CALLBACK_PATH}`;

    const state = await signOAuthState({ purpose: "login", vertical, nonce, codeVerifier, redirectUri, navegador: atarNavegador(c, google.redirectBaseUrl) }, deps.env.jwtSecret);

    const authorizationUrl = buildAuthorizationUrl({
      authBaseUrl: deps.env.googleStaffAuth.authBaseUrl,
      clientId: google.clientId,
      redirectUri,
      state,
      nonce,
      codeChallenge,
    });

    return c.redirect(authorizationUrl, 302);
  });

  // Vincular Google a la cuenta YA autenticada (Seguridad de la cuenta). Con sesion: el `state` firmado
  // lleva la cuenta (`staffId`) y el slug de la organizacion (validado contra SUS membresias); el callback
  // no confia en nada que venga del navegador salvo `code`/`state`. Devuelve la URL (JSON) en vez de un 302
  // porque el cliente llama con `Authorization: Bearer` por fetch. `vertical` en el cuerpo (restaurantes si se omite).
  app.use("/auth/google/vincular/iniciar", authMiddleware(deps.env));
  app.post("/auth/google/vincular/iniciar", async (c) => {
    const google = deps.env.googleOAuth;
    if (!google) throw noConfigurado();
    const body = await readJsonCapped<{ orgSlug?: unknown; vertical?: unknown; password?: unknown }>(c.req.raw, 2 * 1024);
    if (typeof body.orgSlug !== "string" || !SLUG_RE.test(body.orgSlug)) throw Errors.validation("orgSlug inválido o ausente.");
    // Se vincula desde "Seguridad de la cuenta" de restaurantes; sin `vertical` se asume restaurantes.
    if (body.vertical !== undefined && !isVertical(body.vertical)) throw Errors.validation("vertical inválida.");
    const vertical: Vertical = body.vertical ?? "restaurantes";
    const userId = c.get("userId");
    const allowed = await rateLimit(`auth:google-vincular:${requestActor(c.req.raw, userId)}`, VINCULAR_RATE_LIMIT.max, VINCULAR_RATE_LIMIT.windowMs, { category: "auth:token-issue" });
    if (!allowed) throw Errors.tooManyRequests("Demasiados intentos. Intenta de nuevo en unos minutos.");
    const memberships = await deps.coreRepo.findMembershipsByUserId(userId);
    if (!memberships.some((m) => m.vertical === vertical && m.organizationSlug === body.orgSlug)) throw Errors.forbidden("No perteneces a esa organización.");

    // Vincular agrega otra forma de entrar que sobrevive a cambiar la contraseña: se pide la actual, igual que para quitarla.
    await exigirContrasenaActual(deps, c, body.password);

    const codeVerifier = generateCodeVerifier();
    const nonce = generateNonce();
    const redirectUri = `${google.redirectBaseUrl}${CALLBACK_PATH}`;
    const state = await signOAuthState({ purpose: "link", vertical, nonce, codeVerifier, redirectUri, staffId: userId, orgSlug: body.orgSlug, navegador: atarNavegador(c, google.redirectBaseUrl) }, deps.env.jwtSecret);
    const url = buildAuthorizationUrl({
      authBaseUrl: deps.env.googleStaffAuth.authBaseUrl,
      clientId: google.clientId,
      redirectUri,
      state,
      nonce,
      codeChallenge: computeCodeChallenge(codeVerifier),
    });
    return c.json({ url }, 200);
  });

  app.get(CALLBACK_PATH, async (c) => {
    const google = deps.env.googleOAuth;
    if (!google) throw noConfigurado();

    const code = c.req.query("code");
    const state = c.req.query("state");

    // Sin `state` todavía no sabemos a qué vertical redirigir el error -- el único
    // caso honesto es un mensaje genérico sin vertical (nunca adivinar una).
    if (!code || !state) {
      const url = new URL("/", deps.env.appBaseUrl);
      url.searchParams.set("google_error", "parametros_faltantes");
      return c.redirect(url.toString(), 302);
    }

    let oauthState: Awaited<ReturnType<typeof verifyOAuthState>>;
    try {
      oauthState = await verifyOAuthState(state, deps.env.jwtSecret);
    } catch (err) {
      const code_ = err instanceof GoogleOAuthError ? err.code : "state_invalido";
      // Todavía sin vertical confiable (el `state` es justo lo que falló verificar) --
      // mismo criterio que arriba, error genérico sin vertical.
      const url = new URL("/", deps.env.appBaseUrl);
      url.searchParams.set("google_error", code_);
      return c.redirect(url.toString(), 302);
    }

    const { vertical } = oauthState;
    // El `state` va firmado por el servidor, pero el retorno de "vincular" solo arma rutas de la lista cerrada.
    const verticalVinculo: Vertical = isVertical(vertical) ? vertical : "restaurantes";

    try {
      // El `state` demuestra que el flujo lo inició este servidor; la cookie, que lo inició ESTE navegador.
      if (!esElMismoNavegador(c, oauthState.navegador)) throw new GoogleOAuthError("state_invalido", "El flujo de Google se inició en otro navegador.");

      const { idToken } = await exchangeAuthorizationCode({
        tokenUrl: deps.env.googleStaffAuth.tokenUrl,
        clientId: google.clientId,
        clientSecret: google.clientSecret,
        code,
        redirectUri: oauthState.redirectUri,
        codeVerifier: oauthState.codeVerifier,
      });

      const claims = await verifyGoogleIdToken(idToken, {
        jwksUrl: deps.env.googleStaffAuth.jwksUrl,
        issuer: deps.env.googleStaffAuth.issuer,
        audience: google.clientId,
        expectedNonce: oauthState.nonce,
      });

      // Vincular (purpose=link): NUNCA inicia sesion ni emite codigo de intercambio -- solo asocia la
      // identidad a la cuenta que fijo el `state` firmado y regresa a Seguridad de la cuenta.
      if (oauthState.purpose === "link") {
        const { staffId, orgSlug } = oauthState;
        if (!staffId) return c.redirect(vincularRetornoUrl(deps.env.appBaseUrl, verticalVinculo, orgSlug, "state_invalido").toString(), 302);
        const owner = await deps.coreRepo.findStaffByGoogleSub(claims.sub);
        // Ya vinculada a OTRA cuenta: no se reasigna ni se revela de quien es.
        if (owner && owner.id !== staffId) return c.redirect(vincularRetornoUrl(deps.env.appBaseUrl, verticalVinculo, orgSlug, "google_ya_vinculada").toString(), 302);
        if (!owner) {
          await deps.coreRepo.linkGoogleIdentity({ staffId, sub: claims.sub, email: claims.email.toLowerCase() });
          await avisarCambioDeCuenta(deps, c, { cambio: "google_vinculada", userId: staffId });
        }
        return c.redirect(vincularRetornoUrl(deps.env.appBaseUrl, verticalVinculo, orgSlug, "ok").toString(), 302);
      }

      // Registro autoservicio (purpose=signup, restaurantes): el `state` firmado trae el token de la solicitud; Google ya verifico el
      // correo (verifyGoogleIdToken exige email_verified). Crea la organizacion o manda al registro con un error legible.
      if (oauthState.purpose === "signup") {
        if (!oauthState.registroHash) {
          const url = new URL("/restaurantes/registro", deps.env.appBaseUrl);
          url.searchParams.set("registro_error", "state_invalido");
          return c.redirect(url.toString(), 302);
        }
        const destino = await completarRegistroConGoogle(deps, c, { registroHash: oauthState.registroHash, correo: claims.email, sub: claims.sub });
        return c.redirect(destino.toString(), 302);
      }

      // 1) ¿Ya existe una identidad de Google vinculada a este `sub`? -- caso más
      //    común tras el primer login exitoso.
      let staff = await deps.coreRepo.findStaffByGoogleSub(claims.sub);

      if (!staff) {
        // 2) ¿Existe ya una cuenta de staff con este correo (invitada por
        //    contraseña, o registrada antes)? -- se vincula la identidad de Google a
        //    ELLA, nunca se crea una cuenta duplicada.
        const existingByEmail = await deps.coreRepo.findStaffByEmail(claims.email.toLowerCase());
        if (!existingByEmail) {
          // REQ-LOGIN-GOOGLE: "cuenta no invitada -> rechazo" -- iniciar sesión con
          // Google NUNCA da de alta una cuenta nueva por sí solo (ver comentario de
          // cabecera del archivo).
          const url = loginUrl(deps.env.appBaseUrl, vertical);
          url.searchParams.set("google_error", "cuenta_no_invitada");
          return c.redirect(url.toString(), 302);
        }
        await deps.coreRepo.linkGoogleIdentity({ staffId: existingByEmail.id, sub: claims.sub, email: claims.email.toLowerCase() });
        staff = existingByEmail;
      }

      // Hallazgo de auditoría (P2, "tokens de sesión completos en query params
      // de URL") -- ver el comentario de cabecera de `packages/db/migrations/
      // 0008_auth_exchange_code.sql`. NUNCA se pone el JWT real en esta URL --
      // solo un código de intercambio opaco de un solo uso y 60s de vida, que
      // `GoogleCallback.tsx` canjea de inmediato vía `POST /auth/exchange-code`
      // por `{token, refreshToken}` en el BODY de una respuesta JSON.
      const { tokenPlain: exchangeCode, tokenHash: exchangeCodeHash } = generarTokenDeCuenta(staff);
      await deps.coreRepo.createAuthExchangeCode({
        staffId: staff.id,
        codeHash: exchangeCodeHash,
        expiresAt: new Date(Date.now() + EXCHANGE_CODE_TTL_MS).toISOString(),
      });

      const url = new URL(`/${vertical}/auth/google/callback`, deps.env.appBaseUrl);
      url.searchParams.set("code", exchangeCode);
      return c.redirect(url.toString(), 302);
    } catch (err) {
      const code_ = err instanceof GoogleOAuthError ? err.code : "error_desconocido";
      if (oauthState.purpose === "link") return c.redirect(vincularRetornoUrl(deps.env.appBaseUrl, verticalVinculo, oauthState.orgSlug, code_).toString(), 302);
      const url = loginUrl(deps.env.appBaseUrl, vertical);
      url.searchParams.set("google_error", code_);
      return c.redirect(url.toString(), 302);
    }
  });

  return app;
}
