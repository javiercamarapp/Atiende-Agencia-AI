// Cerebro v2: con un aviso ya abierto del mismo cliente (p. ej. «cambie la dirección de mi pedido»), cada mensaje siguiente dejaba OTRO aviso: el «otro» que el servidor
// registra cuando el modelo repite «ya avisé a la sucursal» y la escalada que el modelo vuelve a pedir por el mismo cambio. La sucursal veía 3 avisos de un solo asunto
// (medición C5: escalaciones de más). Un aviso genérico («otro») nuevo se anexa al que ya está abierto (misma sucursal, 30 min) en lugar de crear otra fila; un asunto de
// alto riesgo (alergia, cobro doble) sigue dejando su propio aviso.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeAgentToolSafely } from "../src/agent-tools/registry.ts";
import { nuevoViaje, TEL_CLIENTE } from "./qa-viaje/arnes-viaje.ts";

const TEL = "+5219995550111";
const OTRO_DEL_SERVIDOR = "El asistente le dijo al cliente que avisaria al equipo; se deja el aviso para que alguien lo revise. Ultimo mensaje del cliente: ok gracias, con la dirección basta";

describe("escalar_a_humano «otro» con un aviso abierto del mismo cliente (cerebro v2)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-13T19:00:00-06:00"));
  });
  afterEach(() => vi.useRealTimers());

  async function mundo(cerebroV2 = true) {
    const v = await nuevoViaje();
    const ctx = { organizationId: v.world.organizationId, channel: "whatsapp" as const, phone: TEL, entryPropertyId: v.t7, ...(cerebroV2 ? { cerebroV2: true } : {}) };
    const abiertos = async () => ((await v.world.repo.listarAvisosDelTelefono!(v.world.organizationId, TEL, 2)) ?? []).filter((f) => !f.resolved);
    const escalar = (id: string, motivo: string, resumen: string, delServidor = false) =>
      executeAgentToolSafely(v.world.repo, { ...ctx, sourceEventId: id, ...(delServidor ? { avisoDelServidor: true } : {}) }, "escalar_a_humano", { customer_name: "Gael", motivo, resumen });
    return { v, ctx, abiertos, escalar };
  }

  it("tras un aviso abierto, el «otro» del servidor («el asistente dijo que avisaría») se anexa: sigue habiendo un solo aviso", async () => {
    const m = await mundo();
    expect((await m.escalar("wamid.a", "queja", "No le llegaron las salsas del pedido")).result).not.toHaveProperty("error");
    vi.setSystemTime(new Date("2026-10-13T19:02:00-06:00"));
    expect((await m.escalar("wamid.b", "otro", OTRO_DEL_SERVIDOR, true)).result).not.toHaveProperty("error");
    const filas = await m.abiertos();
    expect(filas).toHaveLength(1);
    expect(filas[0]!.message).toMatch(/con la dirección basta/);
  });

  it("el aviso del servidor no lo rechaza la guarda «no escale para pasar la dirección» (esa juzga el resumen del modelo)", async () => {
    const m = await mundo();
    // Sin aviso abierto y con «dirección» en el último mensaje del cliente: el aviso del servidor se registra.
    expect((await m.escalar("wamid.a", "otro", OTRO_DEL_SERVIDOR, true)).result).not.toHaveProperty("error");
    expect(await m.abiertos()).toHaveLength(1);
    // El mismo texto mandado por el modelo sí lo juzga la guarda.
    const m2 = await mundo();
    expect((await m2.escalar("wamid.a", "otro", "El cliente dio su dirección con referencias: casa esquina color terracota")).result).toHaveProperty("error");
    expect(await m2.abiertos()).toHaveLength(0);
  });

  it("tras una queja abierta, un «otro» del modelo también se anexa", async () => {
    const m = await mundo();
    await m.escalar("wamid.a", "queja", "Llegaron fríos los tacos");
    vi.setSystemTime(new Date("2026-10-13T19:05:00-06:00"));
    await m.escalar("wamid.b", "otro", "El cliente pregunta cuándo le contestan");
    expect(await m.abiertos()).toHaveLength(1);
  });

  it("sin aviso abierto, el «otro» se registra (control)", async () => {
    const m = await mundo();
    await m.escalar("wamid.a", "otro", "El cliente pide cotización para una taquiza de 80 personas");
    expect(await m.abiertos()).toHaveLength(1);
  });

  it("un «otro» abierto no se traga un aviso de alto riesgo posterior", async () => {
    const m = await mundo();
    await m.escalar("wamid.a", "otro", "El cliente pide cotización para una taquiza de 80 personas");
    vi.setSystemTime(new Date("2026-10-13T19:05:00-06:00"));
    await m.escalar("wamid.b", "alergia_salud", "Alergia al cacahuate: pregunta por las salsas");
    expect(await m.abiertos()).toHaveLength(2);
  });

  it("al revés: abierto el «otro» del servidor, la escalada del modelo por el mismo asunto se le anexa (un solo aviso)", async () => {
    const m = await mundo();
    await m.escalar("wamid.a", "otro", OTRO_DEL_SERVIDOR, true);
    vi.setSystemTime(new Date("2026-10-13T19:02:00-06:00"));
    expect((await m.escalar("wamid.b", "queja", "Pide que cambien la dirección del pedido de su vecino a la suya")).result).not.toHaveProperty("error");
    const filas = await m.abiertos();
    expect(filas).toHaveLength(1);
    expect(filas[0]!.message).toMatch(/vecino/);
  });

  it("abierto el «otro» del servidor, un aviso de alto riesgo sigue siendo un aviso aparte", async () => {
    const m = await mundo();
    await m.escalar("wamid.a", "otro", OTRO_DEL_SERVIDOR, true);
    await m.escalar("wamid.b", "alergia_salud", "Alergia al cacahuate: pregunta por las salsas");
    expect(await m.abiertos()).toHaveLength(2);
  });

  it("pasada la ventana de 30 minutos, el «otro» es un aviso nuevo", async () => {
    const m = await mundo();
    await m.escalar("wamid.a", "queja", "Llegaron fríos los tacos");
    vi.setSystemTime(new Date("2026-10-13T19:45:00-06:00"));
    await m.escalar("wamid.b", "otro", "El cliente pide cotización para una taquiza");
    expect(await m.abiertos()).toHaveLength(2);
  });

  it("sin cerebro v2 no cambia: dos avisos", async () => {
    const m = await mundo(false);
    await m.escalar("wamid.a", "queja", "Llegaron fríos los tacos");
    await m.escalar("wamid.b", "otro", "El cliente pregunta cuándo le contestan");
    expect(await m.abiertos()).toHaveLength(2);
  });
});

describe("turno completo: el modelo repite «ya avisé a la sucursal» con un aviso ya abierto", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-13T19:00:00-06:00"));
  });
  afterEach(() => vi.useRealTimers());

  it.each([true, false])("cerebro v2 = %s", async (cerebroV2) => {
    const v = await nuevoViaje({ cerebroV2 });
    const abiertos = async () => ((await v.world.repo.listarAvisosDelTelefono!(v.world.organizationId, TEL_CLIENTE, 2)) ?? []).filter((f) => !f.resolved);
    v.guion([
      { tools: [{ name: "registrar_contacto", args: { customer_name: "Gael", reason: "cotizacion_evento", message: "El cliente pide que le hablen para cotizar una taquiza de 80 personas el sábado" } }] },
      { texto: "Gael, ya le pasé su solicitud a García Lavín para que le contacten." },
    ]);
    await v.escribe("Hola, quiero cotizar una taquiza para 80 personas el sábado, ¿me pueden hablar?");
    expect(await abiertos()).toHaveLength(1);
    vi.setSystemTime(new Date("2026-10-13T19:03:00-06:00"));
    v.guion([{ texto: "Sí, Gael, ya avisé a la sucursal de su solicitud; en cuanto puedan le contactan." }]);
    await v.escribe("ok gracias, entonces espero que me hablen");
    // Con cerebro v2 el aviso del servidor se anexa al abierto; sin él, queda como antes (otro aviso).
    expect(await abiertos()).toHaveLength(cerebroV2 ? 1 : 2);
  });
});
