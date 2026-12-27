// Un numero que solo dicto quien llama (la linea no lo dio) sirve para tomar el pedido, pero no abre ni cambia nada de su titular: ficha, descuento, pedido en curso
// o avisos. Y el agregado a un pedido respeta las mismas reglas de producto que un pedido nuevo.
import { describe, expect, it, vi } from "vitest";
import { AVISO_TELEFONO_DICTADO, MENSAJE_LLEGADA_SIN_VERIFICAR, executeAgentToolSafely, invokeAgentTool } from "../src/agent-tools/registry.ts";
import type { AgentToolContext } from "../src/agent-tools/registry.ts";
import { crearHookAgregados, InMemoryAgregadosRepository } from "../src/agregados/index.ts";
import { createOrder } from "../src/orders.ts";
import { buildRestaurantFixture } from "./fixtures.ts";

const TITULAR = "9993334444";

async function mundo(canal: "recoger" | "domicilio" = "recoger") {
  const f = buildRestaurantFixture();
  const item = [{ productId: f.products.cocaCola, requestedQuantity: 1 }];
  const previo = await createOrder(f.repo, { organizationId: f.organizationId, branchSlug: "fco-montejo", customerName: "Titular", customerPhone: TITULAR, canal, customerAddress: canal === "domicilio" ? "Calle 80 #30" : undefined, items: item, source: "whatsapp", paymentMethod: "efectivo" });
  const ctx = (extra: Partial<AgentToolContext> = {}): AgentToolContext => ({ organizationId: f.organizationId, channel: "voz", phone: TITULAR, sourceEventId: "call:1", ...extra });
  const pedido = { branch_slug: "fco-montejo", customer_name: "Otra Persona", customer_address: "Calle Nueva 9", payment_method: "efectivo", canal: "domicilio", items: [{ product_id: f.products.cocaCola, product_name: "Coca-Cola", requested_quantity: 2 }] };
  return { f, previo, ctx, pedido };
}
const avisos = (m: Awaited<ReturnType<typeof mundo>>) => m.f.repo.listCallbackRequests(m.f.organizationId);

describe("telefono solo dictado", () => {
  it("el pedido se crea, queda marcado y no se liga ni escribe en la ficha del titular", async () => {
    const m = await mundo();
    const antes = (await m.f.repo.findCustomerByPhone(m.f.organizationId, TITULAR))!;
    const r = await invokeAgentTool(m.f.repo, m.ctx({ phoneDeclared: true }), "crear_pedido", m.pedido);
    const orden = r.raw as { customerId: string | null; customerPhone: string; notes: string };
    expect(orden).toMatchObject({ customerId: null, customerPhone: TITULAR });
    expect(orden.notes).toContain("sin verificar");
    expect(await m.f.repo.findCustomerByPhone(m.f.organizationId, TITULAR)).toEqual(antes);
    expect(await m.f.repo.listCustomerAddresses(antes.id)).toEqual([]);
  });

  it("con el numero de la linea el pedido se liga como siempre, y un numero dictado que no es de nadie crea su ficha", async () => {
    const m = await mundo();
    const deLinea = (await invokeAgentTool(m.f.repo, m.ctx(), "crear_pedido", m.pedido)).raw as { customerId: string | null; notes: string };
    expect(deLinea.customerId).toBe((await m.f.repo.findCustomerByPhone(m.f.organizationId, TITULAR))!.id);
    expect(deLinea.notes).not.toContain("sin verificar");
    const nuevo = (await invokeAgentTool(m.f.repo, m.ctx({ phone: "9995556666", phoneDeclared: true }), "crear_pedido", m.pedido)).raw as { customerId: string | null };
    expect(nuevo.customerId).not.toBeNull();
  });

  it("un pedido grande no se apoya en el historial del titular: pasa por la sucursal como el de un cliente nuevo", async () => {
    vi.stubEnv("PM_PEDIDO_GRANDE_SIN_HISTORIAL_EFECTIVO_MXN", "2500");
    try {
      const m = await mundo();
      await m.f.repo.upsertWhatsAppAgentConfig(m.f.organizationId, null, { perfil: "taqueria_pm", agentName: null, businessName: null, toneStyle: null, deliveryTimeText: null, escalationReasonsOff: [] });
      const buscar = m.f.repo.findCustomerByPhone.bind(m.f.repo);
      m.f.repo.findCustomerByPhone = async (...a) => {
        const c = await buscar(...a);
        return c && { ...c, orderCount: 12 };
      };
      const grande = { ...m.pedido, canal: "recoger", items: [{ product_id: m.f.products.cocaCola, product_name: "Coca-Cola", requested_quantity: 60 }] };
      expect(((await executeAgentToolSafely(m.f.repo, m.ctx({ phoneDeclared: true }), "crear_pedido", grande)).result as { pedido_grande?: boolean }).pedido_grande).toBe(true);
      expect(((await executeAgentToolSafely(m.f.repo, m.ctx(), "crear_pedido", grande)).result as { pedido_grande?: boolean }).pedido_grande).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("no recibe el descuento de un solo uso del titular", async () => {
    const m = await mundo();
    await m.f.repo.createPromotion(m.f.organizationId, { code: "GRACIAS-1", name: "Compensacion", type: "percentage", value: 10, maxUses: 1, isActive: true, startsAt: new Date(Date.now() - 60_000).toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString() });
    m.f.repo.seedCompensationCode(m.f.organizationId, TITULAR, "GRACIAS-1");
    const total = async (extra: Partial<AgentToolContext>) => ((await invokeAgentTool(m.f.repo, m.ctx(extra), "cotizar_pedido", { ...m.pedido, canal: "recoger" })).result as { quote: { total: number } }).quote.total;
    expect(await total({})).toBe(81);
    expect(await total({ phoneDeclared: true })).toBe(90);
  });

  it("«ya llegué» contesta lo mismo tenga o no pedido ese numero, y el aviso dice que falta verificar", async () => {
    const respuestas: unknown[] = [];
    for (const phone of [TITULAR, "9995556666"]) {
      const m = await mundo();
      const r = await executeAgentToolSafely(m.f.repo, m.ctx({ phone, phoneDeclared: true }), "registrar_contacto", { customer_name: "X", reason: "cliente_llego", message: "coche rojo" });
      respuestas.push(r.result);
      expect(avisos(m)[0]).toMatchObject({ reason: "cliente_llego" });
      expect(avisos(m)[0]!.message).toContain(AVISO_TELEFONO_DICTADO);
    }
    expect(respuestas[0]).toEqual({ ok: true, mensaje_al_cliente: MENSAJE_LLEGADA_SIN_VERIFICAR });
    expect(respuestas[1]).toEqual(respuestas[0]);
  });

  it("una cancelacion pedida asi llega a la sucursal sin los datos del pedido del titular", async () => {
    const texto = async (extra: Partial<AgentToolContext>) => {
      const m = await mundo("domicilio");
      await executeAgentToolSafely(m.f.repo, m.ctx(extra), "escalar_a_humano", { customer_name: "X", motivo: "cancelacion_modificacion", resumen: "Quiere cancelar su pedido" });
      return avisos(m)[0]!.message ?? "";
    };
    const dictado = await texto({ phoneDeclared: true });
    expect(dictado.startsWith(AVISO_TELEFONO_DICTADO)).toBe(true);
    expect(dictado).toContain("Quiere cancelar");
    expect(dictado).not.toContain("Calle 80");
    expect(await texto({})).toContain("Calle 80");
  });
});

describe("candado de sucursal", () => {
  it("un slug en blanco no salta el candado con el nombre de otra sucursal, y una que no existe se rechaza", async () => {
    const m = await mundo();
    const propia = (await m.f.repo.findBranch(m.f.organizationId, { slug: "fco-montejo" }))!;
    const crear = (extra: Record<string, unknown>, lockedPropertyId: string) => executeAgentToolSafely(m.f.repo, m.ctx({ lockedPropertyId }), "crear_pedido", { ...m.pedido, branch_slug: " ", ...extra });
    const antes = (await m.f.repo.listOrders(m.f.organizationId, { propertyIds: null, limit: 50 })).orders.length;
    expect(JSON.stringify((await crear({ branch_name: propia.name }, "otra-sucursal")).result)).toMatch(/otra sucursal|no encontrada/);
    expect(JSON.stringify((await crear({ branch_name: "No existe" }, propia.propertyId)).result)).toContain("no encontrada");
    expect((await m.f.repo.listOrders(m.f.organizationId, { propertyIds: null, limit: 50 })).orders).toHaveLength(antes);
  });
});

describe("agregar a un pedido usa las reglas de un pedido nuevo", () => {
  it("lo que no se vende a domicilio no entra a un pedido a domicilio, y si a uno para recoger", async () => {
    for (const canal of ["domicilio", "recoger"] as const) {
      const m = await mundo(canal);
      m.f.repo.seedNoDomicilio({ productIds: [m.f.products.cocaCola] });
      const agregados = new InMemoryAgregadosRepository();
      const p = m.previo;
      agregados.sembrarPedido({ id: p.id, organizationId: p.organizationId, propertyId: p.propertyId, sucursal: p.branch, orderNumber: 1, status: "pending", items: [...p.items], total: p.total, customerName: "Titular", customerPhone: TITULAR, createdAt: p.createdAt });
      const hook = crearHookAgregados({ agregados, repo: m.f.repo, db: { query: async <T>() => ({ rows: [{ emit_notification: 1 } as T] }), exec: async () => undefined } });
      const r = await executeAgentToolSafely(m.f.repo, m.ctx({ channel: "whatsapp", agregados: hook }), "solicitar_agregado_pedido", { items: m.pedido.items });
      const lista = (await agregados.listar(p.organizationId, { propertyIds: null, limite: 5 })).valor;
      expect(lista).toHaveLength(canal === "recoger" ? 1 : 0);
      if (canal === "domicilio") expect(JSON.stringify(r.result)).toContain("no se vende a domicilio");
    }
  });
});

describe("promocion con tope de usos", () => {
  it("si otro pedido se llevo el ultimo uso, este no se guarda con el descuento", async () => {
    const m = await mundo();
    const promo = await m.f.repo.createPromotion(m.f.organizationId, { code: "UNICO", name: "Unico", type: "percentage", value: 10, maxUses: 1, isActive: true, startsAt: new Date(Date.now() - 60_000).toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString() });
    const crear = (beforePersist?: () => Promise<void>) =>
      createOrder(m.f.repo, { organizationId: m.f.organizationId, branchSlug: "fco-montejo", customerName: "Ana", customerPhone: "9990001122", canal: "recoger", items: [{ productId: m.f.products.cocaCola, requestedQuantity: 2 }], source: "whatsapp", paymentMethod: "efectivo", promoCode: "UNICO" }, beforePersist ? { beforePersist } : {});
    const antes = (await m.f.repo.listOrders(m.f.organizationId, { propertyIds: null, limit: 50 })).orders.length;
    await expect(crear(async () => void (await m.f.repo.incrementPromotionUses(m.f.organizationId, promo.id)))).rejects.toThrow(/ya no tiene usos/);
    expect((await m.f.repo.listOrders(m.f.organizationId, { propertyIds: null, limit: 50 })).orders).toHaveLength(antes);
    expect((await m.f.repo.findPromotionByCode(m.f.organizationId, "UNICO"))?.timesUsed).toBe(1);
  });
});
