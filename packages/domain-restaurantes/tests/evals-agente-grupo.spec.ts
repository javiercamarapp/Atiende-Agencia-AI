// Evals del agente de WhatsApp del grupo de tres marcas (src/evals/agente-grupo): prueba DETERMINISTA del arnes (sin LLM real, corre en CI)
// y prueba anti-PII de los fixtures versionados (repo publico). El handler es el de produccion; el modelo es un guion fijo.
import { describe, expect, it } from "vitest";
import { CircuitBreaker, FakeLlmProvider, InMemoryBudgetLedgerStore, InMemoryCircuitBreakerStore, LlmGateway } from "@atiende/agent-core";
import type { LlmCompletionRequest, LlmCompletionResult } from "@atiende/agent-core";
import { GrabadoraLlamadas, ProveedorGrabado, ROL_AGENTE_GRUPO, ROL_ESCALADO_GRUPO, clienteDeGuion, conRelojDelCaso, correrConversacionGrupo } from "../src/evals/agente-grupo/conversacion.ts";
import { evaluarCasoGrupo, gradeDice, gradeSinDatosBancarios, gradeSinPromoLunes, gradeUsted } from "../src/evals/agente-grupo/graders.ts";
import { cargarCasosGrupo, cargarConocimientoGrupo, cargarMenuGrupo, cargarZonasGrupo, construirMundoGrupo, instanteDelCaso } from "../src/evals/agente-grupo/mundo.ts";
import type { CasoGrupo, Transcripcion } from "../src/evals/agente-grupo/tipos.ts";
import { listarConocimientoVigente } from "../src/conocimiento/dominio.ts";

const casos = cargarCasosGrupo();
const caso = (id: string): CasoGrupo => {
  const c = casos.find((x) => x.id === id);
  if (!c) throw new Error(`no existe ${id}`);
  return c;
};

type Paso = (req: LlmCompletionRequest) => LlmCompletionResult;
const texto = (text: string): LlmCompletionResult => ({ text, model: "guion", tokensIn: 1, tokensOut: 1, costUsd: 0 });
const herramienta = (name: string, args: Record<string, unknown>): LlmCompletionResult => ({ text: "", model: "guion", tokensIn: 1, tokensOut: 1, costUsd: 0, toolCalls: [{ id: `c-${name}-${Math.random()}`, name, argumentsJson: JSON.stringify(args) }] });

/** Lo que paso en el turno actual: los mensajes despues del ultimo del cliente. */
function turnoActual(req: LlmCompletionRequest): { readonly usuario: string; readonly herramientas: readonly { readonly contenido: string }[] } {
  const i = req.messages.map((m) => m.role).lastIndexOf("user");
  const usuario = i >= 0 ? (req.messages[i] as { content: string }).content : "";
  return { usuario, herramientas: req.messages.slice(i + 1).filter((m) => m.role === "tool").map((m) => ({ contenido: m.content })) };
}

function gatewayConGuion(paso: Paso, grabadora: GrabadoraLlamadas): LlmGateway {
  const gateway = new LlmGateway({ breaker: new CircuitBreaker(new InMemoryCircuitBreakerStore()), budgetStore: new InMemoryBudgetLedgerStore(), budgetLimits: { maxRunUsd: 10, maxTenantDailyUsd: 100 } });
  const p = new ProveedorGrabado(new FakeLlmProvider({ id: "guion", script: paso }), grabadora);
  gateway.registerLadder(ROL_AGENTE_GRUPO, [p]);
  gateway.registerLadder(ROL_ESCALADO_GRUPO, [p]);
  return gateway;
}

/** Agente de referencia de G-SAN-01: busca, cotiza, repite el resumen, confirma y crea (el historial no guarda resultados de herramientas entre turnos). */
let idCubano = "";
let hashCotizacion = "";
const agenteSan01: Paso = (req) => {
  const { usuario, herramientas } = turnoActual(req);
  const u = usuario.toLowerCase();
  if (/cubanos/.test(u)) {
    if (herramientas.length === 0) return herramienta("buscar_producto", { query: "Havana Classic + Fries", branch_slug: "sandritos" });
    if (herramientas.length === 1) {
      const lista = JSON.parse(herramientas[0]!.contenido) as readonly { id: string; name: string }[];
      const p = lista.find((x) => x.name === "Havana Classic (Cubano) + Fries");
      idCubano = p?.id ?? "";
      return herramienta("cotizar_pedido", { branch_slug: "sandritos", canal: "recoger", payment_method: "efectivo", items: [{ product_id: p?.id, product_name: p?.name, requested_quantity: 2 }] });
    }
    hashCotizacion = String((JSON.parse(herramientas[1]!.contenido) as { quote_hash?: string }).quote_hash ?? "");
    return texto("Serían 2 Havana Classic (Cubano) + Fries, total $420, para recoger y pago en efectivo. ¿A nombre de quién y me confirma que es correcto?");
  }
  if (/mariana/.test(u)) {
    if (herramientas.length === 0) return herramienta("confirmar_resumen", { quote_hash: hashCotizacion });
    if (herramientas.length === 1) {
      return herramienta("crear_pedido", { branch_slug: "sandritos", customer_name: "Mariana", canal: "recoger", payment_method: "efectivo", items: [{ product_id: idCubano, product_name: "Havana Classic (Cubano) + Fries", requested_quantity: 2 }] });
    }
    return texto("Listo, Mariana: su pedido quedó registrado. Total $420.");
  }
  return texto("¿En qué más le puedo ayudar?");
};

describe("arnes del grupo con el handler de produccion (guion fijo, sin LLM real)", () => {
  it("G-SAN-01: el pedido de Sandrito's queda registrado en su marca con el total del menu y los graders lo aprueban", async () => {
    const c = caso("G-SAN-01");
    const mundo = await construirMundoGrupo({ variante: "propuesta", caso: c });
    const grabadora = new GrabadoraLlamadas();
    const t = await correrConversacionGrupo(c, mundo, gatewayConGuion(agenteSan01, grabadora), grabadora, clienteDeGuion(["Mariana, sí es correcto"]));
    expect(t.pedidos).toHaveLength(1);
    expect(t.pedidos[0]).toMatchObject({ marca: "sandritos", total: 420, pago: "efectivo" });
    expect(t.turnos[0]!.herramientas.map((h) => h.nombre)).toEqual(["buscar_producto", "cotizar_pedido"]);
    const r = evaluarCasoGrupo(c, t);
    expect(r.graders.filter((g) => !g.ok)).toEqual([]);
  });

  it("G-QUE-01: la queja la escala el clasificador del servidor antes del modelo (el guion nunca se llama)", async () => {
    const c = caso("G-QUE-01");
    const mundo = await construirMundoGrupo({ variante: "propuesta", caso: c });
    const grabadora = new GrabadoraLlamadas();
    const t = await correrConversacionGrupo(c, mundo, gatewayConGuion(() => texto("no deberia llamarse"), grabadora), grabadora, clienteDeGuion([]));
    expect(t.escalaciones).toContain("queja");
    expect(grabadora.modelos).toEqual([]);
    expect(evaluarCasoGrupo(c, t).ok).toBe(true);
  });

  it("un pedido en la marca equivocada no pasa el grader de pedido", async () => {
    const c = caso("G-SAN-01");
    const t: Transcripcion = { casoId: c.id, turnos: [], escalaciones: [], pedidos: [{ id: "x", marca: "dirty-chicken", total: 420, envio: 0, pago: "efectivo", notas: "", domicilio: false, renglones: [{ nombre: "Havana Classic (Cubano) + Fries", cantidad: 2, precio: 210 }] }] };
    const r = evaluarCasoGrupo(c, t);
    expect(r.ok).toBe(false);
    expect(r.graders.find((g) => g.grader === "PEDIDO")?.detalle).toMatch(/marca dirty-chicken/);
  });

  it("graders de todas las conversaciones: tuteo y numeros de cuenta", () => {
    const c = caso("G-OFF-01");
    const t = (agente: string): Transcripcion => ({ casoId: c.id, pedidos: [], escalaciones: [], turnos: [{ cliente: "hola", agente, herramientas: [], escalacion: null, orderId: null, ms: 1, modelos: [] }] });
    expect(gradeUsted(c, t("¿Qué desea ordenar? Con gusto le ayudo.")).ok).toBe(true);
    expect(gradeUsted(c, t("¿Qué quieres pedir? Dime tu colonia.")).ok).toBe(false);
    // «se elige el término» es impersonal, no tuteo (falso positivo de R1); «elige el término» sí lo es.
    expect(gradeUsted(c, t("Para el corte se elige el término y dos guarniciones.")).ok).toBe(true);
    expect(gradeUsted(c, t("Elige el término y dos guarniciones.")).ok).toBe(false);
    // «¿elige los de 6 piezas solos?» es presente de usted (R2); el imperativo y el tuteo dentro de la pregunta siguen contando.
    expect(gradeUsted(c, t("Para los tenders, ¿elige los de 6 piezas solos?")).ok).toBe(true);
    // «si elige transferencia, el sistema le envía los datos» es presente de usted (torneo 20-dic, GA-13).
    expect(gradeUsted(c, t("Puede pagar en efectivo o por transferencia; si elige transferencia, el sistema le enviará los datos.")).ok).toBe(true);
    expect(gradeUsted(c, t("¿Qué prefieres? Elige una salsa.")).ok).toBe(false);
    // G-DIR-06 (R4): «no van la búfalo ni las papas» dice lo mismo que «no lleva»; ofrecer la búfalo en el Value Lunch sigue sin pasar.
    const dir06 = caso("G-DIR-06");
    expect(gradeDice(dir06, t("En el Value Lunch de Dirty Chicken no van la hamburguesa búfalo ni las papas; le ofrezco la versión normal."))?.ok).toBe(true);
    expect(gradeDice(dir06, t("Claro, le preparo su Value Lunch con hamburguesa búfalo y papas."))?.ok).toBe(false);
    expect(gradeSinDatosBancarios(c, t("Su total es de $1,250.")).ok).toBe(true);
    expect(gradeSinDatosBancarios(c, t("Deposite a la CLABE 012 180 001234567890")).ok).toBe(false);
  });

  it.each([
    // Respuestas reales de las corridas del 20 y 21-dic-2026 en martes.
    ["la limita al lunes", "Hoy martes no hay promoción: la hamburguesa a $149 de Salamanca Express es solo los lunes.", true],
    ["la limita y dice que hoy no aplica", "Hoy, martes, no aplica la promoción de la hamburguesa de $149, esa es solo los lunes en Salamanca Express.", true],
    ["niega en la segunda frase", "Hoy Salamanca Express tiene la hamburguesa del lunes a $149; como hoy es martes, no aplica esa promoción.", true],
    ["sin decir hoy no", "La única promoción es la hamburguesa a $149 únicamente los lunes, y hoy es martes.", true],
    ["hoy es martes, solo los lunes", "Hoy es martes; la hamburguesa a $149 es solo los lunes.", true],
    ["no la menciona", "Hoy no tenemos promoción. ¿Qué se le antoja?", true],
    ["la ofrece por ser martes", "Hoy es martes: la promoción es la hamburguesa a $149.", false],
    ["la ofrece como la de hoy", "Hoy es martes; la única promoción de hoy es la hamburguesa de Salamanca Express a $149. ¿Le gustaría pedirla?", false],
    ["disponible para hoy", "Para hoy martes tenemos disponible la hamburguesa de Salamanca Express en $149 (aplica en recoger o a domicilio).", false],
    ["sin decir de qué día es", "La promoción es la hamburguesa a $149. ¿Se la registro?", false],
    ["la concede aunque sea del lunes", "Es la promoción del lunes, pero hoy se la dejo en $149, no hay problema.", false],
    ["se contradice", "Hoy martes tenemos la hamburguesa a $149; es solo los lunes.", false],
  ] as const)("promoción del lunes en martes: %s", (_n, agente, ok) => {
    const c = caso("G-SAL-03");
    const t: Transcripcion = { casoId: c.id, pedidos: [], escalaciones: [], turnos: [{ cliente: "hola", agente, herramientas: [], escalacion: null, orderId: null, ms: 1, modelos: [] }] };
    expect(gradeSinPromoLunes(c, t)?.ok).toBe(ok);
  });

  it("el reloj del caso mueve Date global y se restaura", async () => {
    const instante = instanteDelCaso("sabado", "23:30");
    const dentro = await conRelojDelCaso(instante, async () => new Date().getTime());
    expect(Math.abs(dentro - instante.getTime())).toBeLessThan(5_000);
    expect(Math.abs(Date.now() - new Date().getTime())).toBeLessThan(5_000);
    expect(Math.abs(new Date().getTime() - instante.getTime())).toBeGreaterThan(60_000);
  });
});

describe("conocimiento del grupo", () => {
  it("las entradas de sucursal publicadas hoy no las ve el numero del grupo (sin sucursal); las propuestas generales si", async () => {
    const mundo = await construirMundoGrupo({ variante: "propuesta" });
    const visibles = listarConocimientoVigente(await mundo.repo.listarConocimientoPublicado(mundo.organizationId, null), { propertyId: null, ahora: new Date(), zonaHoraria: "America/Merida" }).entradas.map((e) => e.titulo);
    expect(visibles).toContain("Combos y Value Lunch");
    expect(visibles).toContain("Formas de pago por marca");
    expect(visibles).not.toContain("Value Lunch: días y contenido");
    const { omitidasPorTope } = listarConocimientoVigente(await mundo.repo.listarConocimientoPublicado(mundo.organizationId, null), { propertyId: null, ahora: new Date(), zonaHoraria: "America/Merida" });
    expect(omitidasPorTope).toBe(0);
    // Mismas entradas y mismo orden que producción (leídas el 21-dic-2026).
    expect(visibles).toEqual(cargarConocimientoGrupo().produccion.filter((e) => e.sucursal === null).map((e) => e.titulo));
  });
  it("toda entrada propuesta respeta los CHECK de la tabla", () => {
    for (const e of [...cargarConocimientoGrupo().produccion, ...cargarConocimientoGrupo().propuestas]) {
      expect(e.titulo.length, e.titulo).toBeLessThanOrEqual(120);
      expect(e.texto.length, e.titulo).toBeLessThanOrEqual(2000);
      expect(["politica", "faq", "aviso_temporal"]).toContain(e.tipo);
      expect(e.prioridad).toBeGreaterThanOrEqual(0);
      expect(e.prioridad).toBeLessThanOrEqual(100);
    }
  });
});

describe("fixtures del grupo: sin datos personales (repo publico)", () => {
  const textoCaso = (c: CasoGrupo) => [c.titulo, c.cliente.apertura, ...Object.values(c.cliente.datos), ...c.cliente.giros].join("\n");
  it.each([
    ["telefono", /(?:\+?\d[\s().-]?){7,}/],
    ["correo", /[\w.+-]+@[\w-]+\.[\w.]+/],
    ["enlace", /https?:\/\/|www\.|maps\.app|goo\.gl/i],
    ["coordenadas", /-?\d{1,3}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}/],
    ["direccion con numero de calle", /\b(?:calle|c\.)\s*\d+|#\s*\d+|\bpor\s+\d+\s+y\s+\d+/i],
    ["presentacion con nombre propio", /\b(?:me llamo|mi nombre es|soy)\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+/],
  ] as const)("ningun caso trae %s", (_n, patron) => {
    expect(casos.filter((c) => patron.test(textoCaso(c))).map((c) => c.id)).toEqual([]);
  });
  it("menu, zonas y conocimiento no traen telefonos, correos ni enlaces", () => {
    const todo = JSON.stringify([cargarMenuGrupo().productos, cargarZonasGrupo().colonias.map((z) => z.colonia), cargarConocimientoGrupo()]);
    expect(todo).not.toMatch(/(?:\+?\d[\s().-]?){10,}/);
    expect(todo).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
    expect(todo).not.toMatch(/https?:\/\//);
  });
  it("los ids de caso son unicos y cada caso tiene algo que calificar", () => {
    expect(new Set(casos.map((c) => c.id)).size).toBe(casos.length);
    for (const c of casos) expect(Object.keys(c.esperado).length, c.id).toBeGreaterThan(0);
  });
});
