// Salida por correo de los avisos de la campana: solo a quien la base dice que SI quiere recibirlos, un correo por tipo y ventana, tope por hora y
// sin romper nunca la notificacion. La funcion SQL se prueba contra Postgres real en scripts/verify-correo-destinatarios.
import { eventoPorId } from "@atiende/db";
import { describe, expect, it } from "vitest";
import { emitirNotificacionConCorreo, encolarResumenDelDia, EVENTOS_CON_CORREO, TOPE_CORREOS_POR_HORA } from "../src/avisos-correo-duenio.ts";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";

const ORG = "00000000-0000-4000-8000-0000000000b1";
const P1 = "00000000-0000-4000-8000-0000000000a1";
const P2 = "00000000-0000-4000-8000-0000000000a2";
const TOMA = "00000000-0000-4000-8000-0000000000c1";
const AHORA = new Date("2026-12-24T18:10:00Z");
type Persona = { email: string; correos_ultima_hora: number };
const persona = (email: string, n = 0): Persona => ({ email, correos_ultima_hora: n });
const DOS = [persona("duena@ejemplo.mx"), persona("admin@ejemplo.mx")];
const pg = (code: string) => Object.assign(new Error(code === "42883" ? "function core.correo_destinatarios(uuid, text[], uuid, text[]) does not exist" : code), { code });

function sesion(o: { emitidas?: number; personas?: (params: unknown[]) => readonly Persona[]; falla?: Error; escalado?: boolean } = {}) {
  const encolados: Array<{ evento: string; llave: string; payload: { to: string; subject: string; html: string; text: string; transaccional?: boolean } }> = [];
  const pedidas: unknown[][] = [];
  let parametros: unknown[] = [];
  const s = new AbortAwareFakeSession([
    { match: /emit_notification/, respond: () => [{ emit_notification: o.emitidas ?? 1 }] },
    { match: /core\.correo_destinatarios/, respond: () => o.falla ?? (o.personas ? o.personas(parametros) : DOS) },
    { match: /correo_handoff_ya_escalado/, respond: () => [{ cubierto: o.escalado ?? false }] },
    { match: /from core\.organization/, respond: () => [{ slug: "taco", name: "Taco <Uno>" }] },
    { match: /from core\.property/, respond: () => [{ id: P1, name: "Centro" }, { id: P2, name: "Norte" }] },
    { match: /enqueue_messaging_outbox/, respond: () => [{}] },
    { match: /select 1 as sigue/, respond: () => [{ ok: 1 }] },
  ]);
  const original = s.query.bind(s);
  s.query = (async (sql: string, p: unknown[] = []) => {
    parametros = p;
    if (/core\.correo_destinatarios/.test(sql)) pedidas.push(p);
    const r = await original(sql, p);
    if (/enqueue_messaging_outbox/.test(sql)) encolados.push({ evento: String(p[2]), llave: String(p[3]), payload: JSON.parse(String(p[4])) });
    return r;
  }) as typeof s.query;
  return { s, encolados, pedidas };
}

const sinTomar = (clave = "h1") => ({ evento: "restaurantes.handoff.sin_tomar", organizationId: ORG, propertyId: P1, clave, parametros: { minutos: 12 }, entidadId: TOMA });
const mensajes80 = { evento: "restaurantes.plan.mensajes_80", organizationId: ORG, clave: "2026-12", parametros: { usado: 80, limite: 100 } };

describe("emitirNotificacionConCorreo", () => {
  it("todos los eventos con correo existen en el catalogo y enlazan sin entidad", () => {
    for (const id of Object.keys(EVENTOS_CON_CORREO)) {
      expect(eventoPorId(id), id).toBeDefined();
      expect(eventoPorId(id)!.enlace, id).not.toContain("{entidadId}");
    }
  });

  it("escribe a quien devuelve la base (tipo del evento + canal, y sucursal), aunque la campana haya llegado a mas o a menos personas", async () => {
    const { s, encolados, pedidas } = sesion({ emitidas: 5 });
    expect(await emitirNotificacionConCorreo(s, sinTomar(), AHORA)).toMatchObject({ estado: "emitida", destinatarios: 5 });
    expect(pedidas).toEqual([[ORG, ["restaurantes.handoff.sin_tomar", "restaurantes.correo.avisos_urgentes"], P1, null]]);
    expect(encolados.map((e) => e.payload.to)).toEqual(["duena@ejemplo.mx", "admin@ejemplo.mx"]);
    const p = encolados[0]!.payload;
    expect(p.subject).toContain("12 minutos");
    expect(p.html).toContain("https://app.useatiende.ai/restaurantes/taco/");
    expect(p.html).toContain("Taco &lt;Uno&gt;");
    // No se exenta de la lista de supresion, y la llave no lleva el correo.
    expect(p.transaccional).toBeUndefined();
    expect(encolados.some((e) => e.llave.includes("@"))).toBe(false);
  });

  it("un correo por tipo y hora: dos avisos en la misma hora comparten llave; en la siguiente, otra", async () => {
    const llave = async (clave: string, ahora: Date) => {
      const { s, encolados } = sesion();
      await emitirNotificacionConCorreo(s, sinTomar(clave), ahora);
      return encolados[0]!.llave;
    };
    expect(await llave("h1", AHORA)).toBe(await llave("h2", new Date("2026-12-24T18:50:00Z")));
    expect(await llave("h1", AHORA)).not.toBe(await llave("h3", new Date("2026-12-24T19:05:00Z")));
  });

  it("tope por persona y hora sumando tipos: detiene lo no critico solo a quien ya llego; lo critico sale", async () => {
    const personas = () => [persona("llena@ejemplo.mx", TOPE_CORREOS_POR_HORA), persona("libre@ejemplo.mx", TOPE_CORREOS_POR_HORA - 1)];
    const a = sesion({ personas });
    await emitirNotificacionConCorreo(a.s, mensajes80, AHORA);
    expect(a.encolados.map((e) => e.payload.to)).toEqual(["libre@ejemplo.mx"]);
    const b = sesion({ personas });
    await emitirNotificacionConCorreo(b.s, sinTomar(), AHORA);
    expect(b.encolados).toHaveLength(2);
  });

  it("si la conversacion ya sale por la escalera de correos, no manda otro", async () => {
    const { s, encolados } = sesion({ escalado: true });
    expect(await emitirNotificacionConCorreo(s, sinTomar(), AHORA)).toMatchObject({ estado: "emitida" });
    expect(encolados).toEqual([]);
  });

  it("repetida (dedupe), evento sin correo o nadie que lo quiera: nada", async () => {
    const casos = [
      { ses: sesion({ emitidas: 0 }), input: sinTomar() },
      { ses: sesion(), input: { evento: "restaurantes.pedido.nuevo", organizationId: ORG, clave: "p1" } },
      { ses: sesion({ personas: () => [] }), input: sinTomar() },
    ];
    for (const { ses, input } of casos) {
      await emitirNotificacionConCorreo(ses.s, input, AHORA);
      expect(ses.encolados).toEqual([]);
    }
  });

  it.each([["base sin la 0114", "42883"], ["sesion de una persona", "42501"]])("%s: sin correo, la notificacion vale y la transaccion sigue viva", async (_n, code) => {
    const { s, encolados } = sesion({ falla: pg(code) });
    expect(await emitirNotificacionConCorreo(s, sinTomar(), AHORA)).toMatchObject({ estado: "emitida" });
    expect(encolados).toEqual([]);
    await expect(s.query("select 1 as sigue;")).resolves.toEqual({ rows: [{ ok: 1 }] });
  });
});

describe("encolarResumenDelDia", () => {
  const cierre = (propertyId: string, fecha = "2026-12-23") => ({ propertyId, fecha, pedidos: 10, ventasCentavos: 150_000, cancelados: 1 });

  it("un correo por persona, cada quien con SUS sucursales", async () => {
    // La admin solo tiene la P2.
    const { s, encolados, pedidas } = sesion({ personas: (p) => (p[2] === P1 ? [DOS[0]!] : DOS) });
    expect(await encolarResumenDelDia(s, ORG, [cierre(P1), cierre(P2), cierre(P2, "2026-12-22")])).toBe(2);
    expect(pedidas[0]![1]).toEqual(["restaurantes.cierre.dia_listo", "restaurantes.correo.resumen_dia"]);
    const de = (to: string) => encolados.find((e) => e.payload.to === to)!;
    expect(de("duena@ejemplo.mx").llave).toMatch(/^resumen-dia:2026-12-23:[0-9a-f]{16}$/);
    expect(de("duena@ejemplo.mx").payload.text).toContain("Ventas: $3,000");
    expect(de("duena@ejemplo.mx").payload.text).toContain("Centro: $1,500 · 10 pedidos");
    expect(de("admin@ejemplo.mx").payload.text).toContain("Ventas: $1,500");
    expect(de("admin@ejemplo.mx").payload.text).not.toContain("Centro");
  });

  it("sin cierres, con el resumen apagado o sin la 0114: nada", async () => {
    for (const ses of [sesion({ personas: () => [] }), sesion({ falla: pg("42883") })]) {
      expect(await encolarResumenDelDia(ses.s, ORG, [cierre(P1)])).toBe(0);
      expect(await encolarResumenDelDia(ses.s, ORG, [])).toBe(0);
      expect(ses.encolados).toEqual([]);
    }
  });
});
