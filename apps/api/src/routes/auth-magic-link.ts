// "Continuar con correo" sin contraseña — las 6 verticales comparten esta ruta
// (mismo criterio que `routes/auth.ts`/`routes/auth-google.ts`: el JWT propio es
// el único mecanismo de sesión real). Dos rutas:
//   - POST /auth/magic-link/iniciar  -- genera un token de un solo uso (mismo
//     mecanismo que `core.staff_invite`, ver la migración), lo envía por correo
//     real (Resend, fetch directo, sin SDK) y SIEMPRE responde el mismo 200 genérico,
//     exista o no ese correo (anti-enumeración, mismo criterio que
//     POST /auth/login).
//   - GET /auth/magic-link/verify     -- consume el token atómicamente y emite
//     la MISMA sesión que /auth/login (issueSession). Redirige al mismo puente
//     de frontend que ya usa Google (`/:vertical/auth/google/callback`,
//     ver `shell/GoogleCallback.tsx`) -- ese puente es genérico (solo lee
//     token/refreshToken de la query y resuelve /auth/me), no le importa qué
//     proveedor emitió la sesión.
//
// Sin RESEND_API_KEY configurada (`deps.env.resend.apiKey === null`), el correo
// simplemente no sale -- la ruta IGUAL responde el 200 genérico (nunca revela
// si el fallo fue "no existe el correo" o "Resend no está configurado", mismo
// criterio anti-enumeración) pero lo registra como error de servidor.
import { Hono, type Context } from "hono";
import { hashInviteToken } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { correoEnlaceAcceso } from "@atiende/core-email";
import { rateLimit } from "@atiende/core-ratelimit";
import { generarTokenDeCuenta, tokenAnteriorAlCorte } from "../corte-sesiones.ts";
import { Errors } from "../errors.ts";
import { requestActor } from "../http-security.ts";
import { logEvent } from "../logger.ts";
import { destinatarioConCupo, limitarCorreosPorIp } from "../topes-correo-acceso.ts";
import { trasResponder } from "../tras-responder.ts";
import { EXCHANGE_CODE_TTL_MS } from "./auth.ts";
import type { AppDeps } from "../deps.ts";

const MAGIC_LINK_TTL_MS = 15 * 60_000;
const MAGIC_LINK_RATE_LIMIT = { max: 5, windowMs: 5 * 60_000 } as const;
const VERTICALS = ["restaurantes"] as const;
type Vertical = (typeof VERTICALS)[number];
function isVertical(v: unknown): v is Vertical {
  return typeof v === "string" && (VERTICALS as readonly string[]).includes(v);
}

const NOMBRE_VERTICAL: Record<Vertical, string> = {
  restaurantes: "atiende restaurantes",
};

interface MagicLinkIniciarBody {
  readonly email?: unknown;
  readonly vertical?: unknown;
}

function validateIniciarBody(body: MagicLinkIniciarBody): { email: string; vertical: Vertical } {
  if (typeof body.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim())) {
    throw Errors.validation("email inválido");
  }
  if (!isVertical(body.vertical)) throw Errors.validation("vertical inválida o ausente.");
  return { email: body.email.trim().toLowerCase(), vertical: body.vertical };
}

/** Envío real por Resend (fetch directo, sin SDK). Nunca lanza: un fallo de envío se registra y
 *  se trata como "no se pudo entregar" del lado del servidor, la ruta que
 *  llama sigue respondiendo el 200 genérico de todas formas. */
async function enviarCorreoMagicLink(deps: AppDeps, c: Context<CoreAuthHonoEnv>, to: string, verifyUrl: string, vertical: Vertical): Promise<void> {
  if (!deps.env.resend.apiKey) {
    logEvent(c, "warn", "magic_link_resend_no_configurado", { vertical });
    return;
  }
  const correo = correoEnlaceAcceso({
    nombre: NOMBRE_VERTICAL[vertical],
    para: to,
    url: verifyUrl,
    vigenciaMs: MAGIC_LINK_TTL_MS,
    solicitud: { fecha: new Date(), userAgent: c.req.header("user-agent") },
  });
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${deps.env.resend.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: deps.env.resend.from,
        to: [to],
        subject: correo.asunto,
        html: correo.html,
        text: correo.texto,
      }),
    });
    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      logEvent(c, "error", "magic_link_resend_fallo", { status: res.status, body: bodyText.slice(0, 300) });
    }
  } catch (err) {
    logEvent(c, "error", "magic_link_resend_error_red", { message: err instanceof Error ? err.message : String(err) });
  }
}

export function authMagicLinkRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();

  app.post("/auth/magic-link/iniciar", async (c) => {
    const raw = (await c.req.json().catch(() => ({}))) as MagicLinkIniciarBody;
    const { email, vertical } = validateIniciarBody(raw);

    // Mismo criterio que POST /auth/login (rubro 2 de auditoría): freno ANTES
    // de tocar la base de datos/Resend, llave IP+correo.
    const allowed = await rateLimit(`auth:magic-link:${requestActor(c.req.raw, email)}`, MAGIC_LINK_RATE_LIMIT.max, MAGIC_LINK_RATE_LIMIT.windowMs, {
      category: "auth:password-reset",
    });
    if (!allowed) throw Errors.tooManyRequests("Demasiados intentos. Intenta de nuevo en unos minutos.");

    await limitarCorreosPorIp(c);

    // Fuera de la respuesta: escribir el enlace y mandar el correo solo pasa si la cuenta existe, y ese tiempo la delataría.
    await trasResponder(async () => {
      try {
        const staff = await deps.coreRepo.findStaffByEmail(email);
        if (!staff) return;
        if (!(await destinatarioConCupo("enlace", email))) return logEvent(c, "warn", "magic_link_tope_destinatario");
        const { tokenPlain, tokenHash } = generarTokenDeCuenta(staff);
        await deps.coreRepo.createMagicLinkToken({ staffId: staff.id, tokenHash, expiresAt: new Date(Date.now() + MAGIC_LINK_TTL_MS).toISOString() });
        const verifyUrl = new URL(`/auth/magic-link/verify`, deps.env.appBaseUrl);
        verifyUrl.searchParams.set("token", tokenPlain);
        verifyUrl.searchParams.set("vertical", vertical);
        await enviarCorreoMagicLink(deps, c, staff.email, verifyUrl.toString(), vertical);
      } catch (err) {
        logEvent(c, "error", "magic_link_no_emitido", { message: err instanceof Error ? err.message : String(err) });
      }
    }, deps.enSegundoPlano);

    // SIEMPRE el mismo 200 genérico, exista o no ese correo — anti-enumeración,
    // mismo criterio que /auth/login (401 idéntico para ambos casos).
    return c.json({ ok: true }, 200);
  });

  app.get("/auth/magic-link/verify", async (c) => {
    const tokenPlain = c.req.query("token");
    const vertical = c.req.query("vertical");
    if (!tokenPlain || !isVertical(vertical)) {
      const url = new URL("/", deps.env.appBaseUrl);
      url.searchParams.set("magic_link_error", "invalido");
      return c.redirect(url.toString(), 302);
    }

    const rateOk = await rateLimit(`auth:magic-link-verify:${requestActor(c.req.raw)}`, MAGIC_LINK_RATE_LIMIT.max * 2, MAGIC_LINK_RATE_LIMIT.windowMs, {
      category: "auth:token-issue",
    });
    if (!rateOk) throw Errors.tooManyRequests("Demasiados intentos. Intenta de nuevo en unos minutos.");

    const staff = await deps.coreRepo.consumeMagicLinkToken(hashInviteToken(tokenPlain));
    // Enlace pedido antes de cambiar la contraseña o de cerrar todas las sesiones: ya no abre nada.
    if (!staff || tokenAnteriorAlCorte(tokenPlain, staff)) {
      const url = new URL(`/${vertical}/login`, deps.env.appBaseUrl);
      url.searchParams.set("magic_link_error", "invalido_o_expirado");
      return c.redirect(url.toString(), 302);
    }

    // Hallazgo de auditoría (P2, "tokens de sesión completos en query params de
    // URL") -- mismo fix que `auth-google.ts::callback`, ver el comentario de
    // cabecera de `packages/db/migrations/0008_auth_exchange_code.sql`. NUNCA
    // se pone el JWT real en esta URL -- solo un código de intercambio opaco de
    // un solo uso y 60s de vida, que `GoogleCallback.tsx` (el mismo puente
    // compartido que ya usa Google, ver comentario de cabecera del archivo)
    // canjea de inmediato vía `POST /auth/exchange-code`.
    const { tokenPlain: exchangeCode, tokenHash: exchangeCodeHash } = generarTokenDeCuenta(staff);
    await deps.coreRepo.createAuthExchangeCode({
      staffId: staff.id,
      codeHash: exchangeCodeHash,
      expiresAt: new Date(Date.now() + EXCHANGE_CODE_TTL_MS).toISOString(),
    });

    const url = new URL(`/${vertical}/auth/google/callback`, deps.env.appBaseUrl);
    url.searchParams.set("code", exchangeCode);
    return c.redirect(url.toString(), 302);
  });

  return app;
}
