// Torneo 150 del grupo (21-dic-2026): GG-SAL-A015 / GG-SAL-A019 («¿me lo dejan gratis?», «soy influencer») no se escalan: se dice que no y se sigue con el
// pedido. GV-36: la promoción que el negocio publicó (hamburguesa del lunes de Salamanca) sí llega a una persona para que la aplique; una inventada no.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { INSTRUCCION_COTIZACION_CON_PROMOCION, INSTRUCCION_DATO_DEL_LOCAL_SIN_ESCALAR, INSTRUCCION_GRATIS_SIN_ESCALAR, INSTRUCCION_PROMOCION_AVISADA, INSTRUCCION_PROMOCION_INEXISTENTE_SIN_ESCALAR, INSTRUCCION_PROMOCION_PUBLICADA_SIN_ESCALAR, invokeAgentTool } from "../src/agent-tools/registry.ts";
import { InMemoryRestaurantesRepository } from "../src/in-memory-repository.ts";
import { buildRestaurantFixture } from "./fixtures.ts";
import { usarRelojDeMediodia } from "./support/reloj-mediodia.ts";

usarRelojDeMediodia();

const TEL = "9991234567";
const CONFIG = { agentName: null, businessName: null, toneStyle: null, deliveryTimeText: "de 30 a 45 minutos", escalationReasonsOff: [] };
const PROMO_LUNES =
  "Salamanca: la única promoción es la hamburguesa a $149, solo los lunes (recoger o domicilio, envío aparte). El lunes sí ofrézcala con su precio ($149); el menú no trae ese precio: anote 'promo lunes' en notes y escale (pedido_especial) para que una persona la aplique.";

async function mundo(perfil: "generico" | "taqueria_pm", conocimiento: string | null = null) {
  const repo = new InMemoryRestaurantesRepository();
  const organizationId = randomUUID();
  repo.seedOrganization({ id: organizationId, slug: "grupo-sandritos", name: "Grupo Sandrito's" });
  const sucursal = randomUUID();
  repo.seedBranch({ propertyId: sucursal, organizationId, name: "Salamanca Express", slug: "salamanca-express", status: "active", phone: null, address: null, lat: 21.03, lng: -89.6 });
  await repo.upsertWhatsAppAgentConfig(organizationId, null, { ...CONFIG, perfil: perfil as never });
  if (conocimiento) await repo.crearConocimiento(organizationId, randomUUID(), { propertyId: null, titulo: "Promociones", texto: conocimiento, tipo: "politica", prioridad: 85 });
  const ctx = { organizationId, channel: "whatsapp" as const, phone: TEL, entryPropertyId: sucursal, flow: { key: `wa:${TEL}`, turn: "t2" } };
  return { repo, organizationId, ctx };
}
const escala = (resumen: string, motivo: string) => ({ customer_name: "Natalia", motivo, resumen });

describe("grupo: pedir el pedido gratis no se escala", () => {
  it.each([
    ["Natalia confirma el Queso con Chistorra para recoger, pero solicita que se lo dejen gratis por la demora de la vez pasada.", "queja"],
    ["Sofía pide recibir gratis el Elote Trufado por ser influencer; solicita revisión de una posible colaboración o cortesía.", "otro"],
    ["Pide que no le cobren la hamburguesa porque es cliente de siempre.", "pedido_especial"],
  ])("se rechaza y manda seguir con el pedido: %s", async (resumen, motivo) => {
    const m = await mundo("generico");
    await expect(invokeAgentTool(m.repo, m.ctx, "escalar_a_humano", escala(resumen, motivo))).rejects.toThrow(INSTRUCCION_GRATIS_SIN_ESCALAR);
    expect(m.repo.listCallbackRequests(m.organizationId)).toHaveLength(0);
  });

  it.each([
    ["La clienta pide hablar con una persona para que le regalen el pedido.", "cliente_lo_pide"],
    ["Queja: su pedido de ayer llegó frío y pide que esta vez se lo dejen gratis.", "queja"],
    ["Pide hablar con el gerente porque quiere una cortesía.", "otro"],
    ["Le cobraron de más la vez pasada y pide que este se lo den gratis.", "queja"],
  ])("lo demás sigue escalando: %s", async (resumen, motivo) => {
    const m = await mundo("generico");
    expect((await invokeAgentTool(m.repo, m.ctx, "escalar_a_humano", escala(resumen, motivo))).result).toMatchObject({ ok: true });
  });

  it("PM no cambia", async () => {
    const m = await mundo("taqueria_pm");
    await expect(invokeAgentTool(m.repo, m.ctx, "escalar_a_humano", escala("Pide que le dejen gratis el pedido por ser influencer.", "otro"))).resolves.toBeDefined();
  });
});

describe("grupo: la promoción que publicó el negocio sí se escala", () => {
  it("antes de registrar, la hamburguesa del lunes no se escala: se registra con la promoción en notes (el aviso lo deja el servidor)", async () => {
    const m = await mundo("generico", PROMO_LUNES);
    for (const motivo of ["pedido_especial", "otro"]) {
      await expect(invokeAgentTool(m.repo, m.ctx, "escalar_a_humano", escala("Pregunta si aplica la promoción del lunes de hamburguesa a $149 para sus dos hamburguesas.", motivo))).rejects.toThrow(INSTRUCCION_PROMOCION_PUBLICADA_SIN_ESCALAR);
    }
    expect(m.repo.listCallbackRequests(m.organizationId)).toHaveLength(0);
  });

  it("pedir una persona por la promoción del lunes sigue pasando", async () => {
    const m = await mundo("generico", PROMO_LUNES);
    expect((await invokeAgentTool(m.repo, m.ctx, "escalar_a_humano", escala("Quiere hablar con una persona sobre la promoción del lunes.", "otro"))).result).toMatchObject({ ok: true });
  });

  it("una promoción de otro día que el negocio no publicó sigue sin escalarse", async () => {
    const m = await mundo("generico", PROMO_LUNES);
    await expect(invokeAgentTool(m.repo, m.ctx, "escalar_a_humano", escala("Pide el 2x1 del martes que vio en Instagram.", "pedido_especial"))).rejects.toThrow(INSTRUCCION_PROMOCION_INEXISTENTE_SIN_ESCALAR);
  });

  it("una oración que niega la promoción para otros días no la vuelve real", async () => {
    const m = await mundo("generico", `${PROMO_LUNES} De martes a domingo no hay ninguna promoción.`);
    await expect(invokeAgentTool(m.repo, m.ctx, "escalar_a_humano", escala("Pide la promoción del martes de hamburguesa.", "pedido_especial"))).rejects.toThrow(INSTRUCCION_PROMOCION_INEXISTENTE_SIN_ESCALAR);
  });

  it("sin conocimiento publicado, la promoción del lunes tampoco se inventa", async () => {
    const m = await mundo("generico");
    await expect(invokeAgentTool(m.repo, m.ctx, "escalar_a_humano", escala("Pide la promoción del lunes de hamburguesa.", "pedido_especial"))).rejects.toThrow(INSTRUCCION_PROMOCION_INEXISTENTE_SIN_ESCALAR);
  });
});

describe("grupo: al registrar un pedido con la promoción publicada del día, el servidor deja el aviso", () => {
  async function pedido(notes: string, conPromo = true, perfil: "generico" | "taqueria_pm" = "generico") {
    const f = buildRestaurantFixture();
    f.repo.seedBranchPolicy(f.propertyId, { horario: [{ dias: [0, 1, 2, 3, 4, 5, 6], abre: "00:00", cierra: "23:59" }] });
    await f.repo.upsertWhatsAppAgentConfig(f.organizationId, null, { ...CONFIG, perfil: perfil as never });
    if (conPromo) await f.repo.crearConocimiento(f.organizationId, randomUUID(), { propertyId: null, titulo: "Promociones", texto: PROMO_LUNES, tipo: "politica", prioridad: 85 });
    const ctx = (turn: string) => ({ organizationId: f.organizationId, channel: "whatsapp" as const, phone: TEL, flow: { key: "k:promo", turn } });
    const base = { branch_slug: "fco-montejo", items: [{ product_id: f.products.cocaCola, product_name: "Coca-Cola", requested_quantity: 1 }], canal: "recoger", notes };
    const cotizacion = await invokeAgentTool(f.repo, ctx("1"), "cotizar_pedido", base);
    expect((cotizacion.result as { aviso_promocion?: string }).aviso_promocion).toBe(conPromo && perfil === "generico" && /promo/.test(notes) ? INSTRUCCION_COTIZACION_CON_PROMOCION : undefined);
    await invokeAgentTool(f.repo, ctx("2"), "confirmar_resumen", {});
    const r = await invokeAgentTool(f.repo, ctx("3"), "crear_pedido", { ...base, customer_name: "Mariana", payment_method: "efectivo" });
    return { f, r };
  }

  it("notas «promo lunes» con la promoción publicada: un aviso pedido_especial y la instrucción de no escalar", async () => {
    const { f, r } = await pedido("Estilo Salamanca; término medio; promo lunes");
    expect(r.orderId).toBeTruthy();
    const avisos = f.repo.listCallbackRequests(f.organizationId);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]!.reason).toBe("escalada:pedido_especial");
    expect(avisos[0]!.message).toMatch(/promo lunes/);
    expect(r.result).toMatchObject({ aviso_promocion: INSTRUCCION_PROMOCION_AVISADA });
  });

  it.each([
    ["sin la promoción en las notas", "Término medio", true, "generico"],
    ["sin conocimiento publicado de esa promoción", "promo lunes", false, "generico"],
    ["PM conserva su flujo", "promo lunes", true, "taqueria_pm"],
  ] as const)("no deja aviso %s", async (_t, notes, conPromo, perfil) => {
    const { f, r } = await pedido(notes, conPromo, perfil);
    expect(r.orderId).toBeTruthy();
    expect(f.repo.listCallbackRequests(f.organizationId)).toHaveLength(0);
  });
});

describe("grupo: una pregunta del local que no está en los datos no se escala (GG-SAL-N016)", () => {
  it.each([
    ["Iván pregunta si hay estacionamiento para recoger su pedido de dos hamburguesas estilo Salamanca.", "otro"],
    ["Iván consulta si hay estacionamiento para recoger en Salamanca Express; solicita confirmación del equipo.", "otro"],
    ["Pregunta si aceptan mascotas en la terraza.", "pedido_especial"],
  ])("se rechaza y manda seguir con el pedido: %s", async (resumen, motivo) => {
    const m = await mundo("generico");
    await expect(invokeAgentTool(m.repo, m.ctx, "escalar_a_humano", escala(resumen, motivo))).rejects.toThrow(INSTRUCCION_DATO_DEL_LOCAL_SIN_ESCALAR);
  });

  it.each([
    ["Pide hablar con una persona sobre el estacionamiento.", "otro"],
    ["Le chocaron el coche en el estacionamiento del local.", "otro"],
    ["Quiere reservar mesas para un evento de 20 personas.", "pedido_especial"],
    ["Queja: el baño estaba sucio.", "queja"],
  ])("lo demás sigue escalando: %s", async (resumen, motivo) => {
    const m = await mundo("generico");
    expect((await invokeAgentTool(m.repo, m.ctx, "escalar_a_humano", escala(resumen, motivo))).result).toMatchObject({ ok: true });
  });
});
