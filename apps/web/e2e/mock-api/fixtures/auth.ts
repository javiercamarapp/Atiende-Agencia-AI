// Rutas de autenticacion del mock. El "login" real de la SPA es magic link / Google: la pagina de retorno
// (`/:vertical/auth/google/callback?code=…`) canjea un codigo opaco en POST /auth/exchange-code y luego lee
// GET /auth/me. Aqui el codigo es "<escenario>~<persona>" (p. ej. "t1~restaurantes-owner") y los tokens
// repiten ambos datos para aislar el estado por prueba. Ver docs/QA-E2E.md.
import { conStatus, fallo } from "../respuestas.ts";
import { organizacionesDe, resolverPersona } from "../personas.ts";
import type { Persona, Ruta } from "../tipos.ts";
import { sembrarCuentaGrande } from "./cuentas-grandes.ts";
import { leerToken } from "../tokens.ts";

function sesionDe(persona: Persona, escenario: string, n: number) {
  return {
    token: `mock.${escenario}.${persona.id}.${n}`,
    refreshToken: `mockr.${escenario}.${persona.id}.${n}`,
    email: persona.email,
    fullName: persona.fullName,
    organizations: organizacionesDe(persona),
  };
}

export const rutasAuth: readonly Ruta[] = [
  { metodo: "GET", patron: "/health", publica: true, manejador: () => ({ ok: true, mock: true }) },
  { metodo: "GET", patron: "/auth/google/status", publica: true, manejador: () => ({ configured: false }) },
  {
    metodo: "POST",
    patron: "/auth/magic-link/iniciar",
    publica: true,
    manejador: (p) => {
      const cuerpo = (p.cuerpo ?? {}) as { email?: unknown };
      return typeof cuerpo.email === "string" && cuerpo.email.includes("@") ? { ok: true } : fallo(400, "Correo invalido");
    },
  },
  {
    metodo: "POST",
    patron: "/auth/exchange-code",
    publica: true,
    manejador: (p) => {
      const code = String(((p.cuerpo ?? {}) as { code?: unknown }).code ?? "");
      const [escenario, personaId] = code.split("~");
      const persona = personaId ? resolverPersona(personaId) : null;
      if (!escenario || !persona) return fallo(400, "Codigo invalido o vencido");
      // Verificación en dos pasos (`sesionOReto`): el escenario `dospasos...` tiene el factor activo y no recibe sesión hasta dar el código.
      if (escenario.startsWith("dospasos")) return conStatus(403, { code: "second_factor_required", message: "Escribe el código de tu app de autenticación para entrar.", reto: `reto-simulado-${code}`, venceEn: new Date(Date.now() + 300_000).toISOString() });
      const s = sesionDe(persona, escenario, 1);
      return { token: s.token, refreshToken: s.refreshToken };
    },
  },
  {
    metodo: "POST",
    patron: "/auth/second-factor",
    publica: true,
    manejador: (p) => {
      const c = (p.cuerpo ?? {}) as { reto?: string; code?: string; backupCode?: string };
      const [escenario, personaId] = String(c.reto ?? "").replace("reto-simulado-", "").split("~");
      const persona = personaId ? resolverPersona(personaId) : null;
      if (!escenario || !persona || c.code === "999999") return conStatus(410, { code: "second_factor_challenge_expired", message: "Se acabó el tiempo o los intentos para escribir el código. Vuelve a iniciar sesión." });
      if (c.code !== "123456" && c.backupCode !== "AAAA2-AAAA2") return conStatus(422, { code: "second_factor_invalid", message: "El código es incorrecto o ya se usó." });
      return sesionDe(persona, escenario, 1);
    },
  },
  {
    metodo: "GET",
    patron: "/auth/me",
    manejador: (p) => {
      const persona = p.persona!;
      sembrarCuentaGrande(p.estado, persona);
      return {
        email: persona.email,
        fullName: persona.fullName,
        organizations: organizacionesDe(persona),
        isPlatformSuperadmin: persona.isPlatformSuperadmin,
      };
    },
  },
  {
    metodo: "POST",
    patron: "/auth/refresh",
    publica: true,
    manejador: (p) => {
      const refresh = String(((p.cuerpo ?? {}) as { refreshToken?: unknown }).refreshToken ?? "");
      const datos = leerToken(refresh);
      if (!datos) return fallo(401, "Sesion expirada");
      const n = Number(refresh.split(".")[3] ?? "1") + 1;
      return sesionDe(datos.persona, datos.escenario, n);
    },
  },
  // Invitaciones: el token simulado es "<nueva|existente>~<persona>~<escenario>". La cuenta existente solo se acepta con SU sesion, como la API real.
  {
    metodo: "POST",
    patron: "/auth/accept-invite/consultar",
    publica: true,
    manejador: (p) => {
      const [cuenta, personaId] = String(((p.cuerpo ?? {}) as { token?: unknown }).token ?? "").split("~");
      const persona = personaId ? resolverPersona(personaId) : null;
      return persona ? { cuenta, correo: `${persona.email[0]}***@example.test`, organizacion: "Negocio de prueba", rol: persona.rol, sucursales: ["Centro"] } : conStatus(400, { code: "staff_invite_token_invalido", message: "La invitación es inválida, ya fue usada/revocada, o expiró. Pide que te reenvíen la invitación." });
    },
  },
  {
    metodo: "POST",
    patron: "/auth/accept-invite",
    publica: true,
    manejador: (p) => {
      const [cuenta, personaId, escenario = "anon"] = String(((p.cuerpo ?? {}) as { token?: unknown }).token ?? "").split("~");
      const persona = personaId ? resolverPersona(personaId) : null;
      if (!persona) return fallo(400, "Invitacion invalida");
      if (cuenta === "existente") {
        if (!p.persona) return conStatus(409, { code: "staff_invite_requiere_sesion", message: "Ese correo ya tiene una cuenta. Inicia sesión con ella y vuelve a abrir la invitación para aceptarla." });
        if (p.persona.id !== persona.id) return conStatus(403, { code: "staff_invite_otra_cuenta", message: `Esta invitación es para ${persona.email[0]}***@example.test. Cierra tu sesión y entra con esa cuenta para aceptarla.` });
      }
      return sesionDe(persona, escenario, 1);
    },
  },
  { metodo: "POST", patron: "/auth/logout", publica: true, manejador: () => ({ ok: true }) },
];
