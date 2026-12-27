// Una respuesta de un servicio externo a la mitad de una unidad atomica: la unidad se revierte, se consulta sin conexion y se repite. Nunca se confirma a medias.
import { describe, expect, it } from "vitest";
import type { TenancyEngine, TenantDbSession } from "@atiende/core-tenancy";
import { conConsultasExternas, consultaExterna, ConsultaExternaPendienteError, sesionConConsultasExternas } from "../src/consulta-externa.ts";

/** Motor de mentira: lo escrito en una sesion solo queda si termina bien. */
function motor() {
  const confirmado: string[] = [];
  const estado = { abiertas: 0 };
  const engine: TenancyEngine = {
    withAppSession: async (_c, fn) => {
      const escrito: string[] = [];
      estado.abiertas += 1;
      try {
        const r = await fn({ query: async () => ({ rows: [] }), exec: async (s: string) => void escrito.push(s) } as TenantDbSession);
        confirmado.push(...escrito);
        return r;
      } finally {
        estado.abiertas -= 1;
      }
    },
  };
  return { engine, confirmado, estado };
}

describe("consultas externas", () => {
  it("fuera de una unidad se consulta en el momento", async () => {
    expect(await consultaExterna("a", async () => 5, 0)).toBe(5);
  });

  it("la consulta corre sin sesion abierta y solo se confirma la corrida que ya tenia la respuesta", async () => {
    const m = motor();
    let consultas = 0;
    const r = await sesionConConsultasExternas(m.engine, { userId: null }, async (db) => {
      await db.exec("antes");
      const km = await consultaExterna("ruta", async () => (expect(m.estado.abiertas).toBe(0), (consultas += 1), 7), 0);
      await db.exec(`km ${km}`);
      return km;
    });
    expect(r).toBe(7);
    expect(consultas).toBe(1);
    expect(m.confirmado).toEqual(["antes", "km 7"]);
  });

  it("si alguien se traga el aviso, la unidad tampoco se confirma", async () => {
    const m = motor();
    const r = await sesionConConsultasExternas(m.engine, { userId: null }, async (db) => {
      const km = await consultaExterna("ruta", async () => 7, 0).catch(() => -1);
      await db.exec(`km ${km}`);
      return km;
    });
    expect(r).toBe(7);
    expect(m.confirmado).toEqual(["km 7"]);
  });

  it("varias consultas distintas; una unidad que cambia de pregunta cada vez termina con el respaldo", async () => {
    let n = 0;
    const r = await conConsultasExternas(async (comprobar) => {
      const v = await consultaExterna(`k${(n += 1)}`, async () => 1, -1);
      comprobar();
      return v;
    });
    expect(r).toBe(-1);
    expect(n).toBeLessThan(10);
  });

  it("un error propio de la unidad se conserva, y anidada manda la de afuera", async () => {
    await expect(conConsultasExternas(async () => Promise.reject(new Error("negocio")))).rejects.toThrow("negocio");
    let afuera = 0;
    const r = await conConsultasExternas(async () => {
      afuera += 1;
      return conConsultasExternas(async () => consultaExterna("x", async () => 3, 0));
    });
    expect([r, afuera]).toEqual([3, 2]);
    expect(new ConsultaExternaPendienteError()).toBeInstanceOf(Error);
  });
});
