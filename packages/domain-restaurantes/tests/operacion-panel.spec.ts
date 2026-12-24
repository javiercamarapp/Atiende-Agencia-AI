// Panel del operador: reglas puras (tarjeta, acciones, turno, corte), base sin migrar y permiso del cliente en los avisos.
import { describe, expect, it } from "vitest";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";
import {
  InMemoryRestaurantesRepository, PostgresOperacionPanelRepository, accionesDe, calcularTurno, canalDeTurno, corteDeTurno, entregaDe, huellaDeCaptura, instanteLocal, llaveGuardada, notifyCustomerOnOrderStatusChangeCore,
  semaforoDe, sinAviso, tarjetaDe,
} from "../src/index.ts";
import type { FilaOperacion, Order } from "../src/index.ts";
import { esquemaEntregaChofer, esquemaOperacionHoy } from "../src/operacion/index.ts";
import type { CrearPedidoOperadorEntrada } from "../src/operacion/index.ts";

const T0 = Date.parse("2026-12-24T18:00:00.000Z");
const min = (n: number): string => new Date(T0 + n * 60_000).toISOString();
const ID = "3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b";
const LUIS = "7a1d9e02-8c3b-4f55-a1b2-0d9e8f7a6b5c";

function fila(x: Partial<FilaOperacion> = {}): FilaOperacion {
  return {
    id: ID, propertyId: "p", numero: 145, estado: "pending", canal: "domicilio", source: "whatsapp", canalCaptura: null, clienteNombre: "Ana", direccion: "Calle 1", colonia: null, indicaciones: null,
    items: [{ id: "i", name: "Tacos", price: 100, quantity: 2, tortilla: "maiz" }], total: 200, creadoEn: min(0), aceptadoEn: null, listoAt: null, salioAt: null, entregadoEn: null, etaAt: null,
    repartidorId: null, formaPago: null, pagaCon: null, cobradoMonto: null, avisoWhatsapp: null, avisoEnCamino: null, motivoCancelacion: null, ...x,
  };
}
const TODO = { despachar: true, cancelar: true };
const CAJERO = { despachar: false, cancelar: false };

describe("tarjeta", () => {
  it("el cajero acepta y marca listo; salir, entregar en mostrador y cancelar son del encargado", () => {
    expect(accionesDe(fila(), CAJERO)).toEqual(["aceptar"]);
    expect(accionesDe(fila({ estado: "preparando" }), CAJERO)).toEqual(["listo"]);
    expect(accionesDe(fila({ estado: "preparando", listoAt: min(5) }), CAJERO)).toEqual([]);
    expect(accionesDe(fila({ estado: "preparando", listoAt: min(5) }), TODO)).toEqual(["salio", "cancelar"]);
    expect(accionesDe(fila({ estado: "listo_para_recoger", canal: "recoger" }), CAJERO)).toEqual([]);
    expect(accionesDe(fila({ estado: "listo_para_recoger", canal: "recoger" }), TODO)).toEqual(["entregar", "cancelar"]);
    expect(accionesDe(fila({ estado: "en_camino" }), TODO)).toEqual([]);
  });

  it("los minutos de un pedido en camino cuentan desde que salió, y el color es el mismo que pinta la pantalla", () => {
    const t = tarjetaDe(fila({ estado: "en_camino", salioAt: min(40) }), T0 + 60 * 60_000, TODO);
    expect([t.minutos, t.semaforo]).toEqual([20, "verde"]);
    expect([4, 6].map((m) => semaforoDe("pending", "domicilio", m))).toEqual(["amarillo", "rojo"]);
    expect([44, 46, 66].map((m) => semaforoDe("preparando", "domicilio", m))).toEqual(["verde", "amarillo", "rojo"]);
    expect([24, 25, 36].map((m) => semaforoDe("preparando", "recoger", m))).toEqual(["verde", "amarillo", "rojo"]);
    expect([89, 90].map((m) => semaforoDe("en_camino", "domicilio", m))).toEqual(["amarillo", "rojo"]);
  });

  it("«sin aviso» solo en lo que capturó el personal sin permiso o cuando el aviso de salida se omitió", () => {
    expect(sinAviso(fila())).toBe(false);
    expect(sinAviso(fila({ canalCaptura: "llamada", avisoWhatsapp: false }))).toBe(true);
    expect(sinAviso(fila({ canalCaptura: "llamada", avisoWhatsapp: true }))).toBe(false);
    expect(sinAviso(fila({ avisoEnCamino: "omitido_falta_plantilla" }))).toBe(true);
  });

  it("la entrega recién marcada dice hasta cuándo se puede deshacer; la colonia no se repite si ya va en la dirección", () => {
    const e = entregaDe(fila({ estado: "entregado", entregadoEn: min(30), direccion: "Calle 1, Centro", colonia: "Centro" }), T0 + 30 * 60_000 + 10_000);
    expect(e).toMatchObject({ estado: "entregado", puedeDeshacerHasta: min(31), direccion: { texto: "Calle 1, Centro", colonia: null } });
    expect(entregaDe(fila({ estado: "entregado", entregadoEn: min(30) }), T0 + 32 * 60_000).puedeDeshacerHasta).toBeNull();
    expect(entregaDe(fila({ estado: "preparando" }), T0).estado).toBe("por_salir");
    expect(esquemaEntregaChofer.validar(e).ok).toBe(true);
  });
});

describe("turno", () => {
  const o = { desde: new Date(min(-60)), hasta: new Date(min(600)), ahoraMs: T0 + 200 * 60_000, nombres: new Map([[LUIS, "Luis"]]) };

  it("cuenta ventas sin cancelados, a tiempo por canal, efectivo por repartidor y alertas", () => {
    const h = calcularTurno(
      {
        completa: true,
        filas: [
          fila({ estado: "entregado", salioAt: min(30), entregadoEn: min(60), repartidorId: LUIS, formaPago: "efectivo", cobradoMonto: 150 }),
          fila({ estado: "entregado", salioAt: min(30), entregadoEn: min(80), repartidorId: LUIS, formaPago: "efectivo" }),
          fila({ estado: "entregado", salioAt: null, entregadoEn: min(20), repartidorId: LUIS, formaPago: "tarjeta" }),
          fila({ estado: "listo_para_recoger", canal: "recoger", listoAt: min(20), source: "admin", canalCaptura: "mostrador" }),
          fila({ estado: "cancelado", motivoCancelacion: "cliente_cancelo" }),
          fila({ estado: "pending", creadoEn: min(190), source: "voice" }),
          fila({ estado: "en_camino", salioAt: min(100) }),
          fila({ estado: "por_aprobar", total: 9999 }),
        ],
      },
      o,
    );
    expect(esquemaOperacionHoy.validar(h).ok).toBe(true);
    expect(h).toMatchObject({
      pedidos: { total: 7 }, ventas: 1200, ticketPromedio: 200, puntuales: { pct: 75, evaluados: 4 },
      tiempos: { preparacionMinProm: 20, entregaMinProm: 40, entregaMinP90: 50, sinDato: 1 },
      cancelados: { total: 1, porMotivo: { cliente_cancelo: 1 } }, porCanal: { whatsapp: 5, mostrador: 1, voz: 1 },
      efectivoPorChofer: { disponible: true, choferes: [{ nombre: "Luis", entregas: 3, efectivoPorEntregar: 350 }] },
    });
    expect(h.alertas).toMatchObject({ sinAceptar: [{ minutos: 10 }], enCaminoMas90: [{ minutos: 100 }] });
  });

  it("sin pedidos no inventa porcentajes; con la base sin actualizar no afirma efectivo", () => {
    expect(calcularTurno({ completa: false, filas: [] }, o)).toMatchObject({ puntuales: { pct: null }, tiempos: { entregaMinProm: null }, efectivoPorChofer: { disponible: false } });
  });

  it("lo capturado por WhatsApp a mano suma a WhatsApp", () => {
    expect(canalDeTurno({ source: "admin", canalCaptura: "whatsapp_manual" })).toBe("whatsapp");
    expect(canalDeTurno({ source: "admin", canalCaptura: "llamada" })).toBe("llamada");
  });

  const HORARIO = [{ dias: [0, 1, 2, 3, 4, 5, 6], abre: "12:00", cierra: "16:00" }, { dias: [0, 1, 2, 3, 4, 5, 6], abre: "18:00", cierra: "01:00" }];
  const corte = (turno: "actual" | "dia", ahora: string, horario: typeof HORARIO | null = HORARIO) => {
    const c = corteDeTurno(turno, new Date(ahora), "America/Merida", horario);
    return [c.desde.toISOString(), c.hasta.toISOString()];
  };
  it("a las 00:30 sigue siendo el turno de la noche anterior; el día va de corte a corte en la hora de la sucursal", () => {
    expect(corte("actual", "2026-12-25T06:30:00Z")).toEqual(["2026-12-25T00:00:00.000Z", "2026-12-25T07:00:00.000Z"]);
    expect(corte("dia", "2026-12-25T06:30:00Z")).toEqual(["2026-12-24T07:00:00.000Z", "2026-12-25T07:00:00.000Z"]);
    expect(corte("actual", "2026-12-24T19:00:00Z")).toEqual(["2026-12-24T18:00:00.000Z", "2026-12-24T22:00:00.000Z"]);
    // Antes de abrir no hay turno: se muestra el dia.
    expect(corte("actual", "2026-12-24T16:00:00Z")).toEqual(corte("dia", "2026-12-24T16:00:00Z"));
    expect(corte("actual", "2026-12-24T19:00:00Z", null)).toEqual(["2026-12-24T06:00:00.000Z", "2026-12-25T06:00:00.000Z"]);
  });
  it("la hora local respeta el cambio de horario de la zona", () => {
    expect(instanteLocal("2026-07-01", 0, "America/New_York").toISOString()).toBe("2026-07-01T04:00:00.000Z");
    expect(instanteLocal("2026-12-01", 0, "America/New_York").toISOString()).toBe("2026-12-01T05:00:00.000Z");
  });
});

describe("huella y llave de captura", () => {
  const base: CrearPedidoOperadorEntrada = {
    propertyId: ID, canalCaptura: "llamada", canal: "recoger", cliente: { telefono: "+529990000000", nombre: "Ana" }, items: [{ productId: LUIS, cantidad: 1 }], pago: { forma: "efectivo" },
    consentimientoWhatsapp: { otorgado: false, via: "verbal_llamada" },
  };
  it("no depende del orden de las claves ni de insistir en un repetido; sí de lo que se pidió", () => {
    const { propertyId, ...resto } = base;
    expect(huellaDeCaptura({ ...resto, propertyId, forzarDuplicado: true })).toBe(huellaDeCaptura(base));
    expect(huellaDeCaptura({ ...base, items: [{ productId: LUIS, cantidad: 2 }] })).not.toBe(huellaDeCaptura(base));
  });
  it("la llave es de una persona en una sucursal", () => {
    const a = { organizationId: "o", propertyId: "p" };
    expect(llaveGuardada(a, "u1", "k")).not.toBe(llaveGuardada(a, "u2", "k"));
    expect(llaveGuardada(a, "u1", "k")).not.toBe(llaveGuardada({ ...a, propertyId: "p2" }, "u1", "k"));
  });
});

describe("base sin migrar (la transaccion sigue viva tras el intento)", () => {
  const sinColumna = Object.assign(new Error("column o.salio_at does not exist"), { code: "42703" });
  const sinFuncion = Object.assign(new Error("function restaurantes.despachar_pedido(uuid, uuid, uuid, integer) does not exist"), { code: "42883" });

  it("la cola cae a las columnas de siempre y lo dice", async () => {
    const s = new AbortAwareFakeSession([
      { match: /salio_at/, respond: () => sinColumna },
      { match: /restaurantes\.orders/, respond: () => [{ id: ID, property_id: "p", order_number: "7", status: "pending", canal: "recoger", source: "web", customer_name: "Ana", items: [], total: "10.50", inicio: new Date(T0) }] },
    ]);
    const l = await new PostgresOperacionPanelRepository(s).listar({ organizationId: ID, propertyId: ID, desde: new Date(T0), limite: 10 });
    expect(l).toMatchObject({ completa: false, filas: [{ numero: 7, canal: "recoger", total: 10.5, salioAt: null }] });
  });

  it("las acciones devuelven null (camino anterior) y la captura dice que falta la migración", async () => {
    const repo = new PostgresOperacionPanelRepository(new AbortAwareFakeSession([{ match: /restaurantes\./, respond: () => sinFuncion }]));
    expect(await repo.despachar(ID, ID, LUIS, 30)).toBeNull();
    expect(await repo.marcarEntrega(ID, ID, LUIS, null)).toBeNull();
    expect(await repo.encolarConEspera(ID, "k", {}, new Date())).toBe(false);
    await expect(
      repo.registrarCaptura({ organizationId: ID, orderId: ID, actorUserId: LUIS, canalCaptura: "llamada", huella: "a".repeat(64), indicaciones: null, pagaCon: null, telefono: "+529990000000", consentimiento: true, via: "verbal_llamada" }),
    ).rejects.toThrow(/198/);
  });

  it("un rechazo de la función se traduce; un error desconocido no se disfraza", async () => {
    const con = (code: string) => new PostgresOperacionPanelRepository(new AbortAwareFakeSession([{ match: /restaurantes\./, respond: () => Object.assign(new Error("x"), { code }) }]));
    await expect(con("P0409").marcarListo(ID, ID)).rejects.toMatchObject({ codigo: "estado_cambio" });
    await expect(con("P0410").deshacerEntrega(ID, ID, LUIS)).rejects.toMatchObject({ codigo: "fuera_de_ventana" });
    await expect(con("XX000").marcarListo(ID, ID)).rejects.toMatchObject({ code: "XX000" });
  });
});

describe("avisos de un pedido capturado por el personal", () => {
  const ORG = "org";
  async function avisar(ctx: Partial<{ avisoWhatsapp: boolean | null; consentimiento: "vigente" | "revocado" | "sin_registro"; requiereConsentimiento: boolean }>) {
    const repo = new InMemoryRestaurantesRepository();
    repo.seedWhatsAppChannel(ORG, "pn");
    repo.configurarAvisoEnCamino(ORG, { activo: true, ventanaAbierta: false, consentimiento: "sin_registro", requiereConsentimiento: true, avisoWhatsapp: null, plantilla: null, ...ctx });
    const order = { id: ID, organizationId: ORG, propertyId: "p", customerPhone: "9990000000", customerName: "Ana", branch: "Norte", total: 10, status: "preparando", items: [], createdAt: min(0) } as unknown as Order;
    repo.seedOrder(order);
    return notifyCustomerOnOrderStatusChangeCore(repo, order);
  }
  it("solo sale con el permiso de ese pedido o uno vigente; una baja gana; lo que entró por el agente no cambia", async () => {
    expect(await avisar({})).toEqual({ enqueued: false, reason: "sin_consentimiento" });
    expect(await avisar({ avisoWhatsapp: false, consentimiento: "vigente" })).toEqual({ enqueued: false, reason: "sin_consentimiento" });
    expect(await avisar({ avisoWhatsapp: true, consentimiento: "revocado" })).toEqual({ enqueued: false, reason: "baja" });
    expect(await avisar({ avisoWhatsapp: true, consentimiento: "vigente" })).toEqual({ enqueued: true });
    expect(await avisar({ requiereConsentimiento: false })).toEqual({ enqueued: true });
  });
});
