// PostgresCoreRepository.consumirRefreshToken con y sin la migracion 0120. La funcion SQL se verifica contra Postgres real en scripts/verify-sesiones-y-alcance/.
import { describe, expect, it } from "vitest";
import { PostgresCoreRepository } from "../src/index.ts";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";

const TOKEN = { jti: "j", userId: "u", expiresAt: "2027-01-01T00:00:00Z", familia: "f" };
const sinFuncion = { match: /consumir_refresh_token/, respond: () => Object.assign(new Error("function core.consumir_refresh_token does not exist"), { code: "42883" }) };

/** `revocados`: respuesta de cada consulta, en orden (primero el token, luego su familia). */
function base(revocados: readonly boolean[]) {
  const escritos: string[] = [];
  let consulta = 0;
  const session = new AbortAwareFakeSession([
    sinFuncion,
    { match: /pg_advisory_xact_lock/, respond: () => [{}] },
    { match: /is_refresh_token_revoked/, respond: () => [{ revoked: revocados[consulta++] ?? false }] },
    { match: /revoke_refresh_token/, respond: () => (escritos.push("revocado"), [{}]) },
  ]);
  return { repo: new PostgresCoreRepository(session), escritos };
}

describe("consumirRefreshToken", () => {
  it("con la 0120 devuelve lo que dice la base; algo desconocido cuenta como repetido", async () => {
    for (const [r, esperado] of [["ok", "ok"], ["reciente", "reciente"], ["repetido", "repetido"], ["otra-cosa", "repetido"]] as const) {
      const repo = new PostgresCoreRepository(new AbortAwareFakeSession([{ match: /consumir_refresh_token/, respond: () => [{ resultado: r }] }]));
      expect(await repo.consumirRefreshToken(TOKEN)).toBe(esperado);
    }
  });

  it("sin la 0120 consulta y revoca como siempre, sin dejar la transacción abortada", async () => {
    const libre = base([]);
    expect(await libre.repo.consumirRefreshToken(TOKEN)).toBe("ok");
    expect(libre.escritos).toEqual(["revocado"]);
    for (const revocado of [[true], [false, true]]) {
      const usado = base(revocado);
      expect(await usado.repo.consumirRefreshToken(TOKEN)).toBe("repetido");
      expect(usado.escritos).toEqual([]);
    }
  });
});
