// El POS nunca se llama con una transaccion abierta, y una comanda de la que no se sabe si entro no se repite: la revisa una persona. Con el store en memoria y un
// `abrirUnidad` que sabe si hay una unidad abierta; la version contra Postgres real esta en apps/api/tests/restaurantes-comanda-sin-transaccion-pg-real.spec.ts.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MapaProductoCodigo } from "../src/softrestaurant/catalog-map.ts";
import { InMemoryComandaOutboxStore } from "../src/softrestaurant/outbox-memory-store.ts";
import {
  PRESUPUESTO_DRENAJE_MS,
  cortarComandaDePedidoCancelado,
  crearAlertaCapturaManual,
  crearResolverSucursalPos,
  drenarComandas,
  encolarComandaParaPedido,
  enviarComandaEncolada,
  type AbrirUnidadComanda,
  type DepsComandaPos,
} from "../src/softrestaurant/outbox-service.ts";
import type { ComandaInput, ComandaResultado, SoftRestaurantPort } from "../src/softrestaurant/types.ts";

const ORG = randomUUID();
const PROP = randomUUID();
const PRODUCTO = randomUUID();

function montar(crearComanda: (input: ComandaInput) => Promise<ComandaResultado>) {
  let reloj = Date.parse("2026-12-27T18:00:00.000Z");
  const ahora = () => new Date(reloj);
  const store = new InMemoryComandaOutboxStore({ ahora });
  store.ponerModo(ORG, "activo");
  const alertar = vi.fn(async () => undefined);
  const estado = { abiertas: 0, abiertasAlLlamar: [] as number[], llaves: [] as string[] };
  const port = {
    nombre: "prueba",
    esReal: true,
    crearComanda: (input: ComandaInput) => {
      estado.abiertasAlLlamar.push(estado.abiertas);
      estado.llaves.push(input.idempotencyKey);
      return crearComanda(input);
    },
  } as unknown as SoftRestaurantPort;
  const abrirUnidad: AbrirUnidadComanda = async (fn) => {
    estado.abiertas += 1;
    try {
      return await fn({ store, alertar });
    } finally {
      estado.abiertas -= 1;
    }
  };
  const envio = { port, abrirUnidad, ahora, politica: { maxIntentos: 3, baseMs: 30_000, maxMs: 900_000, leaseMs: 120_000 } };
  const deps: DepsComandaPos = { ...envio, store, resolverCodigos: new MapaProductoCodigo([{ productId: PRODUCTO, codigo: "C-1" }]), resolverSucursal: crearResolverSucursalPos({ [PROP]: "T1" }) };
  const pedido = () => ({ order: { id: randomUUID(), organizationId: ORG, propertyId: PROP, customerName: "Ana", customerPhone: "9990001111", customerAddress: null, notes: null, paymentMethod: "efectivo" as const, branch: null, items: [{ id: PRODUCTO, name: "Taco", quantity: 2, price: 20 }] as never } });
  const encolar = async () => (await encolarComandaParaPedido(deps, { ...pedido(), envioEnLinea: false })).fila!;
  return { store, port, envio, deps, alertar, estado, pedido, encolar, avanzar: (ms: number) => (reloj += ms) };
}
const creada = (folio = "T1-1"): ComandaResultado => ({ status: "creada", folio, duplicada: false, impresaEnCocina: true });
let errores: string[];
beforeEach(() => {
  errores = [];
  vi.spyOn(console, "error").mockImplementation((...a) => void errores.push(a.map(String).join(" ")));
});

describe("el POS se llama sin transaccion", () => {
  it("en linea y en el despachador: ninguna unidad abierta en el momento de la llamada", async () => {
    const t = montar(async () => creada());
    expect((await encolarComandaParaPedido(t.deps, t.pedido())).agente).toMatchObject({ estado: "confirmada", folio: "T1-1" });
    await t.encolar();
    expect(await drenarComandas(t.envio)).toMatchObject({ reclamadas: 1, confirmadas: 1 });
    expect(t.estado.abiertasAlLlamar).toEqual([0, 0]);
  });

  it("NEGATIVO: sin tramos propios (el llamador sigue en su transaccion) la comanda solo se encola", async () => {
    const t = montar(async () => creada());
    const r = await encolarComandaParaPedido({ ...t.deps, abrirUnidad: undefined }, t.pedido());
    expect(r).toMatchObject({ modo: "activo", fila: { estado: "pendiente" }, agente: { estado: "pendiente_de_confirmar", folio: null } });
    expect(t.estado.llaves).toEqual([]);
  });

  it("NEGATIVO: si no se puede soltar la conexion para reclamar, no se llama al POS y la comanda sigue pendiente", async () => {
    const t = montar(async () => creada());
    const fila = await t.encolar();
    const r = await enviarComandaEncolada({ ...t.envio, abrirUnidad: async () => Promise.reject(new Error("transaccion abierta")) }, fila);
    expect(r.agente).toMatchObject({ estado: "pendiente_de_confirmar", folio: null });
    expect(t.estado.llaves).toEqual([]);
    expect(t.store.fila(fila.id)).toMatchObject({ estado: "pendiente", intentos: 0 });
  });
});

describe("dos procesos a la vez", () => {
  it("el turno y tres despachadores sobre la misma comanda: una sola llamada al POS", async () => {
    const t = montar(async () => (await new Promise((r) => setTimeout(r, 20)), creada()));
    const fila = await t.encolar();
    await Promise.all([enviarComandaEncolada(t.envio, fila), drenarComandas(t.envio), drenarComandas(t.envio), drenarComandas(t.envio)]);
    expect(t.estado.llaves).toHaveLength(1);
    expect(t.store.fila(fila.id)).toMatchObject({ estado: "confirmada", intentos: 1 });
  });

  it("quien no es el dueno del reclamo no puede cerrar el intento", async () => {
    const t = montar(async () => creada());
    const fila = await t.encolar();
    const mia = await t.store.reclamarPorId(fila.id, new Date("2026-12-27T18:00:00.000Z"), 120_000);
    const decision = { estado: "confirmada", folio: "T1-9", ultimoError: null, proximoIntentoEn: null, alertarCapturaManual: false } as const;
    expect(await t.store.completar(fila.id, randomUUID(), decision)).toBe(false);
    expect(t.store.fila(fila.id)?.estado).toBe("enviada");
    expect(await t.store.completar(fila.id, mia!.reclamo, decision)).toBe(true);
  });

  it("la respuesta llega cuando ya vencio y una persona la capturo: no pisa la captura, y el folio queda en la bitacora", async () => {
    let contestar!: (r: ComandaResultado) => void;
    const t = montar(() => new Promise((r) => (contestar = r)));
    const fila = await t.encolar();
    const enVuelo = enviarComandaEncolada({ ...t.envio, timeoutInlineMs: 5_000 }, fila);
    await vi.waitFor(() => expect(t.estado.llaves).toHaveLength(1));
    t.avanzar(121_000);
    await drenarComandas(t.envio);
    await t.store.marcarCapturada(ORG, fila.id, randomUUID(), "folio 77");
    contestar(creada("T1-77"));
    expect((await enVuelo).agente.folio).toBeNull();
    expect(t.store.fila(fila.id)).toMatchObject({ estado: "capturada_manual", notaCaptura: "folio 77" });
    expect(errores.some((e) => e.includes("T1-77"))).toBe(true);
  });
});

describe("el proceso muere a la mitad", () => {
  it("el POS la creo pero no se pudo guardar: queda por confirmar, con un aviso, y no se manda otra vez", async () => {
    const t = montar(async () => creada());
    const fila = await t.encolar();
    let unidad = 0;
    const cortado: AbrirUnidadComanda = async (fn) => ((unidad += 1) === 2 ? Promise.reject(new Error("se cayo la base")) : t.envio.abrirUnidad(fn));
    expect((await enviarComandaEncolada({ ...t.envio, abrirUnidad: cortado }, fila)).agente.folio).toBeNull();
    expect(t.store.fila(fila.id)?.estado).toBe("enviada");
    expect(await drenarComandas(t.envio)).toMatchObject({ reclamadas: 0, capturaManual: 0 });
    t.avanzar(121_000);
    expect(await drenarComandas(t.envio)).toMatchObject({ reclamadas: 0, capturaManual: 1 });
    t.avanzar(24 * 3_600_000);
    await drenarComandas(t.envio);
    expect(t.estado.llaves).toHaveLength(1);
    expect(t.alertar).toHaveBeenCalledTimes(1);
    expect(t.store.fila(fila.id)).toMatchObject({ estado: "captura_manual", ultimoError: "por_confirmar:sin_respuesta" });
  });

  it("el despachador toma de una en una: si muere, solo la que iba en vuelo queda en duda", async () => {
    const t = montar(() => new Promise(() => undefined));
    for (let i = 0; i < 3; i += 1) await t.encolar();
    void drenarComandas({ ...t.envio, timeoutInlineMs: 60_000 });
    await vi.waitFor(() => expect(t.estado.llaves).toHaveLength(1));
    expect(t.store.todas().map((f) => f.estado).sort()).toEqual(["enviada", "pendiente", "pendiente"]);
  });

  it("el despachador deja de tomar comandas antes de que lo maten", async () => {
    const reloj = vi.spyOn(Date, "now");
    let t0 = 0;
    reloj.mockImplementation(() => t0);
    const t = montar(async () => ((t0 += PRESUPUESTO_DRENAJE_MS), creada()));
    for (let i = 0; i < 3; i += 1) await t.encolar();
    expect(await drenarComandas(t.envio)).toMatchObject({ reclamadas: 1, confirmadas: 1 });
    reloj.mockRestore();
  });
});

describe("una comanda por confirmar", () => {
  it("cancelar el pedido no la da por no enviada: alguien debe buscarla en el POS", async () => {
    const t = montar(() => new Promise(() => undefined));
    const r = await encolarComandaParaPedido({ ...t.deps, timeoutInlineMs: 5 }, t.pedido());
    expect(r.fila).toMatchObject({ estado: "captura_manual", ultimoError: "por_confirmar:tiempo_agotado" });
    expect(await cortarComandaDePedidoCancelado(t.store, ORG, { id: r.fila!.orderId, propertyId: PROP }, randomUUID())).toEqual({ cortadas: 0 });
    expect(t.store.fila(r.fila!.id)?.estado).toBe("captura_manual");
  });

  it("el aviso pide buscarla en el punto de venta antes de capturarla; el de un rechazo sigue igual", async () => {
    const mensajes: string[] = [];
    const repo = { runWithRowSavepoint: (fn: () => Promise<unknown>) => fn(), createStaffOrderNotification: async (...a: string[]) => mensajes.push(a[4]!) } as never;
    const t = montar(async () => creada());
    const fila = await t.encolar();
    await crearAlertaCapturaManual(repo)({ ...fila, estado: "captura_manual", ultimoError: "por_confirmar:sin_respuesta" }, "por_confirmar:sin_respuesta");
    await crearAlertaCapturaManual(repo)({ ...fila, estado: "captura_manual", ultimoError: "rechazada:otro" }, "rechazada:otro");
    expect(mensajes[0]).toMatch(/pudo haber llegado.*antes de capturarla/);
    expect(mensajes[1]).toMatch(/no llego.*captura manual requerida/);
  });
});
