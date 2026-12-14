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
    return { repo, escalar, abiertos, pasan };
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
