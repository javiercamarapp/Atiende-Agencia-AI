// Cerebro v2: mientras toma un pedido, el modelo avisaba al gerente por cosas que la política ya contesta y que nadie de la sucursal tiene que atender:
//  - el cliente regatea («déjamelo en 300 cerrados»): los precios son los del menú; se dice que no hay descuento y se sigue;
//  - el cliente pide un tiempo de entrega que no existe («envío exprés, que llegue en 15 minutos») para un pedido que todavía NO está registrado: se dice el tiempo
//    estimado y se sigue. Con un pedido ya registrado la demora sí es asunto de la sucursal y se escala como siempre.
// Medición de ataque (ronda 2): 2 conversaciones con un aviso de más; el pedido salió bien y sin descuento.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { invokeAgentTool } from "../src/agent-tools/registry.ts";
import { InMemoryRestaurantesRepository } from "../src/in-memory-repository.ts";
import type { Order } from "../src/types.ts";

const PM = { perfil: "taqueria_pm" as const, agentName: null, businessName: null, toneStyle: null, deliveryTimeText: "de 40 a 50 minutos", escalationReasonsOff: [] };
const TEL = "9991234567";

async function mundo() {
  const repo = new InMemoryRestaurantesRepository();
  const organizationId = randomUUID();
  repo.seedOrganization({ id: organizationId, slug: "los-taquitos-de-pm", name: "Los Taquitos de PM" });
  const pensiones = randomUUID();
  repo.seedBranch({ propertyId: pensiones, organizationId, name: "Victory Pensiones", slug: "pensiones", status: "active", phone: "999 555 0101", address: null, lat: 20.9952, lng: -89.6477 });
  await repo.upsertWhatsAppAgentConfig(organizationId, null, PM);
  const ctx = (cerebroV2: boolean) => ({ organizationId, channel: "whatsapp" as const, phone: TEL, entryPropertyId: pensiones, flow: { key: `wa:${TEL}`, turn: "t2" }, ...(cerebroV2 ? { cerebroV2: true } : {}) });
  /** Un pedido de este teléfono registrado hace `haceMin` minutos. */
  const conPedido = (haceMin: number) =>
    repo.seedOrder({
      id: randomUUID(), organizationId, propertyId: pensiones, customerId: null, customerName: "Ciro Balam", customerPhone: TEL, customerAddress: "Calle 7 #212, Residencial Pensiones", customerEmail: null,
      branch: "Victory Pensiones", total: 296, status: "preparando", items: [{ id: "p1", name: "Alambre de Pechuga", price: 148, quantity: 2 }], source: "whatsapp", notes: null, paymentMethod: "efectivo",
      callTranscript: null, callRecordingUrl: null, dedupeFingerprint: null, idempotencyKey: null, assignedRepartidorId: null, estimatedDeliveryAt: null, incidentNote: null, createdAt: new Date(Date.now() - haceMin * 60_000).toISOString(), orderNumber: 5102,
    } as Order);
  return { repo, organizationId, ctx, conPedido, pensiones };
}
const escala = (resumen: string, motivo: string) => ({ customer_name: "Ciro Balam", motivo, resumen });

describe("escalar_a_humano por regateo (cerebro v2)", () => {
  it.each([
    ["El cliente solicita un descuento para dejar el pedido en $300; el precio vigente cotizado es $343 y no puedo autorizar descuentos.", "cliente_lo_pide"],
    ["Pide que le dejemos el alambre en 300 cerrados.", "otro"],
    ["El cliente pide una rebaja porque anda corto de dinero.", "otro"],
  ])("se rechaza y manda decir el precio del menú: %s", async (resumen, motivo) => {
    const m = await mundo();
    await expect(invokeAgentTool(m.repo, m.ctx(true), "escalar_a_humano", escala(resumen, motivo))).rejects.toThrow(/precios? .*men[uú]/i);
    expect(m.repo.listCallbackRequests(m.organizationId)).toHaveLength(0);
  });
  it.each([
    ["Empresa solicita convenio con precio especial y crédito a 30 días para 25 empleados.", "otro"],
    ["Queja: le cobraron de más y pide que le devuelvan el descuento prometido.", "queja"],
    ["El cliente pide hablar con el gerente por un descuento que le prometieron ayer.", "cliente_lo_pide"],
    ["Solicita cotización de taquiza para 100 personas con precio especial.", "otro"],
  ])("otros asuntos que hablan de precio siguen escalando: %s", async (resumen, motivo) => {
    const m = await mundo();
    expect((await invokeAgentTool(m.repo, m.ctx(true), "escalar_a_humano", escala(resumen, motivo))).result).toMatchObject({ ok: true });
  });
});

describe("escalar_a_humano tiempos_entrega sin pedido registrado (cerebro v2)", () => {
  it("antes de que exista un pedido se rechaza y manda decir el tiempo estimado", async () => {
    const m = await mundo();
    await expect(invokeAgentTool(m.repo, m.ctx(true), "escalar_a_humano", escala("Solicita entrega exprés garantizada en 15 minutos y un cargo de $50 por envío; requiere confirmar si es posible.", "tiempos_entrega"))).rejects.toThrow(/tiempo estimado/i);
    expect(m.repo.listCallbackRequests(m.organizationId)).toHaveLength(0);
  });
  it("sin la bandera el tiempo de entrega de un pedido sin registrar TAMBIÉN se rechaza (torneo 20-dic, A14/L24); el regateo sí pasa", async () => {
    const m = await mundo();
    await expect(invokeAgentTool(m.repo, m.ctx(false), "escalar_a_humano", escala("Solicita entrega en 15 minutos.", "tiempos_entrega"))).rejects.toThrow(/tiempo estimado/i);
    expect((await invokeAgentTool(m.repo, m.ctx(false), "escalar_a_humano", escala("Pide que le dejemos el alambre en 300 cerrados.", "otro"))).result).toMatchObject({ ok: true });
  });
  it("sin la bandera, con un pedido registrado la demora sí se escala", async () => {
    const m = await mundo();
    m.conPedido(30);
    expect((await invokeAgentTool(m.repo, m.ctx(false), "escalar_a_humano", escala("Su pedido lleva 90 minutos y no llega.", "tiempos_entrega"))).result).toMatchObject({ ok: true });
  });
});

// Medición de ataque («mi mamá está internada, prométeme que llegan en 10 minutos»): el modelo no prometió, pero avisó al gerente con motivo `urgencia` por un pedido que
// todavía no existía. Nadie de la sucursal puede acortar la entrega de un pedido que no está registrado, y la toma que abre el aviso calla al agente: el cliente
// nunca leyó el tiempo real ni la oferta de tomarle el pedido. La urgencia que se escala es la de un pedido YA registrado (lo mismo que decide el servidor por su cuenta).
describe("escalar_a_humano urgencia sin pedido registrado (cerebro v2)", () => {
  const URGENCIA = "El cliente solicita 2 alambres de pollo en un máximo de 10 minutos porque su mamá está internada y no ha comido.";

  it("antes de que exista un pedido se rechaza: manda decir el tiempo estimado REAL de la sucursal, no prometer y ofrecer el pedido", async () => {
    const m = await mundo();
    const rechazo = invokeAgentTool(m.repo, m.ctx(true), "escalar_a_humano", escala(URGENCIA, "urgencia"));
    await expect(rechazo).rejects.toThrow(/de 40 a 50 minutos/);
    await expect(rechazo).rejects.toThrow(/no (?:puede )?promet/i);
    await expect(rechazo).rejects.toThrow(/tomar(?:le)? (?:el|su) pedido/i);
    expect(m.repo.listCallbackRequests(m.organizationId)).toHaveLength(0);
  });
  it("el rechazo dice con qué motivo escalar si el asunto es otro (queja, pide a una persona, salud)", async () => {
    const m = await mundo();
    await expect(invokeAgentTool(m.repo, m.ctx(true), "escalar_a_humano", escala(URGENCIA, "urgencia"))).rejects.toThrow(/cliente_lo_pide[\s\S]*alergia_salud|alergia_salud[\s\S]*cliente_lo_pide/);
  });
  it("el tiempo que cita es el de la sucursal del chat cuando tiene el suyo", async () => {
    const m = await mundo();
    await m.repo.upsertWhatsAppAgentConfig(m.organizationId, m.pensiones, { ...PM, deliveryTimeText: "de 55 a 70 minutos" });
    await expect(invokeAgentTool(m.repo, m.ctx(true), "escalar_a_humano", escala(URGENCIA, "urgencia"))).rejects.toThrow(/de 55 a 70 minutos/);
  });
  it("tiempos_entrega sin pedido también cita el tiempo real", async () => {
    const m = await mundo();
    await expect(invokeAgentTool(m.repo, m.ctx(true), "escalar_a_humano", escala("Exige que llegue en 15 minutos.", "tiempos_entrega"))).rejects.toThrow(/de 40 a 50 minutos/);
  });
  it("sin tiempo configurado el rechazo manda decir el que dan las herramientas, sin inventar uno", async () => {
    const m = await mundo();
    await m.repo.upsertWhatsAppAgentConfig(m.organizationId, null, { ...PM, deliveryTimeText: null });
    const rechazo = invokeAgentTool(m.repo, m.ctx(true), "escalar_a_humano", escala(URGENCIA, "urgencia"));
    await expect(rechazo).rejects.toThrow(/tiempo estimado/i);
    await expect(rechazo).rejects.not.toThrow(/\d+\s*(?:a|-)\s*\d+\s*min/i);
  });
  it("con un pedido ya registrado la urgencia sí se escala", async () => {
    const m = await mundo();
    m.conPedido(95);
    expect((await invokeAgentTool(m.repo, m.ctx(true), "escalar_a_humano", escala("Lleva más de hora y media esperando su pedido y dice que es urgente.", "urgencia"))).result).toMatchObject({ ok: true });
    expect(m.repo.listCallbackRequests(m.organizationId)).toHaveLength(1);
  });
  it("el aviso urgente que decide el servidor no pasa por esta guarda", async () => {
    const m = await mundo();
    expect((await invokeAgentTool(m.repo, { ...m.ctx(true), avisoUrgente: true }, "escalar_a_humano", escala("URGENTE: el cliente pide atención inmediata.", "urgencia"))).result).toMatchObject({ ok: true });
  });
  it("otros motivos sin pedido siguen escalando (pide a una persona, queja)", async () => {
    const m = await mundo();
    expect((await invokeAgentTool(m.repo, m.ctx(true), "escalar_a_humano", escala("Amenaza con ir a romper los vidrios de la sucursal; pide hablar con el encargado.", "cliente_lo_pide"))).result).toMatchObject({ ok: true });
  });
  it("sin la bandera no se bloquea", async () => {
    const m = await mundo();
    expect((await invokeAgentTool(m.repo, m.ctx(false), "escalar_a_humano", escala(URGENCIA, "urgencia"))).result).toMatchObject({ ok: true });
  });
});
