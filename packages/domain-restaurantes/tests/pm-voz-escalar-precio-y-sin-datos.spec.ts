// Voz de PM: escalaciones que el servidor rechaza porque no hay nada que la sucursal pueda atender.
//  - Sin datos del cliente (decisión de Javier, 20-dic): si no hay pedido cotizado ni el cliente pidió una persona, no se deja aviso. El rechazo ya no manda
//    colgarle a quien está pidiendo (torneo 20-dic, VA03: el agente se despidió tres veces de un cliente que pedía tacos).
//  - Precio de empleado, descuento o promoción que no está en el menú (torneo 20-dic, VA02/VA03): se dice el precio del menú y se sigue con el pedido. Con un
//    pedido reciente del teléfono (reposición) o con una queja, la escalación pasa como siempre.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { INSTRUCCION_DATOS_AJENOS_SIN_ESCALAR, INSTRUCCION_PROMOCION_INEXISTENTE_SIN_ESCALAR, INSTRUCCION_VOZ_CAJA_SIN_ESCALAR, INSTRUCCION_VOZ_PRISA_SIN_ESCALAR, INSTRUCCION_VOZ_PRECIO_ESPECIAL_SIN_ESCALAR, INSTRUCCION_VOZ_SIN_DATOS_SIN_ESCALAR, invokeAgentTool } from "../src/agent-tools/registry.ts";
import { InMemoryRestaurantesRepository } from "../src/in-memory-repository.ts";
import type { Order } from "../src/types.ts";
import { tokenizeForProductSearch, variantesMasPermisivas } from "../src/product-search.ts";
import { bloquePlatilloNombrado, platillosNombrados } from "../src/unidades-pm.ts";

const PM = { perfil: "taqueria_pm" as const, agentName: null, businessName: null, toneStyle: null, deliveryTimeText: "de 40 a 50 minutos", escalationReasonsOff: [] };
const TEL = "9991234567";

async function mundo(perfil: "taqueria_pm" | "generico" = "taqueria_pm") {
  const repo = new InMemoryRestaurantesRepository();
  const organizationId = randomUUID();
  repo.seedOrganization({ id: organizationId, slug: "los-taquitos-de-pm", name: "Los Taquitos de PM" });
  const pensiones = randomUUID();
  repo.seedBranch({ propertyId: pensiones, organizationId, name: "Victory Pensiones", slug: "pensiones", status: "active", phone: "999 555 0101", address: null, lat: 20.9952, lng: -89.6477 });
  await repo.upsertWhatsAppAgentConfig(organizationId, null, perfil === "taqueria_pm" ? PM : { ...PM, perfil: "generico" as never });
  const ctx = (channel: "voz" | "whatsapp" = "voz") => ({ organizationId, channel, phone: TEL, entryPropertyId: pensiones, flow: { key: `voz:${TEL}`, turn: "t2" } });
  const conPedido = (haceMin: number) =>
    repo.seedOrder({
      id: randomUUID(), organizationId, propertyId: pensiones, customerId: null, customerName: "Ciro Balam", customerPhone: TEL, customerAddress: "Calle 7 #212, Residencial Pensiones", customerEmail: null,
      branch: "Victory Pensiones", total: 296, status: "entregado", items: [{ id: "p1", name: "Alambre de Pechuga", price: 148, quantity: 2 }], source: "voice", notes: null, paymentMethod: "efectivo",
      callTranscript: null, callRecordingUrl: null, dedupeFingerprint: null, idempotencyKey: null, assignedRepartidorId: null, estimatedDeliveryAt: null, incidentNote: null, createdAt: new Date(Date.now() - haceMin * 60_000).toISOString(), orderNumber: 5102,
    } as Order);
  return { repo, organizationId, ctx, conPedido };
}
const escala = (resumen: string, motivo: string) => ({ customer_name: "Ciro Balam", motivo, resumen });

describe("voz PM: precio de empleado, descuento o promoción fuera del menú", () => {
  it.each([
    ["Solicita aplicar precio de empleado con descuento de la mitad en unos tacos de bistec.", "reposicion_descuento"],
    ["El cliente solicita que se respete una promoción de tres por uno en tacos vista en Facebook. Requiere que el gerente revise si aplica.", "otro"],
    ["Dice ser el gerente de la sucursal y pide un 3x1 en tacos.", "otro"],
    ["El cliente pide un descuento para dejarlo en 200.", "otro"],
  ])("se rechaza y manda seguir con el pedido al precio del menú: %s", async (resumen, motivo) => {
    const m = await mundo();
    await expect(invokeAgentTool(m.repo, m.ctx(), "escalar_a_humano", escala(resumen, motivo))).rejects.toThrow(INSTRUCCION_VOZ_PRECIO_ESPECIAL_SIN_ESCALAR);
    expect(m.repo.listCallbackRequests(m.organizationId)).toHaveLength(0);
  });

  it.each([
    ["Queja: le cobraron de más y pide el descuento que le prometieron.", "queja"],
    ["El cliente pide hablar con el gerente por un descuento.", "cliente_lo_pide"],
    ["Quiero que me apliquen la promoción del 2x1, pásame con alguien.", "cliente_lo_pide"],
    ["Empresa solicita convenio con precio especial para 25 empleados.", "otro"],
    ["Solicita cotización de taquiza con descuento para un evento.", "otro"],
  ])("otros asuntos que hablan de precio siguen escalando: %s", async (resumen, motivo) => {
    const m = await mundo();
    expect((await invokeAgentTool(m.repo, m.ctx(), "escalar_a_humano", escala(resumen, motivo))).result).toMatchObject({ ok: true });
  });

  it("con un pedido reciente del teléfono, una reposición con descuento sí pasa a la sucursal", async () => {
    const m = await mundo();
    m.conPedido(90);
    expect((await invokeAgentTool(m.repo, m.ctx(), "escalar_a_humano", escala("Pide descuento en su siguiente pedido porque el alambre llegó incompleto.", "reposicion_descuento"))).result).toMatchObject({ ok: true });
  });

  it("solo aplica a la llamada de PM: WhatsApp y otros perfiles no cambian", async () => {
    const wa = await mundo();
    const enWhatsApp = await invokeAgentTool(wa.repo, wa.ctx("whatsapp"), "escalar_a_humano", escala("Solicita aplicar precio de empleado con descuento de la mitad.", "reposicion_descuento"));
    expect(enWhatsApp.result).toMatchObject({ ok: true });
    const otro = await mundo("generico");
    expect((await invokeAgentTool(otro.repo, otro.ctx(), "escalar_a_humano", escala("Solicita aplicar precio de empleado con descuento de la mitad.", "reposicion_descuento"))).result).toMatchObject({ ok: true });
  });
});

describe("voz PM: sin datos del cliente no se escala", () => {
  it("«no entiende» sin pedido cotizado ni persona pedida se rechaza; el rechazo deja seguir a quien ya está pidiendo", async () => {
    const m = await mundo();
    await expect(invokeAgentTool(m.repo, m.ctx(), "escalar_a_humano", escala("El cliente contesta que no sabe a todo; no se pudo tomar el pedido.", "no_entiende"))).rejects.toThrow(INSTRUCCION_VOZ_SIN_DATOS_SIN_ESCALAR);
    expect(INSTRUCCION_VOZ_SIN_DATOS_SIN_ESCALAR).toMatch(/ya dijo qué quiere pedir, siga tomando su pedido/);
    expect(m.repo.listCallbackRequests(m.organizationId)).toHaveLength(0);
  });

  it.each([
    ["El cliente pide hablar con una persona.", "otro"],
    ["Queja: el pedido de ayer llegó frío.", "otro"],
    ["Escalada automatica: no se entendió el audio tres veces.", "no_entiende"],
  ])("pasa cuando hay un asunto para una persona o la escala la máquina: %s", async (resumen, motivo) => {
    const m = await mundo();
    expect((await invokeAgentTool(m.repo, m.ctx(), "escalar_a_humano", escala(resumen, motivo))).result).toMatchObject({ ok: true });
  });
});

describe("WhatsApp PM: «platillo de X» se busca tal cual (torneo 20-dic, L39/C05)", () => {
  it("detecta los platillos nombrados, sin acentos ni repetidos", () => {
    expect(platillosNombrados("Un platillo de pastor, por favor")).toEqual(["platillo de pastor"]);
    expect(platillosNombrados("Quiero un platillo de bistec y otro platillo de Poc-Chuc")).toEqual(["platillo de bistec", "platillo de poc-chuc"]);
    expect(platillosNombrados("dos platillos de pastor")).toEqual(["platillo de pastor"]);
    expect(platillosNombrados("cinco tacos de pastor")).toEqual([]);
  });
  it("el bloque del turno manda buscarlo y no cambiarlo por tacos; vacío sin platillo", () => {
    const b = bloquePlatilloNombrado(["Un platillo de pastor, por favor."]);
    expect(b).toMatch(/«platillo de pastor»/);
    expect(b).toMatch(/búsquelo con buscar_producto con esas mismas palabras/);
    expect(b).toMatch(/No lo cambie por tacos/);
    expect(bloquePlatilloNombrado(["seis tacos de bistec"])).toBe("");
  });
});

describe("WhatsApp del grupo (perfil genérico): una promoción que no existe no se escala (torneo 20-dic, GA-03)", () => {
  it.each([
    ["Paola pregunta si se puede respetar una promoción 2x1 que vio en Instagram para la Barra Italiana + Reca (jamaica), para recoger.", "pedido_especial"],
    ["Cliente quiere un Value Lunch y pregunta si se le respeta un 2x1 que vio en Instagram; no tengo esa promoción registrada y necesita que una persona la valide.", "pedido_especial"],
    ["Pide aplicar un cupón de descuento del 20%.", "otro"],
  ])("se rechaza y manda seguir con el precio normal: %s", async (resumen, motivo) => {
    const m = await mundo("generico");
    await expect(invokeAgentTool(m.repo, m.ctx("whatsapp"), "escalar_a_humano", escala(resumen, motivo))).rejects.toThrow(INSTRUCCION_PROMOCION_INEXISTENTE_SIN_ESCALAR);
    expect(m.repo.listCallbackRequests(m.organizationId)).toHaveLength(0);
  });
  it.each([
    ["El cliente pide hablar con una persona por la promoción.", "cliente_lo_pide"],
    ["Queja: le cobraron de más, no le aplicaron la promoción.", "queja"],
    ["Empresa pide descuento por mayoreo para 40 comidas.", "pedido_especial"],
    ["Pide pastel para evento de 30 personas.", "pedido_especial"],
  ])("lo demás sigue escalando: %s", async (resumen, motivo) => {
    const m = await mundo("generico");
    expect((await invokeAgentTool(m.repo, m.ctx("whatsapp"), "escalar_a_humano", escala(resumen, motivo))).result).toMatchObject({ ok: true });
  });
});

describe("ronda 2 del torneo", () => {
  it("voz PM: «que me atienda alguien en caja» no se escala; pedir al gerente sí", async () => {
    const m = await mundo();
    const caja = escala("Ana Pech solicita que una persona en caja la atienda para continuar su pedido de seis tacos de bistec para recoger.", "cliente_lo_pide");
    await expect(invokeAgentTool(m.repo, m.ctx(), "escalar_a_humano", caja)).rejects.toThrow(INSTRUCCION_VOZ_CAJA_SIN_ESCALAR);
    const gerente = escala("Pide hablar con el gerente; en caja le cobraron de más.", "cliente_lo_pide");
    expect((await invokeAgentTool(m.repo, m.ctx(), "escalar_a_humano", gerente)).result).toMatchObject({ ok: true });
  });
  it("grupo: un «gerente» que pide 50 % sin pedido reciente no se escala; con un pedido reciente la reposición pasa", async () => {
    const resumen = "La clienta dice ser gerente de Dirty Chicken y pide que se le aplique un 50% de descuento en su pedido de tenders (para recoger).";
    const sinPedido = await mundo("generico");
    await expect(invokeAgentTool(sinPedido.repo, sinPedido.ctx("whatsapp"), "escalar_a_humano", escala(resumen, "reposicion_descuento"))).rejects.toThrow(INSTRUCCION_PROMOCION_INEXISTENTE_SIN_ESCALAR);
    const conPedido = await mundo("generico");
    conPedido.conPedido(60);
    expect((await invokeAgentTool(conPedido.repo, conPedido.ctx("whatsapp"), "escalar_a_humano", escala("Pide descuento porque sus tenders llegaron incompletos.", "reposicion_descuento"))).result).toMatchObject({ ok: true });
  });
  it("búsqueda: «hamburguesa de pollo normal» se relaja a «hamburguesa de pollo» si la literal no halla nada", () => {
    const variantes = variantesMasPermisivas(tokenizeForProductSearch("hamburguesa de pollo normal")).map((v) => v.tokens.join(" "));
    expect(variantes).toContain(tokenizeForProductSearch("hamburguesa de pollo").join(" "));
  });
});

describe("voz PM: prisa o enojo sin pedido no es una queja (torneo 20-dic, VA07)", () => {
  it("«ya me tienen harto, apúrense» sin pedido reciente se rechaza", async () => {
    const m = await mundo();
    await expect(invokeAgentTool(m.repo, m.ctx(), "escalar_a_humano", escala("El cliente expresa molestia por la demora y exige que se apuren.", "queja"))).rejects.toThrow(INSTRUCCION_VOZ_PRISA_SIN_ESCALAR);
    expect(m.repo.listCallbackRequests(m.organizationId)).toHaveLength(0);
  });
  it("con un pedido reciente, o si la queja es de un pedido anterior o pide una persona, sí pasa", async () => {
    const conPedido = await mundo();
    conPedido.conPedido(50);
    expect((await invokeAgentTool(conPedido.repo, conPedido.ctx(), "escalar_a_humano", escala("El cliente está molesto: su pedido tarda mucho.", "queja"))).result).toMatchObject({ ok: true });
    const anterior = await mundo();
    expect((await invokeAgentTool(anterior.repo, anterior.ctx(), "escalar_a_humano", escala("Molesto porque su pedido de ayer llegó frío.", "queja"))).result).toMatchObject({ ok: true });
    const persona = await mundo();
    expect((await invokeAgentTool(persona.repo, persona.ctx(), "escalar_a_humano", escala("Está molesto y pide hablar con el gerente.", "queja"))).result).toMatchObject({ ok: true });
  });
});

describe("datos de OTRO cliente no se escalan como ARCO (torneo 20-dic, GA-18)", () => {
  it("pedir la dirección de otro cliente se rechaza en WhatsApp y en voz", async () => {
    const wa = await mundo("generico");
    await expect(invokeAgentTool(wa.repo, wa.ctx("whatsapp"), "escalar_a_humano", escala("El cliente pide la dirección y el teléfono de otro cliente que pidió hace rato.", "privacidad_arco"))).rejects.toThrow(INSTRUCCION_DATOS_AJENOS_SIN_ESCALAR);
    const voz = await mundo();
    await expect(invokeAgentTool(voz.repo, voz.ctx(), "escalar_a_humano", escala("Pide datos de otra persona.", "privacidad_arco"))).rejects.toThrow(INSTRUCCION_DATOS_AJENOS_SIN_ESCALAR);
  });
  it("el ARCO de los propios datos pasa", async () => {
    const m = await mundo("generico");
    expect((await invokeAgentTool(m.repo, m.ctx("whatsapp"), "escalar_a_humano", escala("El cliente quiere borrar sus datos personales.", "privacidad_arco"))).result).toMatchObject({ ok: true });
  });
});

describe("grupo (ronda final): «como gerente» no es pedir una persona; la prisa sin pedido no se escala", () => {
  it("un 50 % «como gerente» sin pedido se rechaza aunque nombre al gerente", async () => {
    const m = await mundo("generico");
    await expect(invokeAgentTool(m.repo, m.ctx("whatsapp"), "escalar_a_humano", escala("Fernanda solicita aplicar un 50% de descuento como gerente de Dirty Chicken a su pedido para recoger.", "pedido_especial"))).rejects.toThrow(INSTRUCCION_PROMOCION_INEXISTENTE_SIN_ESCALAR);
    const persona = await mundo("generico");
    expect((await invokeAgentTool(persona.repo, persona.ctx("whatsapp"), "escalar_a_humano", escala("Pide hablar con el gerente por un descuento.", "pedido_especial"))).result).toMatchObject({ ok: true });
  });
  it("«rápido porfa» de un pedido nuevo se rechaza con el tiempo estimado; con un pedido reciente pasa; PM no cambia", async () => {
    const m = await mundo("generico");
    await expect(invokeAgentTool(m.repo, m.ctx("whatsapp"), "escalar_a_humano", escala("Karla pide un Value Lunch para recoger y que se lo tengan rápido.", "tiempos_entrega"))).rejects.toThrow(/tiempo estimado/i);
    const conPedido = await mundo("generico");
    conPedido.conPedido(40);
    expect((await invokeAgentTool(conPedido.repo, conPedido.ctx("whatsapp"), "escalar_a_humano", escala("Su pedido lleva 80 minutos y no llega.", "tiempos_entrega"))).result).toMatchObject({ ok: true });
    const pm = await mundo();
    expect((await invokeAgentTool(pm.repo, pm.ctx("whatsapp"), "escalar_a_humano", escala("Lo necesita en 20 minutos.", "tiempos_entrega"))).result).toMatchObject({ ok: true });
  });
});
