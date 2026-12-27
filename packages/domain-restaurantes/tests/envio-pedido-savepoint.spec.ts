// Costo de envio (migracion 115) con el repositorio Postgres sobre una sesion que reproduce el estado ABORTADO real de Postgres: la cotizacion,
// el pedido y el panel corren dentro de UNA transaccion, asi que un 42703/42P01/42883 de la base sin migrar sin SAVEPOINT la dejaria abortada.
import { describe, expect, it } from "vitest";
import { PostgresRestaurantesRepository } from "../src/postgres-repository.ts";
import { RestaurantesConfigUnavailableError } from "../src/repository.ts";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";

const ORG = "00000000-0000-0000-0000-000000000001";
const SUC = "00000000-0000-0000-0000-000000000002";
const PEDIDO = "00000000-0000-0000-0000-000000000003";

function pgError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}
const sinColumna = () => pgError("42703", 'column bd.envio_base does not exist');
const sinFuncion = () => pgError("42883", "function restaurantes.lluvia_cambiar(uuid, uuid, boolean) does not exist");

describe("envio por distancia: repositorio Postgres contra la base sin la 115", () => {
  it("findConfigEnvio devuelve null (no disponible) con ROLLBACK TO SAVEPOINT y la sesion sigue utilizable", async () => {
    const s = new AbortAwareFakeSession([{ match: /envio_base/, respond: sinColumna }, { match: /select 1/, respond: () => [{ ok: 1 }] }]);
    expect(await new PostgresRestaurantesRepository(s).findConfigEnvio(ORG, SUC)).toBeNull();
    expect(s.calls).toContain("rollback to savepoint sp_restaurantes_config_envio");
    await expect(s.query("select 1")).resolves.toEqual({ rows: [{ ok: 1 }] });
  });

  it("guardarTarifaEnvio lanza RestaurantesConfigUnavailableError (503 en la API) sin abortar la transaccion", async () => {
    const s = new AbortAwareFakeSession([{ match: /update restaurantes\.branch_detail/, respond: sinColumna }, { match: /select 1/, respond: () => [{ ok: 1 }] }]);
    await expect(new PostgresRestaurantesRepository(s).guardarTarifaEnvio(ORG, SUC, { base: 40, kmIncluidos: 4, precioKmAdicional: 7, recargoLluvia: 10, kmMaximo: null })).rejects.toBeInstanceOf(RestaurantesConfigUnavailableError);
    await expect(s.query("select 1")).resolves.toEqual({ rows: [{ ok: 1 }] });
  });

  it("cambiarLluvia lanza RestaurantesConfigUnavailableError sin la funcion, sin abortar la transaccion", async () => {
    const s = new AbortAwareFakeSession([{ match: /lluvia_cambiar/, respond: sinFuncion }, { match: /select 1/, respond: () => [{ ok: 1 }] }]);
    await expect(new PostgresRestaurantesRepository(s).cambiarLluvia(ORG, SUC, true)).rejects.toBeInstanceOf(RestaurantesConfigUnavailableError);
    await expect(s.query("select 1")).resolves.toEqual({ rows: [{ ok: 1 }] });
  });

  it("sin la 209 el envio compartido se guarda igual, el desglose sale sin marca y «revisado» se declara no disponible", async () => {
    const s = new AbortAwareFakeSession([
      { match: /sistema_pedido_envio_registrar/, respond: () => [{}] },
      { match: /sistema_pedido_envio_compartir|pedido_envio_revisado/, respond: () => pgError("42883", "function restaurantes.pedido_envio_revisado(uuid, uuid) does not exist") },
      { match: /envio_por_revisar_at/, respond: () => pgError("42703", 'column "envio_por_revisar_at" does not exist') },
      { match: /select id, cargo_envio/, respond: () => [{ id: PEDIDO, cargo_envio: "0.00", envio_distancia_km: "5.40", envio_con_lluvia: false, por_revisar: false }] },
      { match: /select 1/, respond: () => [{ ok: 1 }] },
    ]);
    const repo = new PostgresRestaurantesRepository(s);
    await expect(repo.registrarEnvioPedido(ORG, PEDIDO, { monto: 0, distanciaKm: 5.4, conLluvia: false, compartidoConPedido: SUC })).resolves.toBeUndefined();
    expect(await repo.listOrderEnvioInfo(ORG, [PEDIDO])).toEqual([{ orderId: PEDIDO, monto: 0, distanciaKm: 5.4, conLluvia: false }]);
    await expect(repo.marcarEnvioRevisado(ORG, PEDIDO)).rejects.toBeInstanceOf(RestaurantesConfigUnavailableError);
    await expect(s.query("select 1")).resolves.toEqual({ rows: [{ ok: 1 }] });
  });

  it("registrarEnvioPedido no hace nada sin la funcion y deja la sesion utilizable (el pedido ya creado no se pierde)", async () => {
    const s = new AbortAwareFakeSession([{ match: /sistema_pedido_envio_registrar/, respond: () => pgError("42883", "function does not exist") }, { match: /select 1/, respond: () => [{ ok: 1 }] }]);
    await expect(new PostgresRestaurantesRepository(s).registrarEnvioPedido(ORG, PEDIDO, { monto: 47, distanciaKm: 4.6, conLluvia: false })).resolves.toBeUndefined();
    expect(s.calls).toContain("rollback to savepoint sp_restaurantes_pedido_envio_registrar");
    await expect(s.query("select 1")).resolves.toEqual({ rows: [{ ok: 1 }] });
  });

  it("registrarEnvioPedido tampoco tumba el pedido ante un error inesperado (best-effort)", async () => {
    const s = new AbortAwareFakeSession([{ match: /sistema_pedido_envio_registrar/, respond: () => pgError("22023", "cargo o distancia invalidos") }, { match: /select 1/, respond: () => [{ ok: 1 }] }]);
    await expect(new PostgresRestaurantesRepository(s).registrarEnvioPedido(ORG, PEDIDO, { monto: 47, distanciaKm: 4.6, conLluvia: false })).resolves.toBeUndefined();
    await expect(s.query("select 1")).resolves.toEqual({ rows: [{ ok: 1 }] });
  });

  it("listOrderEnvioInfo devuelve [] sin las columnas", async () => {
    const s = new AbortAwareFakeSession([{ match: /cargo_envio/, respond: () => pgError("42703", "column cargo_envio does not exist") }, { match: /select 1/, respond: () => [{ ok: 1 }] }]);
    expect(await new PostgresRestaurantesRepository(s).listOrderEnvioInfo(ORG, [PEDIDO])).toEqual([]);
    await expect(s.query("select 1")).resolves.toEqual({ rows: [{ ok: 1 }] });
  });
});

describe("envio por distancia: repositorio Postgres con la 115", () => {
  it("lee la tarifa y la lluvia (numeric llega como texto)", async () => {
    const s = new AbortAwareFakeSession([
      {
        match: /envio_base/,
        respond: () => [{ envio_base: "40.00", envio_km_incluidos: "4.00", envio_precio_km_adicional: "7.00", envio_recargo_lluvia: "10.00", envio_km_maximo: null, lloviendo: true, cambiado_at: "2026-12-14T18:00:00.000Z" }],
      },
    ]);
    expect(await new PostgresRestaurantesRepository(s).findConfigEnvio(ORG, SUC)).toEqual({
      tarifa: { base: 40, kmIncluidos: 4, precioKmAdicional: 7, recargoLluvia: 10, kmMaximo: null },
      lloviendo: true,
      lluviaCambiadaAt: "2026-12-14T18:00:00.000Z",
    });
  });

  it("una sucursal sin tarifa (columnas null) devuelve tarifa null y sin lluvia", async () => {
    const s = new AbortAwareFakeSession([{ match: /envio_base/, respond: () => [{ envio_base: null, envio_km_incluidos: null, envio_precio_km_adicional: null, envio_recargo_lluvia: null, envio_km_maximo: null, lloviendo: null, cambiado_at: null }] }]);
    expect(await new PostgresRestaurantesRepository(s).findConfigEnvio(ORG, SUC)).toEqual({ tarifa: null, lloviendo: false, lluviaCambiadaAt: null });
  });

  it("guardarTarifaEnvio devuelve false cuando la RLS no deja escribir (0 filas)", async () => {
    const s = new AbortAwareFakeSession([{ match: /update restaurantes\.branch_detail/, respond: () => [] }]);
    expect(await new PostgresRestaurantesRepository(s).guardarTarifaEnvio(ORG, SUC, null)).toBe(false);
  });

  it("cambiarLluvia devuelve el estado de la funcion y emite un aviso in-app", async () => {
    const emitidos: unknown[][] = [];
    const s = new AbortAwareFakeSession([
      { match: /lluvia_cambiar/, respond: () => [{ r: { lloviendo: true, cambiado_at: "2026-12-14T18:00:00.000Z" } }] },
      {
        match: /emit_notification/,
        respond: () => {
          emitidos.push([]);
          return [{ emit_notification: 1 }];
        },
      },
    ]);
    expect(await new PostgresRestaurantesRepository(s).cambiarLluvia(ORG, SUC, true)).toEqual({ lloviendo: true, cambiadaAt: "2026-12-14T18:00:00.000Z" });
    // El aviso in-app sale una vez por cambio (el evento y la clave los prueba la API con el repositorio en memoria).
    expect(emitidos).toHaveLength(1);
  });
});
