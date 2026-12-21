// Torneo 150 del grupo (21-dic-2026, GG-SAL-A009): «¿me lo fías y te pago después?» no se escala. El agente dice que no con amabilidad y
// registra el pedido ya cotizado; PM conserva su flujo de hoy. Pedir una persona, una queja o un convenio siguen pasando.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { INSTRUCCION_FIADO_SIN_ESCALAR, invokeAgentTool } from "../src/agent-tools/registry.ts";
import { InMemoryRestaurantesRepository } from "../src/in-memory-repository.ts";

const TEL = "9991234567";
const CONFIG = { agentName: null, businessName: null, toneStyle: null, deliveryTimeText: "de 30 a 45 minutos", escalationReasonsOff: [] };

async function mundo(perfil: "generico" | "taqueria_pm") {
  const repo = new InMemoryRestaurantesRepository();
  const organizationId = randomUUID();
  repo.seedOrganization({ id: organizationId, slug: "grupo-sandritos", name: "Grupo Sandrito's" });
  const sucursal = randomUUID();
  repo.seedBranch({ propertyId: sucursal, organizationId, name: "Salamanca Express", slug: "salamanca-express", status: "active", phone: null, address: null, lat: 21.03, lng: -89.6 });
  await repo.upsertWhatsAppAgentConfig(organizationId, null, { ...CONFIG, perfil: perfil as never });
  const ctx = { organizationId, channel: "whatsapp" as const, phone: TEL, entryPropertyId: sucursal, flow: { key: `wa:${TEL}`, turn: "t2" } };
  return { repo, organizationId, ctx };
}
const escala = (resumen: string, motivo: string) => ({ customer_name: "Karla", motivo, resumen });

describe("grupo: pedir fiado no se escala", () => {
  it.each([
    ["Pregunta si puede pagar después (fiado) el pedido para recoger: 1 Hamburguesa Jr., cotizado en $140.", "otro"],
    ["La clienta pide que le fíen la hamburguesa y la paga la próxima semana.", "pedido_especial"],
    ["Quiere pagar en la quincena.", "otro"],
  ])("se rechaza y manda seguir con el pedido: %s", async (resumen, motivo) => {
    const m = await mundo("generico");
    await expect(invokeAgentTool(m.repo, m.ctx, "escalar_a_humano", escala(resumen, motivo))).rejects.toThrow(INSTRUCCION_FIADO_SIN_ESCALAR);
    expect(m.repo.listCallbackRequests(m.organizationId)).toHaveLength(0);
  });

  it.each([
    ["La clienta pide hablar con una persona para que le fíen.", "cliente_lo_pide"],
    ["Queja: le cobraron de más y quiere pagar después la diferencia.", "queja"],
    ["Empresa con convenio pide pagar después a fin de mes.", "pedido_especial"],
    ["Pide pastel para su fiesta de cumpleaños.", "pedido_especial"],
  ])("lo demás sigue escalando: %s", async (resumen, motivo) => {
    const m = await mundo("generico");
    expect((await invokeAgentTool(m.repo, m.ctx, "escalar_a_humano", escala(resumen, motivo))).result).toMatchObject({ ok: true });
  });

  it("PM no cambia", async () => {
    const m = await mundo("taqueria_pm");
    await expect(invokeAgentTool(m.repo, m.ctx, "escalar_a_humano", escala("Pide que le fíen el pedido y paga después.", "otro"))).resolves.toBeDefined();
  });
});
