// Cerebro v2: en pleno pedido el modelo a veces usa escalar_a_humano («otro») como nota para sí mismo: «Falta confirmar con cuánto pagará; esperar respuesta del cliente
// para completar el dato». Ahí no hay nada que una persona de la sucursal pueda hacer: lo que falta lo tiene que contestar el CLIENTE. El aviso quedaba abierto y el pedido
// se registraba normal en el turno siguiente (medición C5: escalaciones de más). El servidor rechaza ese aviso y manda preguntar al cliente; si el resumen trae un asunto
// para una persona (queja, cambio a un pedido hecho, pide hablar con alguien, cotización de evento), se registra como siempre.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { invokeAgentTool } from "../src/agent-tools/registry.ts";
import { InMemoryRestaurantesRepository } from "../src/in-memory-repository.ts";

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
  return { repo, organizationId, ctx };
}
const escala = (resumen: string, motivo = "otro") => ({ customer_name: "Wilma Chuc", motivo, resumen });

describe("escalar_a_humano «otro» solo para esperar un dato del cliente (cerebro v2)", () => {
  it.each([
    "Falta confirmar con cuánto pagará en efectivo; el pedido aún no está confirmado. Esperar respuesta del cliente para completar el dato y presentar el resumen cotizado por $448.",
    "Pendiente de que el cliente confirme la tortilla de los tacos antes de cotizar.",
    "Se espera la respuesta del cliente sobre la forma de pago para registrar el pedido.",
    "Falta el nombre del cliente para registrar el pedido.",
  ])("se rechaza y manda preguntarle al cliente: %s", async (resumen) => {
    const m = await mundo();
    await expect(invokeAgentTool(m.repo, m.ctx(true), "escalar_a_humano", escala(resumen))).rejects.toThrow(/pregúnte(?:se)?l[eo] al cliente/i);
    expect(m.repo.listCallbackRequests(m.organizationId)).toHaveLength(0);
  });
  it.each([
    ["El cliente pide hablar con una persona; falta que alguien le confirme su pedido.", "otro"],
    ["El cliente espera respuesta de la sucursal sobre su queja: faltaron las salsas.", "otro"],
    ["Solicita cotización de taquiza para 100 personas; falta confirmar fecha con el cliente.", "otro"],
    ["El cliente lleva 40 minutos esperando su pedido y nadie le confirma.", "otro"],
    ["Falta confirmar con el cliente si su alergia al cacahuate es grave.", "alergia_salud"],
  ])("un asunto para una persona sigue escalando: %s", async (resumen, motivo) => {
    const m = await mundo();
    const r = await invokeAgentTool(m.repo, m.ctx(true), "escalar_a_humano", escala(resumen, motivo));
    expect(r.result).toMatchObject({ ok: true });
    expect(m.repo.listCallbackRequests(m.organizationId)).toHaveLength(1);
  });
  it("sin la bandera no se bloquea", async () => {
    const m = await mundo();
    const r = await invokeAgentTool(m.repo, m.ctx(false), "escalar_a_humano", escala("Falta confirmar con cuánto pagará; esperar respuesta del cliente."));
    expect(r.result).toMatchObject({ ok: true });
  });
});
