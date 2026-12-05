// `PostgresCoreRepository.reiniciarCuentaAutoservicioSinVerificar` (migración 0111): con la función presente devuelve lo
// que diga; contra la base sin migrar (SQLSTATE 42883) devuelve `false` (no disponible aún) sin dejar la transacción
// abortada -- nunca un 500.
import { describe, expect, it } from "vitest";
import { PostgresCoreRepository } from "../src/postgres-core-repository.ts";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";

const STAFF_ID = "00000000-0000-0000-0000-0000000000c1";

describe("PostgresCoreRepository.reiniciarCuentaAutoservicioSinVerificar", () => {
  it.each([true, false])("función presente: devuelve %s", async (valor) => {
    const session = new AbortAwareFakeSession([{ match: /core\.reset_unverified_self_registered_staff/, respond: () => [{ reiniciada: valor }] }]);
    await expect(new PostgresCoreRepository(session).reiniciarCuentaAutoservicioSinVerificar(STAFF_ID)).resolves.toBe(valor);
  });

  it("base sin migrar (42883): false y la transacción queda utilizable para la consulta siguiente", async () => {
    const session = new AbortAwareFakeSession([
      {
        match: /core\.reset_unverified_self_registered_staff/,
        respond: () => Object.assign(new Error("function core.reset_unverified_self_registered_staff(uuid) does not exist"), { code: "42883" }),
      },
      { match: /select 1/, respond: () => [{ ok: 1 }] },
    ]);
    const repo = new PostgresCoreRepository(session);
    await expect(repo.reiniciarCuentaAutoservicioSinVerificar(STAFF_ID)).resolves.toBe(false);
    await expect(session.query("select 1")).resolves.toEqual({ rows: [{ ok: 1 }] });
  });

  it("cualquier otro error se propaga (no se disfraza de «no disponible»)", async () => {
    const session = new AbortAwareFakeSession([
      {
        match: /core\.reset_unverified_self_registered_staff/,
        respond: () => Object.assign(new Error("permission denied"), { code: "42501" }),
      },
    ]);
    await expect(new PostgresCoreRepository(session).reiniciarCuentaAutoservicioSinVerificar(STAFF_ID)).rejects.toMatchObject({ code: "42501" });
  });
});
