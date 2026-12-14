import { describe, expect, it } from "vitest";
import { PostgresPropuestasRepository, PropuestaRechazadaError, detectarPropuestas } from "../src/index.ts";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";

function pgError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}
const ORG = "00000000-0000-0000-0000-00000000a001";

describe("detectarPropuestas (unidad del tick)", () => {
  it("base SIN la 117: disponible false, sin avisos y la transaccion sigue utilizable", async () => {
    const s = new AbortAwareFakeSession([
      { match: /agente_propuestas_detectar/, respond: () => pgError("42883", "function restaurantes.agente_propuestas_detectar(timestamp with time zone) does not exist") },
      { match: /select 1 as despues/, respond: () => [{ despues: 1 }] },
    ]);
    expect(await detectarPropuestas(s, new Date("2026-12-14T15:00:00Z"))).toEqual({ disponible: false, nuevas: 0, avisos: { emitidas: 0, sinNuevas: 0, errores: 0 } });
    await expect(s.query("select 1 as despues")).resolves.toEqual({ rows: [{ despues: 1 }] });
  });

  it("avisa cada propuesta nueva con el evento correcto (operativa al staff) y clave = id de la propuesta", async () => {
    const emitidas: unknown[][] = [];
    class Grabadora extends AbortAwareFakeSession {
      override async query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> {
        if (/emit_notification/.test(sql)) emitidas.push([...(params ?? [])]);
        return super.query<T>(sql, params);
      }
    }
    const s = new Grabadora([
      {
        match: /agente_propuestas_detectar/,
        respond: () => [
          { propuesta_id: "p1", organization_id: ORG, property_id: "s1", tipo: "agotado", nivel: "A" },
          { propuesta_id: "p2", organization_id: ORG, property_id: "s1", tipo: "promocion_borrador", nivel: "B" },
        ],
      },
      {
        match: /select core\.emit_notification/,
        respond: () => [{ emit_notification: 1 }],
      },
    ]);
    const r = await detectarPropuestas(s, new Date("2026-12-14T15:00:00Z"));
    expect(r).toMatchObject({ disponible: true, nuevas: 2, avisos: { emitidas: 2, errores: 0 } });
    const texto = JSON.stringify(emitidas);
    expect(texto).toContain("restaurantes.automatizacion.propuesta_operativa:p1");
    expect(texto).toContain("restaurantes.automatizacion.propuesta_nueva:p2");
  });
});

describe("PostgresPropuestasRepository", () => {
  it("base SIN la 117: listar y decidir devuelven null", async () => {
    const s = new AbortAwareFakeSession([
      { match: /agente_propuesta_decidir/, respond: () => pgError("42883", "function restaurantes.agente_propuesta_decidir(uuid, uuid, text, text) does not exist") },
      { match: /restaurantes\.agente_propuesta/, respond: () => pgError("42P01", "no existe") },
    ]);
    const repo = new PostgresPropuestasRepository(s);
    expect(await repo.decidir(ORG, "x", "aprobar", null)).toBeNull();
    expect(await repo.listar(ORG, ["pendiente"], 10)).toBeNull();
  });

  it("traduce 42501, 55000 (y nivel C) y 22023", async () => {
    const con = (err: Error) => new PostgresPropuestasRepository(new AbortAwareFakeSession([{ match: /agente_propuesta_decidir/, respond: () => err }]));
    await expect(con(pgError("42501", "sin acceso")).decidir(ORG, "x", "aprobar", null)).rejects.toMatchObject({ motivo: "sin_acceso" });
    await expect(con(pgError("55000", "ya no esta pendiente")).decidir(ORG, "x", "aprobar", null)).rejects.toMatchObject({ motivo: "no_pendiente", message: "La propuesta ya no está pendiente." });
    await expect(con(pgError("55000", "exige verificacion en dos pasos")).decidir(ORG, "x", "aprobar", null)).rejects.toMatchObject({
      message: "Esta propuesta mueve dinero y exige verificación en dos pasos.",
    });
    const e = await con(pgError("22023", "decision invalida")).decidir(ORG, "x", "aprobar", null).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PropuestaRechazadaError);
  });
});
