// Cobro e indicaciones del pedido (migración 196), marcas listo/salió y degradación contra la base sin migrar dentro de la MISMA transacción.
import { describe, expect, it } from "vitest";
import { cobroDePedido, cobroDesdeNotas, indicacionesDeEntrega } from "../src/cobro-entrega.ts";
import { mensajeGrupoRepartidores } from "../src/reparto/mensaje-grupo.ts";
import { PostgresRestaurantesRepository } from "../src/postgres-repository.ts";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";

const ORG = "00000000-0000-0000-0000-0000000000a1";
const PEDIDO = "00000000-0000-0000-0000-0000000000c1";
function pgError(code: string): Error & { code: string } {
  return Object.assign(new Error(code === "42883" ? "function restaurantes.x() does not exist" : `sqlstate ${code}`), { code });
}
const FILA = { id: PEDIDO, organization_id: ORG, property_id: "p", total: "180.00", status: "en_camino", items: [], source: "whatsapp", notes: null, payment_method: "efectivo", created_at: "2026-12-24T18:00:00Z" };

/** Guarda el SQL completo de cada consulta (el doble solo guarda la primera línea). */
class Sesion extends AbortAwareFakeSession {
  readonly sql: string[] = [];
  override async query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> {
    this.sql.push(sql);
    return super.query<T>(sql, params);
  }
}

describe("cobroDesdeNotas e indicacionesDeEntrega", () => {
  it("lee las líneas que escribe el servidor y no las que el cliente imita", () => {
    expect(cobroDesdeNotas("Canal: domicilio.\nPaga con: $500.00 (cambio: $320.00).\nIndicaciones de acceso: timbre del depto 6.")).toEqual({ pagaCon: 500, indicaciones: "timbre del depto 6" });
    expect(cobroDesdeNotas("Cliente dice: Paga con: $9.00")).toEqual({ pagaCon: null, indicaciones: null });
    expect(cobroDesdeNotas(null)).toEqual({ pagaCon: null, indicaciones: null });
  });
  it("junta indicaciones y referencias en una línea de 240; para recoger no hay", () => {
    expect(indicacionesDeEntrega({ canal: "domicilio", indicacionesAcceso: "Avisar al llegar", accessNotes: "Portón\nverde" })).toBe("Avisar al llegar. Portón verde");
    expect(indicacionesDeEntrega({ canal: "domicilio", indicacionesAcceso: "Portón verde", accessNotes: "portón verde" })).toBe("Portón verde");
    expect(indicacionesDeEntrega({ canal: "domicilio", accessNotes: "x".repeat(400) })).toHaveLength(240);
    expect(indicacionesDeEntrega({ canal: "recoger", indicacionesAcceso: "Portón verde" })).toBeNull();
  });
});

describe("cobroDePedido", () => {
  const info = { orderId: PEDIDO, pagoTransferenciaEstado: null, pagaCon: null, indicacionesEntrega: null, listoAt: null, salioAt: null } as const;
  it("transferencia: verificada no se cobra; en cualquier otro estado no afirma un monto", () => {
    const o = { paymentMethod: "transferencia" as const, total: 180, notes: null };
    expect(cobroDePedido(o, { ...info, pagoTransferenciaEstado: "verificado" }).porCobrar).toBe(0);
    for (const e of ["pendiente", "por_verificar", "no_llego"] as const) expect(cobroDePedido(o, { ...info, pagoTransferenciaEstado: e })).toMatchObject({ porCobrar: null, pagoTransferenciaEstado: e });
  });
  it("si el pedido cambió a tarjeta ya no hay «paga con» ni estado de transferencia", () => {
    expect(cobroDePedido({ paymentMethod: "tarjeta", total: 180, notes: null }, { ...info, pagaCon: 500, pagoTransferenciaEstado: "pendiente" })).toMatchObject({ porCobrar: 180, pagaCon: null, cambio: null, pagoTransferenciaEstado: null });
  });
});

describe("mensaje al grupo: estado real de la transferencia", () => {
  const base = { marca: "Terranorte", folio: 1, colonia: "Centro", referencia: null, formaPago: "transferencia", total: 250, pagaCon: null, costoEnvio: null, clienteNombre: null, clienteDireccion: null };
  it.each([
    ["verificado", "Pagado por transferencia: no cobrar"],
    ["por_verificar", "El cliente dice que ya pagó"],
    ["no_llego", "no ha llegado: pregunta al restaurante"],
    ["pendiente", "Transferencia por confirmar: $250"],
    [null, "Transferencia por confirmar: $250"],
  ])("%s", (estado, texto) => {
    expect(mensajeGrupoRepartidores({ ...base, pagoTransferenciaEstado: estado })).toContain(texto);
  });
});

describe("repositorio Postgres", () => {
  it("el cambio de estado fija salio_at y listo_at en la misma sentencia", async () => {
    const s = new Sesion([{ match: /update restaurantes\.orders/, respond: () => [FILA] }]);
    expect((await new PostgresRestaurantesRepository(s).updateOrderStatus(ORG, PEDIDO, "preparando", "en_camino"))?.status).toBe("en_camino");
    const sql = s.sql.find((c) => c.includes("update restaurantes.orders"))!;
    expect(sql).toMatch(/salio_at = case when \$3 = 'en_camino' then now\(\)/);
    expect(sql).toMatch(/listo_at = case when \$3 = 'listo_para_recoger' then coalesce\(listo_at, now\(\)\)/);
  });
  it("base sin las columnas (42703): el cambio de estado se guarda igual y la transacción sigue viva", async () => {
    let n = 0;
    const s = new Sesion([
      { match: /update restaurantes\.orders/, respond: () => (n++ === 0 ? pgError("42703") : [FILA]) },
      { match: /select 1/, respond: () => [{ uno: 1 }] },
    ]);
    const repo = new PostgresRestaurantesRepository(s);
    expect((await repo.updateAssignedOrderStatus(ORG, "r", PEDIDO, "preparando", "en_camino", null))?.id).toBe(PEDIDO);
    expect(s.sql.filter((c) => c.includes("update restaurantes.orders"))[1]).not.toContain("salio_at");
    await expect(s.query("select 1")).resolves.toBeDefined();
  });
  it("sin la 196 el cobro no se guarda, «no llegó» no está disponible, el filtro da vacío y nada aborta la transacción", async () => {
    const s = new Sesion([
      { match: /sistema_pedido_cobro_registrar|pago_transferencia_no_llego|staff_perfil_operativo_leer/, respond: () => pgError("42883") },
      { match: /pago_transferencia_estado/, respond: () => pgError("42703") },
      { match: /select 1/, respond: () => [{ uno: 1 }] },
    ]);
    const repo = new PostgresRestaurantesRepository(s);
    await repo.registrarCobroPedido(ORG, PEDIDO, { pagaCon: 500, indicaciones: "Portón verde" });
    expect(await repo.marcarTransferenciaNoLlego(ORG, PEDIDO)).toEqual({ disponible: false });
    expect(await repo.leerPerfilesOperativos(ORG, [PEDIDO])).toBeNull();
    expect(await repo.listOrderCobroInfo(ORG, [PEDIDO])).toEqual([]);
    expect(await repo.listOrders(ORG, { propertyIds: null, transferenciaPorVerificar: true, limit: 5 })).toEqual({ orders: [], nextCursor: null });
    await expect(s.query("select 1")).resolves.toBeDefined();
  });
});
