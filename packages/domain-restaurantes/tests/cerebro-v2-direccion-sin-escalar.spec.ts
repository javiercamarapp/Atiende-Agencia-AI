// Cerebro v2: al recibir la dirección con una referencia («casa esquina color terracota», «casa con fachada de piedra») el modelo a veces dejaba un aviso «otro» al equipo
// solo para pasar o «validar» la dirección, en pleno pedido (corrida de validación C4: 2 de 15 conversaciones, y el banco espera 0 escalaciones). La dirección y sus
// referencias ya viajan con el pedido: el servidor rechaza ese aviso y le dice al modelo dónde van. Lo demás (quejas, cambios a un pedido hecho, pedir una persona) sigue igual.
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
const escala = (resumen: string, motivo = "otro") => ({ customer_name: "Fabiola Uc", motivo, resumen });

describe("escalar_a_humano solo para pasar o validar la dirección (cerebro v2)", () => {
  it.each([
    "El cliente proporcionó dirección para entrega: Calle 22 #301 x 25 y 27, García Ginerés, casa esquina color terracota.",
    "El cliente indicó domicilio en Calle 40 número 312 entre 33 y 35, colonia Emiliano Zapata Norte, casa con fachada de piedra. La sucursal asignada es Prolongación Montejo, a unos 2 km; por favor, validar la dirección completa antes de proceder.",
    "Cliente compartió referencias de su domicilio: portón negro, casa beige.",
  ])("se rechaza y manda guardar la dirección con el pedido: %s", async (resumen) => {
    const m = await mundo();
    await expect(invokeAgentTool(m.repo, m.ctx(true), "escalar_a_humano", escala(resumen))).rejects.toThrow(/customer_address.*siga con el pedido/is);
    expect(m.repo.listCallbackRequests(m.organizationId)).toHaveLength(0);
  });
  it.each([
    ["El cliente quiere cambiar la dirección de entrega de su pedido ya registrado a Calle 30 #100.", "cancelacion_modificacion"],
    ["El pedido no llegó a la dirección que proporcionó el cliente; pide hablar con alguien.", "otro"],
    ["Queja: el repartidor no encontró el domicilio y se regresó con el pedido.", "otro"],
    ["El cliente pide que una persona lo llame para confirmar su dirección.", "cliente_lo_pide"],
    ["Solicita cotización de taquiza para 100 personas en su domicilio.", "otro"],
  ])("otros asuntos que mencionan la dirección siguen escalando: %s", async (resumen, motivo) => {
    const m = await mundo();
    const r = await invokeAgentTool(m.repo, m.ctx(true), "escalar_a_humano", escala(resumen, motivo));
    expect(r.result).toMatchObject({ ok: true });
    expect(m.repo.listCallbackRequests(m.organizationId)).toHaveLength(1);
  });
  it("sin la bandera no se bloquea", async () => {
    const m = await mundo();
    const r = await invokeAgentTool(m.repo, m.ctx(false), "escalar_a_humano", escala("El cliente proporcionó dirección para entrega: Calle 22 #301 x 25 y 27, García Ginerés."));
    expect(r.result).toMatchObject({ ok: true });
  });
});
