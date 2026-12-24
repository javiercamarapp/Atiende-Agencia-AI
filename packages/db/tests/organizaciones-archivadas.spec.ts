// Migraciones 0109 a 0112: una organizacion archivada (core.organization.archived_at) no llega a la sesion ni a los listados de plataforma.
// El SQL se ejecuta contra Postgres real en scripts/verify-organizaciones-archivadas; aqui se prueba el doble en memoria, el contrato del
// adaptador Postgres (sin consulta ni columna nueva: la base sin migrar no cambia) y que el gate aplica los
// archivos reales de la 0111 y la 0112.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { InMemoryCoreRepository } from "../src/in-memory-core-repository.ts";
import { PostgresCoreRepository } from "../src/postgres-core-repository.ts";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";

const RAIZ = path.resolve(__dirname, "../../..");
const SA = "00000000-0000-4000-8000-000000000001";
const STAFF = "00000000-0000-4000-8000-000000000002";
const ARCHIVADA = { id: "org-demo", slug: "demo-restaurantes", name: "Demo", vertical: "restaurantes", status: "suspended", archivedAt: "2026-12-24T00:00:00.000Z" } as const;

function repoConArchivada(archivedAt: string | null = ARCHIVADA.archivedAt): InMemoryCoreRepository {
  const repo = new InMemoryCoreRepository();
  repo.addPlatformSuperadmin(SA);
  repo.addOrganization({ id: "org-real", slug: "grupo-sandritos", name: "Grupo", vertical: "restaurantes", status: "active" });
  repo.addOrganization({ id: "org-cadena", slug: "demo-cadena", name: "El Tizón Norteño", vertical: "restaurantes", status: "trial" });
  repo.addOrganization({ ...ARCHIVADA, archivedAt });
  for (const organizationId of ["org-real", "org-cadena", "org-demo"]) {
    repo.addMembership({ userId: STAFF, organizationId, platformRole: "owner", verticalRole: "owner", propertyIds: null });
  }
  return repo;
}

describe("InMemoryCoreRepository con una organizacion archivada", () => {
  it("la membresia archivada no llega a la sesion y las demas (incluida demo-cadena) si", async () => {
    expect((await repoConArchivada().findMembershipsByUserId(STAFF)).map((m) => m.organizationSlug)).toEqual(["grupo-sandritos", "demo-cadena"]);
  });

  it("no aparece en el listado, el conteo de staff ni la facturacion del superadmin", async () => {
    const repo = repoConArchivada();
    expect((await repo.listAllOrganizationsForSuperadmin(SA)).map((o) => o.id)).toEqual(["org-real", "org-cadena"]);
    expect([...(await repo.countStaffByOrganizationForSuperadmin(SA)).keys()]).toEqual(["org-real", "org-cadena"]);
    expect((await repo.listOrganizationBillingForSuperadmin(SA)).map((o) => o.organizationId).sort()).toEqual(["org-cadena", "org-real"]);
  });

  it("suspendida sin archivar conserva el comportamiento de siempre (sigue listada y en la sesion)", async () => {
    const repo = repoConArchivada(null);
    expect((await repo.findMembershipsByUserId(STAFF)).map((m) => m.organizationId)).toEqual(["org-real", "org-cadena", "org-demo"]);
    expect(await repo.listAllOrganizationsForSuperadmin(SA)).toHaveLength(3);
  });
});

describe("PostgresCoreRepository.findMembershipsByUserId", () => {
  it("solo llama a core.find_memberships_by_user_id: el filtro vive en SQL, asi que la base sin migrar no provoca 42703", async () => {
    const session = new AbortAwareFakeSession([{ match: /core\.find_memberships_by_user_id/, respond: () => [] }]);
    await expect(new PostgresCoreRepository(session).findMembershipsByUserId(STAFF)).resolves.toEqual([]);
    expect(session.calls).toHaveLength(1);
    expect(session.calls[0]).not.toContain("archived_at");
  });
});

describe("verify-organizaciones-archivadas (Postgres real en el gate de CI)", () => {
  const leer = (rel: string) => readFileSync(path.join(RAIZ, rel), "utf8");

  it("assertions.sql aplica los archivos REALES de la 0111 y la 0112 (no copias) y existen", () => {
    const sql = leer("scripts/verify-organizaciones-archivadas/assertions.sql");
    const incluidos = new Set([...sql.matchAll(/^\\i (supabase\/migrations\/\S+\.sql)$/gm)].map((m) => m[1]!));
    expect([...incluidos].map((p) => p.replace(/^.*\/\d+_(\d+)_.*$/, "$1")).sort()).toEqual(["0111", "0112"]);
    for (const p of incluidos) expect(leer(p)).not.toBe("");
  });

  it("la 0112 deja en cada CHECK de vertical solo restaurantes y los valores tecnicos", () => {
    const sql = leer("packages/db/migrations/0112_core_solo_restaurantes.sql");
    const listas = [...sql.matchAll(/^\s+\('([a-z_]+)',\s+array\[(.*?)\]\),?$/gm)];
    expect(listas).toHaveLength(13);
    const permitidos = new Set(["restaurantes", "plataforma", "superadmin", "reportes"]);
    for (const [, tabla, valores] of listas) for (const v of valores!.matchAll(/'([^']+)'/g)) expect(permitidos.has(v[1]!), `${tabla}: ${v[1]}`).toBe(true);
  });

  it("el gate descubre la carpeta: trae los tres archivos que exige run-gate.mjs", () => {
    for (const f of ["bootstrap.sql", "post-migrations.sql", "assertions.sql"]) expect(leer(`scripts/verify-organizaciones-archivadas/${f}`)).not.toBe("");
  });
});
