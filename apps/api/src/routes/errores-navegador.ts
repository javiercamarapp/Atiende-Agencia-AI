// POST /v1/errores-navegador — reporte de fallas de pantalla del navegador (un chunk que no baja, un error al pintar) hacia los logs y las alertas de
// plataforma. Sin esto una pantalla en blanco para el cliente no la ve nadie.
//
// Es publica (la pantalla de login tambien puede fallar), asi que: mismo origen (originGuard), cuerpo de 2 KB, 10 reportes por minuto por IP y 60 por
// minuto en total; las alertas ademas pasan por el agrupador (5 errores distintos por hora) y el tope del despachador. No guarda nada en la base.
// Sin datos personales: solo clase del error, mensaje depurado y ruta sin ids ni consulta. No se lee la sesion ni se registra la IP.
import { Hono } from "hono";
import { rateLimit } from "@atiende/core-ratelimit";
import { redactarTexto } from "../alertas/index.ts";
import { rutaSinIds, type AgrupadorErrores } from "../alertas/errores-agrupados.ts";
import type { AppDeps } from "../deps.ts";
import { enviarEnSegundoPlano } from "../en-segundo-plano.ts";
import { Errors } from "../errors.ts";
import { readJsonCapped, requestActor } from "../http-security.ts";
import { logEvent } from "../logger.ts";
import { originGuard } from "../origin-guard.ts";

export const RUTA_ERRORES_NAVEGADOR = "/v1/errores-navegador";
export const MAX_BYTES_REPORTE = 2 * 1024;
const TIPOS = new Set(["carga", "pantalla"]);

/** Un mensaje de error puede citar datos (`Unexpected token 'H', "Hola Ana" is not valid JSON`): se quita lo entrecomillado que no sea un identificador, las
 *  direcciones quedan sin host ni consulta, y lo demas pasa por la redaccion comun (correos, telefonos, tokens). */
export function depurarMensaje(mensaje: string): string {
  const sinComillas = mensaje
    .slice(0, 600)
    .replace(/https?:\/\/[^\s"'<>]+/gi, (u) => {
      try {
        return rutaSinIds(new URL(u).pathname);
      } catch {
        return "[url]";
      }
    })
    .replace(/"[^"]*"/g, '"…"')
    .replace(/'([^']*)'/g, (_m, dentro: string) => (/^[A-Za-z_$][\w$]{0,40}$/.test(dentro) ? `'${dentro}'` : "'…'"));
  return redactarTexto(sinComillas).slice(0, 200);
}

/** Primeros segmentos que existen en la aplicacion web (apps/web/src/App.tsx). */
const RAICES_DE_LA_APP: ReadonlySet<string> = new Set(["", "restaurantes", "superadmin", "auth", "entrar", "invitacion", "aviso", "demo", "legal", "registro", "privacidad", "terminos", "seguir", "dev"]);

/** La ruta para un aviso saliente: solo si es de la aplicacion y corta; si no, una marca fija (cualquiera puede mandar un reporte con el texto que quiera). */
export function rutaDeLaApp(ruta: string): string {
  const partes = ruta.split("/").slice(1);
  if (!RAICES_DE_LA_APP.has(partes[0] ?? "")) return "/:otra";
  // El segundo segmento de /restaurantes es el nombre de la cuenta; los demas, pantallas en minusculas.
  return `/${partes.slice(0, 5).map((p, i) => (i === 1 && partes[0] === "restaurantes" ? ":cuenta" : /^(?::id|[a-z][a-z-]{0,29}|)$/.test(p) ? p : ":id")).join("/")}`;
}

export function erroresNavegadorRoutes(deps: AppDeps, agrupador: AgrupadorErrores): Hono {
  const app = new Hono();
  app.use(RUTA_ERRORES_NAVEGADOR, originGuard({ allowedOrigins: deps.env.allowedOrigins, appBaseUrl: deps.env.appBaseUrl }));

  app.post(RUTA_ERRORES_NAVEGADOR, async (c) => {
    // Primero el tope propio: lo que un origen manda de mas no le quita cupo a los reportes de los demas.
    const permitido =
      (await rateLimit(`errores-navegador:${requestActor(c.req.raw)}`, 10, 60_000, { category: "telemetria:navegador" })) &&
      (await rateLimit("errores-navegador:total", 60, 60_000, { category: "telemetria:navegador" }));
    if (!permitido) throw Errors.tooManyRequests("Demasiados reportes.");

    const cuerpo = await readJsonCapped<Record<string, unknown>>(c.req.raw, MAX_BYTES_REPORTE);
    const { tipo, nombre, mensaje, ruta } = cuerpo;
    if (typeof tipo !== "string" || !TIPOS.has(tipo)) throw Errors.validation("tipo invalido");
    if (typeof ruta !== "string" || !ruta.startsWith("/")) throw Errors.validation("ruta invalida");
    const clase = typeof nombre === "string" && /^[A-Za-z]{1,40}$/.test(nombre) ? nombre : "Error";
    const reporte = { tipo, clase, ruta: rutaSinIds(ruta), mensaje: typeof mensaje === "string" ? depurarMensaje(mensaje) : "" };
    logEvent(c, "warn", "web_error_navegador", reporte);
    // Es un reporte anonimo: el texto libre se queda en el log de arriba y el aviso solo lleva una ruta de la aplicacion y la clase.
    enviarEnSegundoPlano(agrupador.registrar({ origen: "navegador", ruta: rutaDeLaApp(reporte.ruta), clase: `${tipo}:${clase}` }), deps.enSegundoPlano);
    return c.body(null, 204);
  });

  return app;
}
