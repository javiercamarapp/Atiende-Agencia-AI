// Nombres de la bitácora contra una base sin la migración 197: cae al equipo vigente y la transacción del request sigue sana.
import { describe, expect, it } from "vitest";
import { AbortAwareFakeSession } from "../../db/tests/support/aborting-fake-session.ts";
import { PostgresRestaurantesRepository } from "../src/postgres-repository.ts";

describe("listActoresAuditoria sin la 197", () => {
  it("resuelve con core.list_org_members y deja utilizable la sesión", async () => {
    const db = new AbortAwareFakeSession([
      {
        match: /auditoria_actores/,
        respond: () => Object.assign(new Error("function restaurantes.auditoria_actores(uuid, uuid[]) does not exist"), { code: "42883" }),
      },
      { match: /list_org_members/, respond: () => [{ user_id: "u1", full_name: " Ana " }] },
      { match: /select 1/, respond: () => [{ ok: 1 }] },
    ]);
    expect(await new PostgresRestaurantesRepository(db).listActoresAuditoria("org", ["u1", "u2"])).toEqual([{ userId: "u1", nombre: "Ana", correoEnmascarado: null, relacion: "equipo" }]);
    expect((await db.query("select 1")).rows).toHaveLength(1);
  });
});
