// 113 (logo por sucursal): la lista de sucursales lee `branch_detail.logo_url`. Contra la base SIN migrar la columna no existe (42703) y la
// consulta corre dentro de la transaccion del request: el respaldo debe ir con SAVEPOINT (si no, la transaccion queda abortada, 25P02) y devolver
// las sucursales sin logo (null), no un 500. Con la base migrada el logo viaja tal cual.
import { describe, expect, it } from "vitest";
import { PostgresRestaurantesRepository } from "../src/postgres-repository.ts";
import { InMemoryRestaurantesRepository } from "../src/in-memory-repository.ts";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";

const fila = { property_id: "p1", name: "Centro", slug: "centro", address: null };

function columnaInexistente(): Error & { code: string } {
  const err = new Error('column bd.logo_url does not exist') as Error & { code: string };
  err.code = "42703";
  return err;
}

describe("listBranchesForOrganization con logo (113)", () => {
  it("base migrada: devuelve el logo de cada sucursal", async () => {
    const session = new AbortAwareFakeSession([{ match: /bd\.logo_url/, respond: () => [{ ...fila, logo_url: "https://cdn.test/centro.png" }] }]);
    const repo = new PostgresRestaurantesRepository(session);
    expect(await repo.listBranchesForOrganization("org-1")).toEqual([{ propertyId: "p1", name: "Centro", slug: "centro", address: null, logoUrl: "https://cdn.test/centro.png" }]);
  });

  it("base sin migrar (42703): cae al SELECT anterior tras ROLLBACK TO SAVEPOINT y devuelve logo null", async () => {
    const session = new AbortAwareFakeSession([
      { match: /bd\.logo_url/, respond: () => columnaInexistente() },
      { match: /from core\.property p/, respond: () => [fila] },
    ]);
    const repo = new PostgresRestaurantesRepository(session);
    expect(await repo.listBranchesForOrganization("org-1")).toEqual([{ propertyId: "p1", name: "Centro", slug: "centro", address: null, logoUrl: null }]);
    expect(session.calls.some((c) => c.startsWith("rollback to savepoint"))).toBe(true);
  });

  it("el repositorio en memoria expone el logo sembrado y null si no hay", async () => {
    const repo = new InMemoryRestaurantesRepository();
    repo.seedBranch({ propertyId: "p1", organizationId: "org-1", name: "Centro", slug: "centro", status: "active", phone: null, address: null, lat: null, lng: null, logoUrl: "https://cdn.test/c.png" });
    repo.seedBranch({ propertyId: "p2", organizationId: "org-1", name: "Norte", slug: "norte", status: "active", phone: null, address: null, lat: null, lng: null });
    expect((await repo.listBranchesForOrganization("org-1")).map((b) => b.logoUrl)).toEqual(["https://cdn.test/c.png", null]);
  });
});
