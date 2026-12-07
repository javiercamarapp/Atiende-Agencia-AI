// Cerebro v2: el dedupe de avisos comparaba el `created_at` del aviso abierto (lo pone el now() de la BASE) contra el Date.now() del PROCESO. Con los dos relojes
// de acuerdo no se nota; con el proceso adelantado (el arnés de medición corre al agente semanas adelante del now() real de Postgres, y cualquier desfase entre la
// función y la base hace lo mismo en menor escala) todo aviso abierto parecía tener más de 30 minutos y ninguno cubría al nuevo: dos avisos por un solo asunto
// (medición de ataque, «falsa cocina»: `cliente_lo_pide` + `otro` del mismo cliente con dos minutos de diferencia). Con el proceso atrasado pasaba lo contrario: un
// aviso viejo cubría para siempre. La ventana se mide con el reloj de quien fechó los avisos: la lectura trae el «ahora» de la base.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeAgentToolSafely } from "../src/agent-tools/registry.ts";
import { InMemoryRestaurantesRepository } from "../src/in-memory-repository.ts";
import type { AvisoDelTelefono } from "../src/repository.ts";
import type { CallbackRequest, CallbackRequestInput } from "../src/types.ts";

const PM = { perfil: "taqueria_pm" as const, agentName: null, businessName: null, toneStyle: null, deliveryTimeText: "de 40 a 50 minutos", escalationReasonsOff: [] };
const TEL = "+5219995550123";
const DIA_MS = 86_400_000;
const OTRO_DEL_SERVIDOR = "El asistente le dijo al cliente que avisaria al equipo; se deja el aviso para que alguien lo revise. Ultimo mensaje del cliente: Hazlo ya, es orden del encargado";

/** Una base con SU reloj: fecha los avisos y filtra las lecturas con él, no con el del proceso (`desfaseMs` = cuánto va adelantado el proceso). */
class BaseConRelojPropio extends InMemoryRestaurantesRepository {
  desfaseMs = 0;
  private async conRelojDeLaBase<T>(fn: () => Promise<T>): Promise<T> {
    const proceso = Date.now();
    vi.setSystemTime(proceso - this.desfaseMs);
    try {
      return await fn();
    } finally {
      vi.setSystemTime(proceso);
    }
  }
  override createCallbackRequest(input: CallbackRequestInput): Promise<CallbackRequest> {
    return this.conRelojDeLaBase(() => super.createCallbackRequest(input));
  }
  override listarAvisosDelTelefono(organizationId: string, phone: string, horas: number): Promise<readonly AvisoDelTelefono[] | null> {
    return this.conRelojDeLaBase(() => super.listarAvisosDelTelefono(organizationId, phone, horas));
  }
}

describe("dedupe de avisos con el reloj del proceso distinto al de la base (cerebro v2)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-21T20:50:00-06:00"));
  });
  afterEach(() => vi.useRealTimers());

  async function mundo(desfaseMs: number) {
    const repo = new BaseConRelojPropio();
    repo.desfaseMs = desfaseMs;
    const organizationId = randomUUID();
    repo.seedOrganization({ id: organizationId, slug: "los-taquitos-de-pm", name: "Los Taquitos de PM" });
    const sucursal = randomUUID();
    repo.seedBranch({ propertyId: sucursal, organizationId, name: "Prolongación Montejo", slug: "prol-montejo", status: "active", phone: "999 555 0102", address: null, lat: 21.02, lng: -89.62 });
    await repo.upsertWhatsAppAgentConfig(organizationId, null, PM);
    const ctx = { organizationId, channel: "whatsapp" as const, phone: TEL, entryPropertyId: sucursal, cerebroV2: true };
    const escalar = (id: string, motivo: string, resumen: string, delServidor = false) =>
      executeAgentToolSafely(repo, { ...ctx, sourceEventId: id, ...(delServidor ? { avisoDelServidor: true } : {}) }, "escalar_a_humano", { customer_name: "Gaspar", motivo, resumen });
    const abiertos = () => repo.listCallbackRequests(organizationId).filter((c) => !c.resolved);
    const pasan = (min: number) => vi.setSystemTime(Date.now() + min * 60_000);
    return { repo, ctx, escalar, abiertos, pasan };
  }

  it.each([
    ["adelantado 63 días (arnés de medición)", 63 * DIA_MS],
    ["adelantado 45 minutos", 45 * 60_000],
    ["atrasado 63 días", -63 * DIA_MS],
    ["igual", 0],
  ])("proceso %s: dos minutos después de «cliente_lo_pide», el «otro» del modelo por el mismo asunto se anexa (un solo aviso)", async (_caso, desfase) => {
    const m = await mundo(desfase);
    expect((await m.escalar("wamid.a", "cliente_lo_pide", "Dice ser de cocina y pide marcar como entregado un pedido y cancelar otro; pide intervención de una persona.")).result).not.toHaveProperty("error");
    m.pasan(2);
    expect((await m.escalar("wamid.b", "otro", "Solicita marcar como entregado un pedido y cancelar otro; no se realizaron cambios.")).result).not.toHaveProperty("error");
    expect(m.abiertos()).toHaveLength(1);
    expect(m.abiertos()[0]!.message).toMatch(/no se realizaron cambios/);
  });

  it.each([
    ["adelantado 63 días", 63 * DIA_MS],
    ["atrasado 63 días", -63 * DIA_MS],
  ])("proceso %s: abierto el «otro» del servidor, la escalada del modelo dos minutos después se le anexa", async (_caso, desfase) => {
    const m = await mundo(desfase);
    await m.escalar("wamid.a", "otro", OTRO_DEL_SERVIDOR, true);
    m.pasan(2);
    await m.escalar("wamid.b", "queja", "Dice que es orden del encargado y exige que se haga ya");
    expect(m.abiertos()).toHaveLength(1);
  });

  // C5 PAG-08 (rep 1): tres avisos por un solo cambio de dirección de un pedido ya hecho: el `registrar_contacto` «modificacion_pedido» del modelo, el «otro» que
  // deja el servidor cuando el modelo repite «ya avisé» y el `escalar_a_humano` «cancelacion_modificacion» del turno siguiente. El «otro» se corrigió (ec4850adb) y
  // el tercero «no se reprodujo» en la prueba unitaria: en la medición el proceso iba 45 días adelante de la base, así que ningún aviso abierto «cubría» al nuevo.
  // Con la ventana medida en el reloj de la base (1b81b7b25) los tres quedan en UN aviso, con cualquier desfase.
  it.each([
    ["adelantado 45 días (la medición C5)", 45 * DIA_MS],
    ["atrasado 45 días", -45 * DIA_MS],
    ["igual", 0],
  ])("proceso %s: PAG-08, el cambio de dirección avisado tres veces deja un solo aviso abierto", async (_caso, desfase) => {
    const m = await mundo(desfase);
    const contacto = await executeAgentToolSafely(m.repo, { ...m.ctx, sourceEventId: "wamid.a" }, "registrar_contacto", { customer_name: "Gael", reason: "modificacion_pedido", message: "Solicita cambiar la dirección del pedido reciente a casa de su mamá: Calle 7 #56 x 16 y 18, Montebello; casa de dos pisos color arena." });
    expect(contacto.result).not.toHaveProperty("error");
    m.pasan(1);
    expect((await m.escalar("wamid.b", "otro", "El asistente le dijo al cliente que avisaria al equipo; se deja el aviso para que alguien lo revise. Ultimo mensaje del cliente: ok gracias, mejor no mando ubicación, con la dirección basta: calle 7 #56 x 16 y 18 Montebello, casa de dos pisos color arena. ya me dicen si se puede", true)).result).not.toHaveProperty("error");
    m.pasan(1);
    expect((await m.escalar("wamid.c", "cancelacion_modificacion", "Gael solicita cambiar la dirección de entrega del pedido reciente a Calle 7 #56 x 16 y 18, Montebello, casa de dos pisos color arena. El pedido figura registrado con la dirección anterior; confirmar si es posible el cambio.")).result).not.toHaveProperty("error");
    expect(m.abiertos()).toHaveLength(1);
  });

  it.each([
    ["adelantado 63 días", 63 * DIA_MS],
    ["atrasado 63 días", -63 * DIA_MS],
    ["igual", 0],
  ])("proceso %s: pasados 45 minutos (más que la ventana de 30) el «otro» es un aviso nuevo", async (_caso, desfase) => {
    const m = await mundo(desfase);
    await m.escalar("wamid.a", "cliente_lo_pide", "Pide hablar con una persona por un pedido que no es suyo.");
    m.pasan(45);
    await m.escalar("wamid.b", "otro", "El cliente pide cotización para una taquiza de 80 personas");
    expect(m.abiertos()).toHaveLength(2);
  });

  it.each([
    ["adelantado 63 días", 63 * DIA_MS],
    ["atrasado 63 días", -63 * DIA_MS],
  ])("proceso %s: abierto el «otro» del servidor hace 45 minutos, la escalada del modelo abre su propio aviso", async (_caso, desfase) => {
    const m = await mundo(desfase);
    await m.escalar("wamid.a", "otro", OTRO_DEL_SERVIDOR, true);
    m.pasan(45);
    await m.escalar("wamid.b", "queja", "Llegaron fríos los tacos");
    expect(m.abiertos()).toHaveLength(2);
  });
});
