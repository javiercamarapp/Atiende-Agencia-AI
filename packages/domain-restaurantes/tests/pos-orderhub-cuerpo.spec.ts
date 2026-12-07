// Constructor PURO del cuerpo de «OrderHub · Xpedidos» (POS Xetux). Sin red: solo forma y cifras.
import { describe, expect, it } from "vitest";
import { construirCuerpoXpedidos, idExternoOrderHub } from "../src/softrestaurant/orderhub/cuerpo.ts";
import { construirPayloadComanda, crearResolverSucursalPos } from "../src/softrestaurant/outbox-service.ts";
import { RESOLVER_SIN_CODIGOS } from "../src/softrestaurant/catalog-map.ts";
import type { ComandaInput } from "../src/softrestaurant/types.ts";

const ORG = "11111111-1111-4111-8111-111111111111";
const PROP = "22222222-2222-4222-8222-222222222222";
const PEDIDO = "33333333-3333-4333-8333-333333333333";
const TACO = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AGUA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const AHORA = new Date("2026-09-24T12:10:00.000Z"); // 06:10:00 en Ciudad de Mexico

function comanda(parcial: Partial<ComandaInput> = {}): ComandaInput {
  return {
    idempotencyKey: `sr:${ORG}:${PEDIDO}`,
    sucursal: "T1",
    tipo: "domicilio",
    cliente: { nombre: "Ana Pérez López", telefono: "+52 1 999 123 4567" },
    direccion: { texto: "Calle 60 #123 x 45 y 47", colonia: "Centro", referencias: "Portón negro" },
    formaPago: "efectivo",
    items: [
      { codigo: "", cantidad: 2, modificadores: [], nombre: "Taco al pastor", productId: TACO, precioUnitario: 25, variante: "tortilla:maiz", nota: "Tortilla: maiz" },
      { codigo: "", cantidad: 1, modificadores: [], nombre: "Agua de horchata", productId: AGUA, precioUnitario: 30 },
    ],
    notas: "Sin cebolla",
    pedido: { organizationId: ORG, propertyId: PROP, orderId: PEDIDO, folio: 1045, creadoEn: "2026-09-24T12:09:30.000Z", total: 80 },
    ...parcial,
  };
}

const MAPA = new Map<string, number>([
  [`${TACO}|`, 1001],
  [`${AGUA}|`, 1002],
]);
const resolver = (productId: string, variante: string | null) => MAPA.get(`${productId}|${variante ?? ""}`) ?? MAPA.get(`${productId}|`) ?? null;
const BASE = { keyXpedidos: "llave-de-prueba", payformIds: { efectivo: 9, tarjeta: 3 }, resolverPosId: resolver, ahora: AHORA };

function ok(c: ComandaInput, extra: Partial<Parameters<typeof construirCuerpoXpedidos>[0]> = {}) {
  const r = construirCuerpoXpedidos({ ...BASE, comanda: c, ...extra });
  if (!r.ok) throw new Error(`se esperaba un cuerpo valido, motivo: ${r.motivo}`);
  return r.cuerpo;
}

describe("construirCuerpoXpedidos", () => {
  it("arma el cuerpo completo de un pedido a domicilio en efectivo, en pesos", () => {
    const c = ok(comanda());
    expect(c.keyXpedidos).toBe("llave-de-prueba");
    expect(c.external_order_id).toBe(`ATI-${PEDIDO}`);
    expect(c.ordersCount).toBe(1);
    expect(c.dateSynch).toBe(20260924061000);
    const o = c.orders[0]!;
    expect(o).toMatchObject({
      id: `ATI-${PEDIDO}`,
      shortId: "1045",
      trackingNumber: `ATI-${PEDIDO}`,
      trackingShort: "1045",
      createdAt: "2026-09-24T12:09:30.000Z",
      totalDiscount: 0,
      tip: 0,
      shippingCost: 0,
      payment: { id: 9, type: "cash", amount: 80 },
      customer: { firstName: "Ana", lastName: "Pérez López", email: "", phone: "9991234567", addressStreet: "Calle 60 #123 x 45 y 47", addressHome: "Centro" },
    });
    expect(o.body).toEqual([
      { id: 1001, product: { id: 1001, name: "Taco al pastor" }, notes: "Tortilla: maiz", quantity: 2, unitPrice: 25, additionals: [] },
      { id: 1002, product: { id: 1002, name: "Agua de horchata" }, notes: "", quantity: 1, unitPrice: 30, additionals: [] },
    ]);
  });

  it("el id externo es estable por pedido (misma comanda, mismo id) y no depende de la hora", () => {
    const a = ok(comanda());
    const b = ok(comanda(), { ahora: new Date("2026-09-25T01:00:00.000Z") });
    expect(a.external_order_id).toBe(b.external_order_id);
    expect(idExternoOrderHub(PEDIDO)).toBe(`ATI-${PEDIDO}`);
  });

  it("los comentarios dicen el tipo de entrega, la referencia y las notas (la API no tiene campo de tipo de entrega)", () => {
    expect(ok(comanda()).orders[0]!.comments).toBe("A DOMICILIO | Ref: Portón negro | Notas: Sin cebolla");
    const recoger = ok(comanda({ tipo: "recoger", direccion: undefined, horaCompromiso: "2026-09-24T20:30:00.000Z", notas: undefined }));
    expect(recoger.orders[0]!.comments).toBe("PARA RECOGER EN SUCURSAL | Hora: 14:30");
    expect(recoger.orders[0]!.customer).toMatchObject({ addressStreet: "", addressHome: "" });
  });

  it("una hora de recogida que no es fecha ISO viaja como texto", () => {
    const c = ok(comanda({ tipo: "recoger", direccion: undefined, horaCompromiso: "2:30 pm", notas: undefined }));
    expect(c.orders[0]!.comments).toBe("PARA RECOGER EN SUCURSAL | Hora: 2:30 pm");
  });

  it("tarjeta con propina: forma de pago del POS de tarjeta y el monto incluye la propina", () => {
    const o = ok(comanda({ formaPago: "tarjeta", propina: 12.5 })).orders[0]!;
    expect(o.tip).toBe(12.5);
    expect(o.payment).toEqual({ id: 3, type: "card", amount: 92.5 });
  });

  it("el descuento de promocion es la diferencia entre los renglones a precio de lista y el total del pedido", () => {
    // 4 tacos en la comanda (2 pagados + 2 de cortesia, ya unidos en una linea a precio de lista) y un codigo de $10: total 70.
    const c = comanda({
      items: [
        { codigo: "", cantidad: 4, modificadores: [], nombre: "Taco al pastor", productId: TACO, precioUnitario: 25 },
        { codigo: "", cantidad: 1, modificadores: [], nombre: "Agua de horchata", productId: AGUA, precioUnitario: 30 },
      ],
      pedido: { organizationId: ORG, propertyId: PROP, orderId: PEDIDO, folio: 1045, creadoEn: "2026-09-24T12:09:30.000Z", total: 70 },
    });
    const o = ok(c).orders[0]!;
    expect(o.totalDiscount).toBe(60);
    expect(o.payment.amount).toBe(70);
  });

  it("el costo de envio se informa aparte y entra al monto del pago", () => {
    const o = ok(comanda(), { costoEnvio: 35 }).orders[0]!;
    expect(o.shippingCost).toBe(35);
    expect(o.payment.amount).toBe(115);
  });

  it("no acumula errores de punto flotante: todo a dos decimales", () => {
    const c = comanda({
      items: [{ codigo: "", cantidad: 3, modificadores: [], nombre: "Taco al pastor", productId: TACO, precioUnitario: 33.1 }],
      pedido: { organizationId: ORG, propertyId: PROP, orderId: PEDIDO, folio: 7, total: 99.3 },
    });
    const o = ok(c).orders[0]!;
    expect(o.totalDiscount).toBe(0);
    expect(o.payment.amount).toBe(99.3);
  });

  it("una variante con item propio en el POS gana sobre el producto generico", () => {
    const conVariante = (productId: string, variante: string | null) => (productId === TACO && variante === "tortilla:maiz" ? 1099 : resolver(productId, variante));
    const o = ok(comanda(), { resolverPosId: conVariante }).orders[0]!;
    expect(o.body[0]!.product.id).toBe(1099);
  });

  it("un producto sin mapear NO produce cuerpo y dice cuales faltan", () => {
    const r = construirCuerpoXpedidos({ ...BASE, comanda: comanda(), resolverPosId: (p) => (p === TACO ? 1001 : null) });
    expect(r).toEqual({ ok: false, motivo: "producto_sin_mapear", productos: [AGUA] });
  });

  it("sin id de forma de pago del POS para ese metodo, no hay cuerpo", () => {
    const r = construirCuerpoXpedidos({ ...BASE, comanda: comanda({ formaPago: "tarjeta" }), payformIds: { efectivo: 9, tarjeta: null } });
    expect(r).toEqual({ ok: false, motivo: "forma_pago_sin_mapear" });
  });

  it("una comanda sin los datos del pedido (encolada antes de esta version) o sin renglones no se envia", () => {
    expect(construirCuerpoXpedidos({ ...BASE, comanda: comanda({ pedido: undefined }) })).toEqual({ ok: false, motivo: "sin_datos_del_pedido" });
    expect(construirCuerpoXpedidos({ ...BASE, comanda: comanda({ items: [] }) })).toEqual({ ok: false, motivo: "sin_renglones" });
  });

  it("sin folio corto usa los primeros 8 caracteres del id del pedido", () => {
    const o = ok(comanda({ pedido: { organizationId: ORG, propertyId: PROP, orderId: PEDIDO, total: 80 } })).orders[0]!;
    expect(o.shortId).toBe("33333333");
    expect(o.createdAt).toBe(AHORA.toISOString());
  });
});

describe("construirPayloadComanda lleva lo que OrderHub necesita", () => {
  it("agrega id de producto, precio de lista, variante y los datos del pedido; une la cortesia en una linea", () => {
    const payload = construirPayloadComanda(
      {
        order: {
          id: PEDIDO,
          organizationId: ORG,
          propertyId: PROP,
          customerName: "Ana",
          customerPhone: "9991234567",
          customerAddress: null,
          customerEmail: "ana@example.com",
          notes: null,
          paymentMethod: "efectivo",
          branch: "Centro",
          total: 80,
          orderNumber: 1045,
          createdAt: "2026-09-24T12:09:30.000Z",
          items: [
            { id: TACO, name: "Taco al pastor", price: 25, quantity: 2, tortilla: "maiz" },
            { id: TACO, name: "Taco al pastor", price: 0, quantity: 2, tortilla: "maiz", listPrice: 25, courtesy: true, promoCode: "2X1" },
            { id: AGUA, name: "Agua de horchata", price: 30, quantity: 1 },
          ],
        },
      },
      { resolverCodigos: RESOLVER_SIN_CODIGOS, resolverSucursal: crearResolverSucursalPos() },
    );
    expect(payload.pedido).toEqual({ organizationId: ORG, propertyId: PROP, orderId: PEDIDO, folio: 1045, creadoEn: "2026-09-24T12:09:30.000Z", total: 80, email: "ana@example.com" });
    expect(payload.items).toEqual([
      { codigo: "", cantidad: 4, modificadores: [], nombre: "Taco al pastor", nota: "Tortilla: maiz", productId: TACO, precioUnitario: 25, variante: "tortilla:maiz" },
      { codigo: "", cantidad: 1, modificadores: [], nombre: "Agua de horchata", productId: AGUA, precioUnitario: 30 },
    ]);
  });
});
