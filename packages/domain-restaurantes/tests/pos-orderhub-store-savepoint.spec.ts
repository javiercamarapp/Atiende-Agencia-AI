// Compatibilidad con la base SIN la migracion 108: el store de OrderHub corre dentro de transacciones compartidas, asi que un
// 42883/42P01 debe resolverse con SAVEPOINT y un vacio honesto, nunca dejando la transaccion abortada (25P02).
import { describe, expect, it, vi } from "vitest";
import { PostgresPosOrderHubStore, vistaDesdeJson } from "../src/softrestaurant/orderhub/store.ts";
import { AbortAwareFakeSession, type FakeSessionHandler } from "./support/aborting-fake-session.ts";

function pgError(code: string): Error & { code: string } {
  return Object.assign(new Error("no existe"), { code });
}

const SIGUIENTE: FakeSessionHandler = { match: /select 1 as siguiente/i, respond: () => [{ ok: true }] };
const ORG = "11111111-1111-4111-8111-111111111111";
const PROP = "22222222-2222-4222-8222-222222222222";

function sinMigrar(): AbortAwareFakeSession {
  return new AbortAwareFakeSession([
    { match: /restaurantes\.pos_orderhub_\w+\(/i, respond: () => pgError("42883") },
    { match: /from restaurantes\.pos_orderhub_/i, respond: () => pgError("42P01") },
    SIGUIENTE,
  ]);
}

async function sigueUsable(s: AbortAwareFakeSession) {
  expect((await s.query<{ ok: boolean }>("select 1 as siguiente")).rows).toEqual([{ ok: true }]);
}

describe("PostgresPosOrderHubStore contra la base SIN migrar", () => {
  it("todas las operaciones devuelven un vacio honesto y la transaccion sigue usable", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const s = sinMigrar();
    const store = new PostgresPosOrderHubStore(s);
    expect(await store.leerSucursal(ORG, PROP)).toEqual({ disponible: false });
    await sigueUsable(s);
    expect(await store.guardarSucursal(ORG, PROP, { branchCode: "MX1", keyXpedidos: "k", tokenCifrado: null, payformEfectivo: 1, payformTarjeta: 2, activa: false })).toEqual({ disponible: false });
    await sigueUsable(s);
    expect(await store.leerSucursalParaSistema(PROP)).toBeNull();
    await sigueUsable(s);
    expect(await store.listarMapa(ORG, PROP)).toEqual({ disponible: false });
    await sigueUsable(s);
    expect(await store.guardarMapa(ORG, PROP, [{ productId: "p", posItemId: 1 }], "manual")).toEqual({ disponible: false });
    await sigueUsable(s);
    expect(await store.leerMapaParaSistema(PROP)).toEqual([]);
    await sigueUsable(s);
    expect(await store.registrarEnvio({ organizationId: ORG, propertyId: PROP, orderId: "o", estado: "aceptado", httpStatus: 200, logId: null, posId: null, detalle: null })).toBe(false);
    await sigueUsable(s);
    expect(await store.listarEnvios(ORG, PROP, { limite: 10 })).toEqual({ disponible: false });
    await sigueUsable(s);
  });

  it("un error que no es de base sin migrar (permiso) se propaga tal cual", async () => {
    const s = new AbortAwareFakeSession([{ match: /pos_orderhub_sucursal_leer/i, respond: () => pgError("42501") }]);
    await expect(new PostgresPosOrderHubStore(s).leerSucursal(ORG, PROP)).rejects.toMatchObject({ code: "42501" });
  });

  it("la vista de la configuracion nunca incluye el sobre ni la llave completa", () => {
    const v = vistaDesdeJson({ property_id: PROP, branch_code: "MX00025", key_xpedidos_terminacion: "0001", tiene_key_xpedidos: true, tiene_token: true, token_rotado_en: null, payform_efectivo: 9, payform_tarjeta: 3, activa: false, updated_at: "2026-12-07T00:00:00Z", token_cifrado: "v1.x.y.z", key_xpedidos: "completa" });
    expect(Object.keys(v!)).not.toContain("tokenCifrado");
    expect(JSON.stringify(v)).not.toContain("v1.x.y.z");
    expect(JSON.stringify(v)).not.toContain("completa");
  });
});
