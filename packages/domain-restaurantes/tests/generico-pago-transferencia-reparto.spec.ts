// Pago por transferencia y solicitud de reparto en el agente de WhatsApp del perfil generico (migracion 108). Turnos completos con un modelo guionado
// (cotiza -> el cliente confirma -> confirmar_resumen -> crear_pedido -> texto final) contra el repositorio en memoria. Todos los datos son ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CircuitBreaker, FakeLlmProvider, InMemoryBudgetLedgerStore, InMemoryCircuitBreakerStore, LlmGateway } from "@atiende/agent-core";
import type { LlmCompletionRequest, LlmCompletionResult } from "@atiende/agent-core";
import { createOrder } from "../src/orders.ts";
import { notifyCustomerOnOrderStatusChangeCore } from "../src/order-notifications.ts";
import {
  AVISO_DATOS_POR_ENVIAR,
  AVISO_PAGO_PENDIENTE,
  CUENTA_OMITIDA,
  ENCABEZADO_DATOS_TRANSFERENCIA,
  MARCA_DATOS_TRANSFERENCIA_EN_HISTORIAL,
  PAGO_SIN_VERIFICAR,
  TRANSFERENCIA_NO_ACEPTADA,
  afirmaPagoRecibido,
  quitarAfirmacionDePago,
  quitarNumerosDeCuenta,
} from "../src/pago-transferencia.ts";
import { MOTIVO_REPARTO_NO_DISPONIBLE, mensajeSolicitudReparto } from "../src/reparto/mensajes.ts";
import { TRANSFERENCIA_REPLY_SIN_POLITICA } from "../src/whatsapp/guards.ts";
import { PAGO_POR_TRANSFERENCIA_RULES, createLlmWhatsAppTurnHandler } from "../src/whatsapp/llm-turn-handler.ts";
import { cerrarTurnoGenerico, estadoCierreInicial } from "../src/whatsapp/pago-transferencia-turno.ts";
import type { Order } from "../src/types.ts";
import { buildRestaurantFixture } from "./fixtures.ts";

// Martes 2026-10-06 13:00 en Merida (UTC-6).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-06T13:00:00-06:00"));
});
afterEach(() => vi.useRealTimers());

// Datos claramente ficticios: ningun banco ni cuenta real.
const DATOS = "Banco Ficticio de Prueba\nTitular: Negocio Demo\nCuenta: 000000000000000000";
const GRUPO = { perfil: "generico" as const, agentName: null, businessName: "Tres marcas de prueba", toneStyle: "calido_cercano" as const, deliveryTimeText: "30 a 45 minutos" };
const PM = { perfil: "taqueria_pm" as const, agentName: null, businessName: "Los Taquitos de PM", toneStyle: null, deliveryTimeText: null, escalationReasonsOff: [] };
const TELEFONO = "+5219990001111";

const texto = (text: string): LlmCompletionResult => ({ text, model: "fake", tokensIn: 1, tokensOut: 1, costUsd: 0 });
const llamada = (name: string, args: object): LlmCompletionResult => ({ text: "", toolCalls: [{ id: `c_${name}_${Math.random()}`, name, argumentsJson: JSON.stringify(args) }], model: "fake", tokensIn: 1, tokensOut: 1, costUsd: 0 });

function pasoDelTurno(request: LlmCompletionRequest): number {
  const msgs = request.messages;
  const ultimoUser = msgs.map((m) => m.role).lastIndexOf("user");
  return msgs.slice(ultimoUser + 1).filter((m) => m.role === "tool").length;
}

interface Opciones {
  readonly config: "grupo" | "pm" | "sin_config";
  readonly pago: "efectivo" | "tarjeta" | "transferencia";
  readonly canal: "domicilio" | "recoger";
  readonly datos?: "cuenta" | "marca" | "ninguno";
  readonly baseSinMigrar?: boolean;
  readonly textoFinal?: string;
  readonly efectivoCon?: number;
}

async function escenario(op: Opciones) {
  const f = buildRestaurantFixture();
  f.repo.seedBranchPolicy(f.propertyId, { horario: [{ dias: [0, 1, 2, 3, 4, 5, 6], abre: "12:00", cierra: "23:00" }] });
  void f.repo.upsertBranchZonaHoraria(f.propertyId, "America/Merida");
  f.repo.seedWhatsAppChannel(f.organizationId, "PHONE_NUMBER_ID_PRUEBA");
  if (op.config === "grupo") await f.repo.upsertWhatsAppAgentConfig(f.organizationId, null, GRUPO);
  if (op.config === "pm") await f.repo.upsertWhatsAppAgentConfig(f.organizationId, null, PM);
  if (op.datos === "cuenta") f.repo.sembrarDatosTransferencia(f.organizationId, null, DATOS);
  if (op.datos === "marca") f.repo.sembrarDatosTransferencia(f.organizationId, f.propertyId, DATOS);
  if (op.baseSinMigrar) f.repo.pagoTransferenciaDisponible = false;
  const original = f.repo.createOrderIdempotent.bind(f.repo);
  vi.spyOn(f.repo, "createOrderIdempotent").mockImplementation(async (...a) => ({ ...(await original(...a)), orderNumber: 4521 }));

  const base = {
    branch_slug: "fco-montejo",
    items: [{ product_id: f.products.cocaCola, product_name: "Coca-Cola", requested_quantity: 3 }],
    canal: op.canal,
    payment_method: op.pago,
    ...(op.canal === "domicilio" ? { colonia_entrega: "Colonia Ficticia", customer_address: "Calle Inventada 123, Colonia Ficticia" } : {}),
    ...(op.efectivoCon !== undefined ? { efectivo_con: op.efectivoCon } : {}),
  };
  const solicitudes: LlmCompletionRequest[] = [];
  const herramientas: Array<{ name: string; content: string }> = [];
  const script = (request: LlmCompletionRequest): LlmCompletionResult => {
    solicitudes.push(request);
    const paso = pasoDelTurno(request);
    const ultimo = [...request.messages].reverse().find((m) => m.role === "user")?.content ?? "";
    if (/quiero/i.test(ultimo)) return paso === 0 ? llamada("cotizar_pedido", base) : texto("Son 3 Coca-Cola, el total es $135. ¿Confirma?");
    if (/gracias/i.test(ultimo)) return texto("Con gusto, aquí seguimos.");
    if (paso === 0) return llamada("confirmar_resumen", {});
    if (paso === 1) return llamada("crear_pedido", { ...base, customer_name: "Cliente Prueba" });
    return texto(op.textoFinal ?? "¡Listo! Su pedido quedó registrado.");
  };
  const gateway = new LlmGateway({ breaker: new CircuitBreaker(new InMemoryCircuitBreakerStore()), budgetStore: new InMemoryBudgetLedgerStore(), budgetLimits: { maxRunUsd: 10, maxTenantDailyUsd: 100 } });
  gateway.registerLadder("default", [new FakeLlmProvider({ id: "guion", script })]);
  gateway.registerLadder("escalated", [new FakeLlmProvider({ id: "esc", script })]);
  const handler = createLlmWhatsAppTurnHandler(f.repo, gateway, { defaultRole: "default", escalatedRole: "escalated", now: () => new Date() });
  const comun = { organizationId: f.organizationId, phone: TELEFONO, customer: { isNew: true as const }, propertyId: null };

  const historial: Array<{ role: "user" | "assistant"; content: string }> = [];
  const enviar = async (contenido: string) => {
    historial.push({ role: "user", content: contenido });
    const r = await handler.handleInboundMessage({ ...comun, messages: [...historial] });
    historial.push({ role: "assistant", content: r.reply });
    return r;
  };
  const t1 = await enviar("Hola, quiero 3 coca cola");
  const t2 = await enviar(`Sí confirmo, pago con ${op.pago}`);
  for (const s of solicitudes) for (const m of s.messages) if (m.role === "tool") herramientas.push({ name: "tool", content: m.content });
  const pedidos = (await f.repo.listOrders(f.organizationId, { propertyIds: null, limit: 100 })).orders;
  return { f, t1, t2, enviar, solicitudes, herramientas, pedidos };
}

/** Todo lo que vio el modelo en una solicitud: sistema, mensajes y herramientas. */
function loQueVioElModelo(s: LlmCompletionRequest): string {
  return JSON.stringify({ system: s.system, messages: s.messages, tools: s.tools });
}

describe("transferencia en el perfil generico con configuracion propia", () => {
  it("los datos solo aparecen al registrar el pedido, los agrega el servidor y el modelo nunca los ve", async () => {
    const { f, t1, t2, enviar, solicitudes, herramientas, pedidos } = await escenario({ config: "grupo", pago: "transferencia", canal: "recoger", datos: "cuenta" });
    expect(t1.reply).not.toContain("Banco Ficticio");
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]!.paymentMethod).toBe("transferencia");
    expect(f.repo.estadoPagoTransferencia(pedidos[0]!.id)).toBe("pendiente");
    expect(t2.reply).toContain(ENCABEZADO_DATOS_TRANSFERENCIA);
    expect(t2.reply).toContain("Banco Ficticio de Prueba");
    expect(t2.reply).toContain("000000000000000000");
    expect(t2.reply).toContain(AVISO_PAGO_PENDIENTE);
    expect(t2.escalacion).toBeUndefined();
    // Ni el prompt, ni los mensajes, ni los resultados de herramientas llevaron los datos.
    for (const s of solicitudes) expect(loQueVioElModelo(s)).not.toContain("Banco Ficticio");
    for (const h of herramientas) expect(h.content).not.toContain("Banco Ficticio");
    // En el turno siguiente el historial que ve el modelo trae la marca, no los datos.
    const antes = solicitudes.length;
    await enviar("gracias");
    const nuevas = solicitudes.slice(antes);
    expect(nuevas.length).toBeGreaterThan(0);
    for (const s of nuevas) {
      expect(loQueVioElModelo(s)).not.toContain("Banco Ficticio");
      expect(loQueVioElModelo(s)).toContain(MARCA_DATOS_TRANSFERENCIA_EN_HISTORIAL);
    }
  });

  it("el prompt y las herramientas ofrecen transferencia; el prompt nunca lleva los datos", async () => {
    const { solicitudes } = await escenario({ config: "grupo", pago: "transferencia", canal: "recoger", datos: "cuenta" });
    const primera = solicitudes[0]!;
    expect(primera.system).toContain(PAGO_POR_TRANSFERENCIA_RULES);
    const crear = primera.tools?.find((t) => t.name === "crear_pedido");
    expect(JSON.stringify(crear?.parameters)).toContain("transferencia");
  });

  it("los datos de la marca mandan sobre los de la cuenta", async () => {
    const { t2 } = await escenario({ config: "grupo", pago: "transferencia", canal: "recoger", datos: "marca" });
    expect(t2.reply).toContain("Banco Ficticio de Prueba");
  });

  it("guarda de salida: un numero de cuenta escrito por el modelo se omite y los datos del servidor quedan intactos", async () => {
    const { t2 } = await escenario({ config: "grupo", pago: "transferencia", canal: "recoger", datos: "cuenta", textoFinal: "¡Listo! Deposite a la CLABE 0121 8000 1234 5678 90 por favor." });
    expect(t2.reply).not.toContain("0121 8000");
    expect(t2.reply).toContain(CUENTA_OMITIDA);
    expect(t2.reply).toContain("000000000000000000");
  });

  it("guarda de salida: «ya recibimos su pago» se reemplaza mientras el pago no este verificado", async () => {
    const { t2 } = await escenario({ config: "grupo", pago: "transferencia", canal: "recoger", datos: "cuenta", textoFinal: "¡Listo! Ya recibimos su pago, gracias." });
    expect(t2.reply).not.toMatch(/recibimos su pago/i);
    expect(t2.reply).toContain(PAGO_SIN_VERIFICAR);
  });

  it("sin datos capturados: el pedido queda pendiente y el turno escala con motivo transferencia", async () => {
    const { f, t2, pedidos } = await escenario({ config: "grupo", pago: "transferencia", canal: "recoger", datos: "ninguno" });
    expect(pedidos).toHaveLength(1);
    expect(f.repo.estadoPagoTransferencia(pedidos[0]!.id)).toBe("pendiente");
    expect(t2.reply).toContain(AVISO_DATOS_POR_ENVIAR);
    expect(t2.reply).not.toContain(ENCABEZADO_DATOS_TRANSFERENCIA);
    expect(t2.escalacion).toEqual({ motivo: "transferencia" });
    expect(f.repo.listCallbackRequests(f.organizationId).some((c) => c.reason === "escalada:transferencia")).toBe(true);
  });

  it("«ya transferi» deja el pedido por_verificar, nunca verificado; solo una persona lo verifica", async () => {
    const { f, enviar, pedidos } = await escenario({ config: "grupo", pago: "transferencia", canal: "recoger", datos: "cuenta" });
    const t3 = await enviar("ya hice la transferencia, aquí está el comprobante");
    expect(t3.reply).toBe(TRANSFERENCIA_REPLY_SIN_POLITICA);
    expect(t3.escalacion).toEqual({ motivo: "transferencia" });
    expect(f.repo.estadoPagoTransferencia(pedidos[0]!.id)).toBe("por_verificar");
    expect(await f.repo.verificarPagoTransferencia(f.organizationId, pedidos[0]!.id)).toEqual({ disponible: true, anterior: "por_verificar" });
    expect(f.repo.estadoPagoTransferencia(pedidos[0]!.id)).toBe("verificado");
  });

  it("con el pago ya verificado por el equipo, la confirmacion del modelo no se toca", async () => {
    const { f, pedidos } = await escenario({ config: "grupo", pago: "transferencia", canal: "recoger", datos: "cuenta" });
    await f.repo.verificarPagoTransferencia(f.organizationId, pedidos[0]!.id);
    const estado = { ...estadoCierreInicial(), perfil: "generico" as const, aceptaTransferencia: true };
    const r = await cerrarTurnoGenerico(f.repo, { organizationId: f.organizationId, phone: TELEFONO, sourceEventId: null, estado }, { reply: "Su pago quedó confirmado." });
    expect(r.reply).toBe("Su pago quedó confirmado.");
  });

  it("base sin la 108: el pedido se registra sin forma de pago (nota de transferencia) y escala para mandar los datos", async () => {
    const { f, t2, pedidos } = await escenario({ config: "grupo", pago: "transferencia", canal: "domicilio", datos: "cuenta", baseSinMigrar: true });
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]!.paymentMethod).toBeNull();
    expect(pedidos[0]!.notes).toContain("Pago: transferencia (por verificar)");
    expect(t2.reply).toContain(AVISO_DATOS_POR_ENVIAR);
    expect(t2.escalacion).toEqual({ motivo: "transferencia" });
    expect(f.repo.getSolicitudesReparto()).toHaveLength(0);
  });
});

describe("transferencia fuera del perfil generico configurado", () => {
  it("PM: crear_pedido con transferencia se rechaza con un mensaje claro y no crea pedido; sus herramientas no ofrecen transferencia", async () => {
    const { f, t2, solicitudes, herramientas, pedidos } = await escenario({ config: "pm", pago: "transferencia", canal: "recoger", datos: "cuenta" });
    expect(pedidos).toHaveLength(0);
    expect(herramientas.some((h) => h.content.includes(TRANSFERENCIA_NO_ACEPTADA))).toBe(true);
    expect(t2.reply).not.toContain("Banco Ficticio");
    expect(f.repo.getSolicitudesReparto()).toHaveLength(0);
    for (const s of solicitudes) {
      expect(s.system).not.toContain(PAGO_POR_TRANSFERENCIA_RULES);
      const crear = s.tools?.find((t) => t.name === "crear_pedido");
      expect(JSON.stringify(crear?.parameters)).not.toContain("transferencia");
    }
  });

  it("sin configuracion propia tampoco se acepta", async () => {
    const { pedidos, herramientas, solicitudes } = await escenario({ config: "sin_config", pago: "transferencia", canal: "recoger", datos: "cuenta" });
    expect(pedidos).toHaveLength(0);
    expect(herramientas.some((h) => h.content.includes(TRANSFERENCIA_NO_ACEPTADA))).toBe(true);
    expect(solicitudes[0]!.system).not.toContain(PAGO_POR_TRANSFERENCIA_RULES);
  });
});

describe("solicitud de reparto del perfil generico", () => {
  it("pedido a domicilio: se encola no_disponible con mensaje sin datos personales y se avisa al gerente una vez", async () => {
    const { f, pedidos } = await escenario({ config: "grupo", pago: "efectivo", canal: "domicilio", efectivoCon: 200 });
    expect(pedidos).toHaveLength(1);
    const solicitudes = f.repo.getSolicitudesReparto();
    expect(solicitudes).toHaveLength(1);
    const s = solicitudes[0]!;
    expect(s).toMatchObject({ orderId: pedidos[0]!.id, estado: "no_disponible", motivo: MOTIVO_REPARTO_NO_DISPONIBLE, folio: "4521", colonia: "Colonia Ficticia" });
    expect(s.mensaje).toContain("Colonia Ficticia");
    expect(s.mensaje).toContain("Folio 4521");
    expect(s.mensaje).toContain("efectivo");
    expect(s.mensaje).toContain("cambio de $65");
    expect(s.mensaje).not.toContain("Cliente Prueba");
    expect(s.mensaje).not.toContain("Calle Inventada");
    expect(s.mensaje).not.toContain("9990001111");
    expect(f.repo.notificacionesSolicitudReparto).toEqual([{ organizationId: f.organizationId, propertyId: f.propertyId, clave: `reparto:${pedidos[0]!.id}`, folio: 4521 }]);
  });

  it("pedido para recoger: no se encola nada", async () => {
    const { f, pedidos } = await escenario({ config: "grupo", pago: "efectivo", canal: "recoger" });
    expect(pedidos).toHaveLength(1);
    expect(f.repo.getSolicitudesReparto()).toHaveLength(0);
    expect(f.repo.notificacionesSolicitudReparto).toHaveLength(0);
  });

  it("transferencia a domicilio: el mensaje dice que el pago esta por verificar", async () => {
    const { f } = await escenario({ config: "grupo", pago: "transferencia", canal: "domicilio", datos: "cuenta" });
    expect(f.repo.getSolicitudesReparto()[0]!.mensaje).toMatch(/transferencia por verificar/);
  });

  it("PM: el cierre generico no corre (ni guardas, ni datos, ni solicitud de reparto)", async () => {
    const f = buildRestaurantFixture();
    const order = await createOrder(f.repo, { organizationId: f.organizationId, branchSlug: "fco-montejo", customerName: "Ana", customerPhone: "9990001111", customerAddress: "Calle 80 #30", items: [{ productId: f.products.cocaCola, requestedQuantity: 1 }], source: "web" });
    const estado = estadoCierreInicial();
    estado.pedidos.push({ order: order as Order, input: { canal: "domicilio", colonia_entrega: "Centro" } });
    const turno = { reply: "Cuenta 0121 8000 1234 5678 90, ya recibimos su pago." };
    const r = await cerrarTurnoGenerico(f.repo, { organizationId: f.organizationId, phone: TELEFONO, sourceEventId: null, estado }, turno);
    expect(r).toBe(turno);
    expect(f.repo.getSolicitudesReparto()).toHaveLength(0);
  });
});

describe("avisos de estado al cliente en una cuenta de perfil generico", () => {
  it("preparando, en camino y entregado se encolan igual que en PM (no estan limitados a PM)", async () => {
    const f = buildRestaurantFixture();
    await f.repo.upsertWhatsAppAgentConfig(f.organizationId, null, GRUPO);
    f.repo.seedWhatsAppChannel(f.organizationId, "PHONE_NUMBER_ID_PRUEBA");
    const order = await createOrder(f.repo, { organizationId: f.organizationId, branchSlug: "fco-montejo", customerName: "Ana", customerPhone: "9990001111", customerAddress: "Calle 80 #30", items: [{ productId: f.products.cocaCola, requestedQuantity: 1 }], source: "whatsapp", paymentMethod: "efectivo" });
    for (const status of ["preparando", "en_camino", "entregado"] as const) {
      const r = await notifyCustomerOnOrderStatusChangeCore(f.repo, { ...order, status });
      expect(r.enqueued, status).toBe(true);
    }
    const claves = f.repo.getOutbox().map((o) => o.dedupeKey);
    expect(claves).toEqual(expect.arrayContaining([`order-status:${order.id}:preparando`, `order-status:${order.id}:en_camino`, `order-status:${order.id}:entregado`]));
  });
});

describe("funciones puras", () => {
  it("quita numeros de 16 a 18 digitos (con espacios o guiones) y «CLABE» con numeros; deja telefonos, totales y horas", () => {
    expect(quitarNumerosDeCuenta("tarjeta 4111-1111-1111-1111")).toBe(`tarjeta ${CUENTA_OMITIDA}`);
    expect(quitarNumerosDeCuenta("cuenta 012180001234567890")).toBe(`cuenta ${CUENTA_OMITIDA}`);
    expect(quitarNumerosDeCuenta("CLABE: 1234")).toContain(CUENTA_OMITIDA);
    expect(quitarNumerosDeCuenta("CLABE: 1234")).not.toContain("1234");
    const normal = "Total $1,234.50 a las 12:30, teléfono 9991234567, folio #4521.";
    expect(quitarNumerosDeCuenta(normal)).toBe(normal);
  });

  it("detecta y reemplaza afirmaciones de pago recibido, no las condicionales", () => {
    expect(afirmaPagoRecibido("Pago confirmado, gracias")).toBe(true);
    expect(afirmaPagoRecibido("Ya quedó pagado su pedido")).toBe(true);
    expect(afirmaPagoRecibido("Su transferencia fue recibida")).toBe(true);
    expect(afirmaPagoRecibido("Cuando recibamos su pago le confirmamos")).toBe(false);
    expect(quitarAfirmacionDePago("Gracias. Ya recibimos su pago. Su pedido sale pronto.")).toBe(`Gracias. ${PAGO_SIN_VERIFICAR} Su pedido sale pronto.`);
  });

  it("el mensaje de reparto no lleva nombre, telefono ni direccion y dice «por confirmar» cuando falta un dato", () => {
    const m = mensajeSolicitudReparto({ colonia: null, folio: null, horaListo: null, formaPago: "tarjeta", total: 250 });
    expect(m).toContain("colonia por confirmar");
    expect(m).toContain("listo por confirmar");
    expect(m).toContain("llevar terminal");
  });
});
