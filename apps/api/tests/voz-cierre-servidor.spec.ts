// Voz, cierre del pedido por el SERVIDOR (latencia y exactitud del cierre): `cotizar_pedido` entrega el resumen ya redactado para leerse (`resumen_hablado`) y avisa si
// el servidor tiene TODO para crear el pedido (`cierre_servidor`); `crear_pedido` con `cierre_servidor: true` arma el pedido con lo guardado de la cotizacion (nombre,
// direccion, pago, renglones) por la MISMA maquina de estados. Sin datos completos NO crea nada. Reloj fijo (martes 13:00 Merida), datos sinteticos, sin red.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toolDefinitionsForChannel } from "@atiende/domain-restaurantes";
import { buildApp } from "../src/app.ts";
import { buildTestDeps, jsonRequestInit } from "./fixtures.ts";

const LEGACY = { "x-atiende-tool-secret": "test-voice-tool-secret" };
const ORG = "los-taquitos-de-pm";
const CABECERA_TURNO = "x-atiende-call-turn";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-06T13:00:00-06:00"));
});
afterEach(() => vi.useRealTimers());

let serie = 0;
async function montar() {
  const { deps, products, restaurantesRepo, organizationId, propertyId } = await buildTestDeps();
  const app = buildApp(deps);
  serie += 1;
  const mint = await app.request(`/v1/restaurantes/${ORG}/voice/call-token`, jsonRequestInit({ call_id: `cierre-servidor-${serie}`, caller_phone: "9993334444", branch_slug: "fco-montejo" }, LEGACY));
  expect(mint.status).toBe(200);
  const token = ((await mint.json()) as { call_token: string }).call_token;
  const items = [{ product_id: products.cocaCola, product_name: "Coca-Cola", requested_quantity: 2 }];
  const llamar = async (ruta: string, cuerpo: unknown, turno: string | null, cabeceras: Record<string, string> = { "x-atiende-call-token": token }) => {
    const r = await app.request(`/v1/restaurantes/${ORG}${ruta}`, jsonRequestInit(cuerpo, { ...cabeceras, ...(turno !== null ? { [CABECERA_TURNO]: turno } : {}) }));
    return { status: r.status, cuerpo: (await r.json()) as Record<string, unknown> };
  };
  const cotizar = (extra: Record<string, unknown>, turno = "1") => llamar("/orders/quote", { branch_slug: "fco-montejo", canal: "recoger", items, ...extra }, turno);
  /** Combo de cortesia automatico de los martes para recoger (como el real de PM: nachos + 2 aguas); aqui el disparador es la orden de bistec y la cortesia, la Coca-Cola. */
  const comboMartes = () =>
    restaurantesRepo.createPromotion(organizationId, { code: "MARTESCOMBO", name: "Martes de combo", type: "cortesia", value: 1, daysOfWeek: [2], channels: ["recoger"], autoApply: true, productIds: [products.tacosPastor!], courtesyProductIds: [products.cocaCola!], courtesyQuantity: 2 });
  /** Carne por peso (medio kilo): su tortilla no vive en el renglon cotizado, la elige el cliente. */
  const medioKilo = () => {
    const id = randomUUID();
    restaurantesRepo.seedProduct({ id, organizationId, categoryId: randomUUID(), name: "Pastor — 500 g", description: null, searchKeywords: [] });
    restaurantesRepo.seedBranchProduct({ propertyId, productId: id, price: 450, isAvailable: true });
    return id;
  };
  return { llamar, cotizar, items, comboMartes, medioKilo, products };
}

describe("voz: cotizar_pedido entrega el resumen hablado del servidor", () => {
  it("cotizacion completa (pago y nombre): resumen_hablado con renglones, entrega, pago, TOTAL y la pregunta de confirmacion; cierre_servidor true", async () => {
    const t = await montar();
    const r = await t.cotizar({ payment_method: "efectivo", customer_name: "Ana Prueba" });
    expect(r.status).toBe(200);
    const total = (r.cuerpo.quote as { total: number }).total;
    const hablado = r.cuerpo.resumen_hablado as string;
    expect(typeof hablado).toBe("string");
    expect(hablado).toMatch(/2 Coca-Cola/);
    expect(hablado).toMatch(/recoger/i);
    expect(hablado).toMatch(/efectivo/i);
    expect(hablado).toContain(`${total} pesos`);
    expect(hablado).toMatch(/Ana Prueba/);
    expect(hablado.trim().endsWith("¿Es correcto?")).toBe(true);
    // Texto para la VOZ: sin simbolos que el TTS leeria mal ni formato de WhatsApp.
    expect(hablado).not.toMatch(/[$*•×\n]/);
    expect(r.cuerpo.cierre_servidor).toBe(true);
  });

  it("sin forma de pago todavia: NO hay resumen_hablado (el modelo sigue pidiendo datos) ni cierre_servidor", async () => {
    const t = await montar();
    const r = await t.cotizar({ customer_name: "Ana Prueba" });
    expect(r.status).toBe(200);
    expect(r.cuerpo.resumen_hablado).toBeUndefined();
    expect(r.cuerpo.cierre_servidor).toBeUndefined();
  });

  it("con pago pero sin nombre: hay resumen_hablado, pero cierre_servidor NO (falta un dato para crear)", async () => {
    const t = await montar();
    const r = await t.cotizar({ payment_method: "tarjeta" });
    expect(typeof r.cuerpo.resumen_hablado).toBe("string");
    expect(r.cuerpo.resumen_hablado as string).toMatch(/tarjeta/i);
    expect(r.cuerpo.cierre_servidor).toBeUndefined();
  });

  it("recoger «en cuarenta minutos» (minutos_para_recoger): el resumen repite el plazo, no la hora de reloj que calculo el servidor", async () => {
    const t = await montar();
    const r = await t.cotizar({ payment_method: "efectivo", customer_name: "Ana Prueba", minutos_para_recoger: 40 });
    expect(r.status).toBe(200);
    const hablado = r.cuerpo.resumen_hablado as string;
    expect(hablado).toContain("Para recoger en sucursal, en 40 minutos.");
    expect(hablado).not.toMatch(/\d:\d\d/);
  });

  it("carne por peso con tortilla elegida: el resumen hablado dice «medio kilo de Pastor» y la tortilla (como el resumen de WhatsApp), no «500 g»", async () => {
    const t = await montar();
    const id = t.medioKilo();
    const r = await t.llamar("/orders/quote", { branch_slug: "fco-montejo", canal: "recoger", items: [{ product_id: id, product_name: "Pastor — 500 g", requested_quantity: 1, tortilla: "maiz" }], payment_method: "efectivo", customer_name: "Ana Prueba" }, "1");
    expect(r.status).toBe(200);
    expect(r.cuerpo.resumen_hablado as string).toContain("Le confirmo su pedido: medio kilo de Pastor, en tortilla de maíz.");
  });

  // Medicion E2E r4: los martes NINGUNA cotizacion para recoger traia resumen_hablado (10 de 14 resumenes los leyo el modelo: +3 s y totales o cantidades mal leidos).
  // El combo automatico del martes se «sugiere» en todo pedido que no lleva su producto: esa sugerencia es una oferta opcional, no algo que el cliente deba decidir.
  it("promocion del dia que el pedido NO cumple (faltan_productos): el servidor lee el resumen igual; la sugerencia sigue en la cotizacion", async () => {
    const t = await montar();
    await t.comboMartes();
    const r = await t.cotizar({ payment_method: "efectivo", customer_name: "Ana Prueba" });
    expect(r.status).toBe(200);
    const sugeridas = (r.cuerpo.quote as { promocionesSugeridas?: { motivo: string }[] }).promocionesSugeridas ?? [];
    expect(sugeridas.map((x) => x.motivo)).toEqual(["faltan_productos"]);
    expect(typeof r.cuerpo.resumen_hablado).toBe("string");
    expect(r.cuerpo.cierre_servidor).toBe(true);
  });

  it("cortesia que el cliente debe ELEGIR (el pedido ya lleva el producto del combo): no hay resumen_hablado, el modelo pregunta cuales", async () => {
    const t = await montar();
    await t.comboMartes();
    const r = await t.llamar("/orders/quote", { branch_slug: "fco-montejo", canal: "recoger", items: [{ product_id: t.products.tacosPastor, product_name: "Tacos de Bistec de Res (orden de 3)", requested_quantity: 3, tortilla: "maiz" }], payment_method: "efectivo", customer_name: "Ana Prueba" }, "1");
    expect(r.status).toBe(200);
    const sugeridas = (r.cuerpo.quote as { promocionesSugeridas?: { motivo: string }[] }).promocionesSugeridas ?? [];
    expect(sugeridas.map((x) => x.motivo)).toEqual(["falta_elegir_cortesia"]);
    expect(r.cuerpo.resumen_hablado).toBeUndefined();
  });

  it("sin token de llamada (camino legado, sin maquina de estados): respuesta como siempre", async () => {
    const t = await montar();
    const r = await t.llamar("/orders/quote", { branch_slug: "fco-montejo", canal: "recoger", items: t.items, payment_method: "efectivo", customer_name: "Ana Prueba" }, null, LEGACY);
    expect(r.status).toBe(200);
    expect(r.cuerpo.resumen_hablado).toBeUndefined();
    expect(r.cuerpo.cierre_servidor).toBeUndefined();
  });
});

describe("voz: crear_pedido con cierre_servidor usa lo guardado de la cotizacion", () => {
  it("cotizar (turno 1) -> confirmar (turno 2) -> crear con cierre_servidor (turno 2): UN pedido con el nombre, el pago y el total cotizados, y el texto fijo para el cliente", async () => {
    const t = await montar();
    const q = await t.cotizar({ payment_method: "efectivo", customer_name: "Ana Prueba" });
    const hash = q.cuerpo.quote_hash as string;
    const total = (q.cuerpo.quote as { total: number }).total;
    expect((await t.llamar("/orders/confirm", { quote_hash: hash }, "2")).status).toBe(200);
    const c = await t.llamar("/orders", { cierre_servidor: true, quote_hash: hash }, "2");
    expect(c.status).toBe(200);
    const order = c.cuerpo.order as { total: number; customerName: string; paymentMethod: string; source: string };
    expect(order.total).toBe(total);
    expect(order.customerName).toBe("Ana Prueba");
    expect(order.paymentMethod).toBe("efectivo");
    expect(order.source).toBe("voice");
    expect(c.cuerpo.mensaje_al_cliente as string).toMatch(/qued[oó] registrado/i);
  });

  it("la confirmacion en el MISMO turno de la cotizacion sigue rechazada, y sin confirmar el cierre del servidor NO crea", async () => {
    const t = await montar();
    const q = await t.cotizar({ payment_method: "efectivo", customer_name: "Ana Prueba" });
    const hash = q.cuerpo.quote_hash as string;
    expect((await t.llamar("/orders/confirm", { quote_hash: hash }, "1")).status).toBe(400);
    const c = await t.llamar("/orders", { cierre_servidor: true, quote_hash: hash }, "1");
    expect(c.status).toBe(400);
    expect(c.cuerpo.order).toBeUndefined();
  });

  it("falta el nombre: NO crea (400 con el dato que falta); el modelo lo pide por el camino de siempre", async () => {
    const t = await montar();
    const q = await t.cotizar({ payment_method: "efectivo" });
    const hash = q.cuerpo.quote_hash as string;
    expect((await t.llamar("/orders/confirm", { quote_hash: hash }, "2")).status).toBe(200);
    const c = await t.llamar("/orders", { cierre_servidor: true, quote_hash: hash }, "2");
    expect(c.status).toBe(400);
    expect(c.cuerpo.message as string).toMatch(/nombre/i);
    expect(c.cuerpo.order).toBeUndefined();
  });

  it("una huella distinta de la cotizacion vigente NO crea", async () => {
    const t = await montar();
    const q = await t.cotizar({ payment_method: "efectivo", customer_name: "Ana Prueba" });
    expect((await t.llamar("/orders/confirm", { quote_hash: q.cuerpo.quote_hash }, "2")).status).toBe(200);
    const c = await t.llamar("/orders", { cierre_servidor: true, quote_hash: "0".repeat(32) }, "2");
    expect(c.status).toBe(400);
    expect(c.cuerpo.order).toBeUndefined();
  });

  it("sin token de llamada no hay cotizacion guardada: cierre_servidor se rechaza", async () => {
    const t = await montar();
    const c = await t.llamar("/orders", { cierre_servidor: true }, null, LEGACY);
    expect(c.status).toBe(400);
    expect(c.cuerpo.order).toBeUndefined();
  });
});

describe("voz: datos del cliente en cotizar_pedido (opcion del worker)", () => {
  const props = (opciones?: { datosClienteEnCotizar?: boolean }) => Object.keys(toolDefinitionsForChannel("voz", opciones).find((t) => t.name === "cotizar_pedido")!.parameters.properties);
  it("por omision la voz no los ve; con la opcion ve nombre y direccion (lo que crear_pedido necesita y la cotizacion no traia)", () => {
    expect(props()).not.toContain("customer_name");
    expect(props({ datosClienteEnCotizar: true })).toEqual(expect.arrayContaining(["customer_name", "customer_address", "indicaciones_acceso"]));
    // El enlace de mapas y la ubicacion compartida son de WhatsApp: en una llamada no existen.
    expect(props({ datosClienteEnCotizar: true })).not.toContain("maps_url");
    expect(props({ datosClienteEnCotizar: true })).not.toContain("usar_ubicacion_compartida");
  });
});
