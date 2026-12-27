// Dos marcas de la MISMA cocina al mismo domicilio = un solo viaje y un solo envio (caso G-UBI-03: el sistema cobraba $54 dos veces).
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { InMemoryRestaurantesRepository } from "../src/in-memory-repository.ts";
import { invokeAgentTool, quoteToWire, totalDeDosPedidos } from "../src/agent-tools/registry.ts";
import { FACTOR_CALLES, mismaDireccion } from "../src/envio-pedido.ts";
import { createOrder, quoteOrder } from "../src/orders.ts";
import { diceElTotalDeDosPedidos, totalDeDosPedidosDelError } from "../src/whatsapp/guards.ts";
import { resumenCanonico } from "../src/agent-tools/cierre-maquina.ts";

const COCINA = { lat: 21.04831, lng: -89.63939 };
const TARIFA = { base: 40, kmIncluidos: 4, precioKmAdicional: 7, recargoLluvia: 10, kmMaximo: null };
const PIN = { lat: COCINA.lat + 5.4 / FACTOR_CALLES / 111.195, lng: COCINA.lng };
const TELEFONO = "9990000000";

async function mundo(otra: { lat: number; lng: number } = COCINA) {
  const repo = new InMemoryRestaurantesRepository();
  const organizationId = randomUUID();
  repo.seedOrganization({ id: organizationId, slug: "grupo", name: "Grupo" });
  const cat = randomUUID();
  repo.seedCategory({ id: cat, organizationId, name: "Menu" });
  const marca = async (name: string, slug: string, coords: { lat: number; lng: number }, price: number) => {
    const propertyId = randomUUID();
    const id = randomUUID();
    repo.seedBranch({ propertyId, organizationId, name, slug, status: "active", phone: null, address: null, ...coords });
    repo.seedProduct({ id, organizationId, categoryId: cat, name: `Platillo ${slug}`, description: null, searchKeywords: [], price });
    repo.seedBranchProduct({ propertyId, productId: id, price, isAvailable: true });
    await repo.guardarTarifaEnvio(organizationId, propertyId, TARIFA);
    return { slug, id };
  };
  const carne = await marca("Marca Carne", "carne", COCINA, 500);
  const sandwich = await marca("Marca Sandwich", "sandwich", otra, 160);
  const items = (m: { id: string }) => [{ productId: m.id, requestedQuantity: 1 }];
  const crear = async (m: typeof carne, extra: Record<string, unknown> = {}) =>
    (await createOrder(repo, { organizationId, branchSlug: m.slug, customerName: "Ana", customerPhone: TELEFONO, customerAddress: "Calle 5 #20, casa azul", items: items(m), source: "whatsapp", paymentMethod: "efectivo", canal: "domicilio", ubicacion: PIN, ...extra } as never)) as unknown as { id: string; total: number; notes: string | null };
  const cotizar = (m: typeof carne, extra: Record<string, unknown> = {}) =>
    quoteOrder(repo, { organizationId, branchSlug: m.slug, items: items(m), canal: "domicilio", ubicacion: PIN, customerPhone: TELEFONO, ...extra });
  return { repo, organizationId, carne, sandwich, crear, cotizar };
}

describe("un solo envio entre marcas de la misma cocina", () => {
  it("el segundo pedido cotiza y se crea sin otro envio; el texto dice que ya va incluido", async () => {
    const m = await mundo();
    expect((await m.crear(m.carne)).total).toBe(554);
    const q = await m.cotizar(m.sandwich);
    expect(q.total).toBe(160);
    expect(q.envio).toMatchObject({ estado: "cobrado", monto: 0, compartidoCon: "Marca Carne" });
    expect(JSON.stringify(quoteToWire(q))).toContain("un solo envío");
    const segundo = await m.crear(m.sandwich);
    expect(segundo.total).toBe(160);
    expect(segundo.notes).toContain("mismo viaje que su pedido de Marca Carne");
    const [info] = await m.repo.listOrderEnvioInfo(m.organizationId, [segundo.id]);
    expect(info?.monto).toBe(0);
  });

  it("un pedido que no pago envio no exenta al siguiente: el tercero paga el suyo", async () => {
    const m = await mundo();
    await m.crear(m.carne);
    await m.crear(m.sandwich);
    expect((await m.cotizar(m.carne)).envio).toMatchObject({ monto: 54 });
  });

  it("un destino que en linea recta ya pasa del maximo se rechaza sin gastar una medicion de ruta", async () => {
    const m = await mundo();
    const sucursal = (await m.repo.findBranch(m.organizationId, { slug: "carne" }))!;
    await m.repo.guardarTarifaEnvio(m.organizationId, sucursal.propertyId, { ...TARIFA, kmMaximo: 8 });
    let medidas = 0;
    (m.repo as { medirRutaKm?: unknown }).medirRutaKm = async () => ((medidas += 1), 6);
    await expect(m.cotizar(m.carne, { ubicacion: { lat: COCINA.lat + 1, lng: COCINA.lng } })).rejects.toThrow(/entrega hasta 8 km/);
    expect(medidas).toBe(0);
    await m.cotizar(m.carne);
    expect(medidas).toBe(1);
  });

  it("el resumen no muestra $0 ni «gratis»", () => {
    const texto = resumenCanonico({ lineas: [{ name: "Platillo", quantity: 1, lineTotal: 160 }], total: 160, descuento: 0, canal: "domicilio", envio: { monto: 0, kmCobrados: 6, conLluvia: false, compartidoCon: "Marca Carne" }, datos: { pago: "efectivo" } } as never);
    expect(texto).toContain("Envío: incluido en su pedido de Marca Carne");
    expect(texto).not.toMatch(/\$0|gratis/);
  });

  it("cobra el envio si es otra cocina, otro destino, la misma marca, otro telefono o sin telefono", async () => {
    const lejos = await mundo({ lat: COCINA.lat + 0.0005, lng: COCINA.lng });
    await lejos.crear(lejos.carne);
    expect((await lejos.cotizar(lejos.sandwich)).total).toBe(214);
    const m = await mundo();
    await m.crear(m.carne);
    expect((await m.cotizar(m.sandwich, { ubicacion: { lat: COCINA.lat + 2 / 111.195, lng: COCINA.lng } })).total).toBe(200);
    expect((await m.cotizar(m.carne)).total).toBe(554);
    expect((await m.cotizar(m.sandwich, { customerPhone: "9991112233" })).total).toBe(214);
    expect((await m.cotizar(m.sandwich, { customerPhone: undefined })).total).toBe(214);
  });

  it("a la misma distancia pero en otro punto no es el mismo viaje: el segundo paga su envio", async () => {
    const m = await mundo();
    const nota = { fuente: "pin" as const, ...PIN };
    await m.crear(m.carne, { ubicacionEntrega: nota });
    // Al sur en vez de al norte: misma distancia a la cocina, otro domicilio.
    const alSur = { lat: COCINA.lat - (PIN.lat - COCINA.lat), lng: COCINA.lng };
    expect((await m.cotizar(m.sandwich, { ubicacion: alSur })).envio).toMatchObject({ monto: 54 });
    expect((await m.cotizar(m.sandwich)).envio).toMatchObject({ monto: 0 });
  });

  it("mismo punto pero otra direccion escrita: el envio no se regala, lo confirma el equipo", async () => {
    const m = await mundo();
    await m.crear(m.carne);
    const otro = await m.crear(m.sandwich, { customerAddress: "Calle 60 #415, Itzimná" });
    expect(otro.total).toBe(160);
    expect(otro.notes).toContain("Envío a domicilio: por confirmar con el cliente");
    expect(otro.notes).not.toContain("mismo viaje");
  });

  it("si se cancela el pedido que pago el viaje, el otro queda marcado hasta que el equipo lo revisa; su total no cambia", async () => {
    const m = await mundo();
    const primero = await m.crear(m.carne);
    const segundo = await m.crear(m.sandwich);
    const marca = async () => (await m.repo.listOrderEnvioInfo(m.organizationId, [segundo.id]))[0]?.porRevisar;
    expect(await marca()).toBeUndefined();
    const guardado = (m.repo as unknown as { orders: { id: string; status: string; total: number }[] }).orders;
    const i = guardado.findIndex((x) => x.id === primero.id);
    guardado[i] = { ...guardado[i]!, status: "cancelado" };
    expect(await marca()).toBe(true);
    expect(guardado.find((x) => x.id === segundo.id)?.total).toBe(160);
    expect(await m.repo.marcarEnvioRevisado(m.organizationId, segundo.id)).toBe(true);
    expect(await marca()).toBeUndefined();
    expect(await m.repo.marcarEnvioRevisado(m.organizationId, segundo.id)).toBe(false);
  });

  it("compara direcciones por sus numeros y palabras, no letra por letra", () => {
    expect(mismaDireccion("Calle 32 #345 x 20 y 22, García Lavín", "C. 32 No. 345 entre 20 y 22 col. garcia lavin, Mérida, portón negro")).toBe(true);
    expect(mismaDireccion("Calle 32 #345, García Lavín", "Calle 32 #354, García Lavín")).toBe(false);
    expect(mismaDireccion("Calle 32 #345, García Lavín", "Calle 32 #345, Itzimná")).toBe(false);
    expect(mismaDireccion("", "")).toBe(false);
  });

  it("cobra el envio si el primero ya salio, fue para recoger o se cancelo", async () => {
    for (const status of ["en_camino", "entregado", "cancelado"] as const) {
      const m = await mundo();
      const o = await m.crear(m.carne);
      const guardado = (m.repo as unknown as { orders: { id: string; status: string }[] }).orders;
      const i = guardado.findIndex((x) => x.id === o.id);
      guardado[i] = { ...guardado[i]!, status };
      expect((await m.cotizar(m.sandwich)).total).toBe(214);
    }
    const m = await mundo();
    await m.crear(m.carne, { canal: "recoger", customerAddress: undefined, ubicacion: undefined });
    expect((await m.cotizar(m.sandwich)).total).toBe(214);
  });

  it("la herramienta pasa el telefono del chat, pero no en vista previa", async () => {
    const m = await mundo();
    await m.crear(m.carne);
    const cotizar = (extra: object) =>
      invokeAgentTool(m.repo, { organizationId: m.organizationId, channel: "whatsapp", phone: TELEFONO, sharedLocation: PIN, ...extra } as never, "cotizar_pedido", { branch_slug: "sandwich", canal: "domicilio", payment_method: "efectivo", items: [{ product_id: m.sandwich.id, product_name: "Platillo sandwich", requested_quantity: 1 }] });
    expect(((await cotizar({})).result as { quote: { total: number } }).quote.total).toBe(160);
    expect(((await cotizar({ modo: "preview" })).result as { quote: { total: number } }).quote.total).toBe(214);
  });

  it("«¿cuánto es por los dos?» antes de confirmar: el rechazo trae la suma con un solo envio", async () => {
    for (const [otra, esperado, frase] of [[COCINA, 714, "un solo envío"], [{ lat: COCINA.lat + 0.0001, lng: COCINA.lng }, 768, null]] as const) {
      const m = await mundo(otra);
      await m.repo.upsertWhatsAppAgentConfig(m.organizationId, null, { perfil: "generico", agentName: null, businessName: "Grupo", toneStyle: null, deliveryTimeText: null });
      const cotizar = (marca: { slug: string; id: string }) =>
        invokeAgentTool(m.repo, { organizationId: m.organizationId, channel: "whatsapp", phone: TELEFONO, sharedLocation: PIN, flow: { key: `wa:${TELEFONO}`, turn: "1", now: () => Date.now() } } as never, "cotizar_pedido", { branch_slug: marca.slug, canal: "domicilio", payment_method: "efectivo", items: [{ product_id: marca.id, product_name: `Platillo ${marca.slug}`, requested_quantity: 1 }] });
      await cotizar(m.carne);
      const error = await cotizar(m.sandwich).then(() => "", (e: Error) => e.message);
      expect(totalDeDosPedidosDelError(error)).toBe(esperado);
      if (frase) expect(error).toContain(frase);
      else expect(error).not.toContain("un solo envío");
    }
  });

  it("la suma no se dice si el envio esta por confirmar o los canales difieren; la guardia del total la reconoce", () => {
    const previo = { quotedTotal: 554, quotedCanal: "domicilio", quotedEnvio: { monto: 54, distanciaKm: 5.4 } } as const;
    expect(totalDeDosPedidos(previo, { total: 160, canal: "domicilio", envio: { estado: "por_confirmar", concepto: "Envío" } }, true)).toBeNull();
    expect(totalDeDosPedidos(previo, { total: 160, canal: "recoger" }, true)).toBeNull();
    expect(totalDeDosPedidos({ quotedTotal: 195, quotedCanal: "recoger" }, { total: 175, canal: "recoger" }, true)).toMatchObject({ total: 370, unSoloEnvio: false });
    expect(diceElTotalDeDosPedidos("Total de ambos: *$714*.", 714)).toBe(true);
    expect(diceElTotalDeDosPedidos("Total: $554.", 714)).toBe(false);
  });
});
