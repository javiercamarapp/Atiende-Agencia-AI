// Aviso de seguridad por correo DESPUES de un cambio en la cuenta de staff (contrasena, verificacion en dos pasos). Va directo por Resend, como los
// demas correos de cuenta: no es un aviso que se pueda apagar. Best-effort: el cambio ya quedo hecho, asi que un fallo aqui solo se registra.
import type { Context } from "hono";
import { correoCambioDeCuenta } from "@atiende/core-email";
import type { CambioDeCuenta } from "@atiende/core-email";
import type { AppDeps } from "./deps.ts";
import { logEvent } from "./logger.ts";

const TIMEOUT_MS = 4_000;

export async function avisarCambioDeCuenta(
  deps: AppDeps,
  c: Context,
  aviso: { readonly cambio: CambioDeCuenta; readonly userId: string; readonly porOtro?: boolean; readonly consola?: boolean },
): Promise<void> {
  try {
    if (!deps.env.resend.apiKey) {
      logEvent(c, "warn", "aviso_cambio_cuenta_resend_no_configurado", { cambio: aviso.cambio });
      return;
    }
    const staff = await deps.coreRepo.findStaffById(aviso.userId);
    if (!staff?.email) return;
    const correo = correoCambioDeCuenta({
      cambio: aviso.cambio,
      para: staff.email,
      urlEntrar: new URL("/restaurantes/login", deps.env.appBaseUrl).toString(),
      solicitud: { fecha: new Date(), userAgent: c.req.header("user-agent") },
      porOtro: aviso.porOtro,
      consola: aviso.consola,
    });
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${deps.env.resend.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: deps.env.resend.from, to: [staff.email], subject: correo.asunto, html: correo.html, text: correo.texto }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) logEvent(c, "error", "aviso_cambio_cuenta_resend_fallo", { cambio: aviso.cambio, status: res.status });
  } catch (err) {
    logEvent(c, "error", "aviso_cambio_cuenta_error", { cambio: aviso.cambio, error: err instanceof Error ? err.name : "error" });
  }
}
