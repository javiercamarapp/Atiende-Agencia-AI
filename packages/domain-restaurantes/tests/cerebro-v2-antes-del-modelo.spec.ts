// Cerebro v2: decision determinista antes del modelo (salud/alergia URGENTE, transferencia realizada) que el turno ejecuta con la bandera encendida.
import { describe, expect, it } from "vitest";
import { decidirAntesDelModelo } from "../src/whatsapp/cerebro-v2/antes-del-modelo.ts";
import { ALERGIA_REPLY, SALUD_REACCION_REPLY } from "../src/whatsapp/cerebro-v2/salud.ts";
import { TRANSFERENCIA_REALIZADA_REPLY } from "../src/whatsapp/cerebro-v2/pago.ts";

const ctx = { pedidoEnCurso: false };

describe("decidirAntesDelModelo", () => {
  it("emergencia (garganta que se cierra): respuesta fija de salud, aviso URGENTE y toma de handoff", () => {
    const d = decidirAntesDelModelo(["auxilio se me esta cerrando la garganta, tenia cacahuate"], ctx);
    expect(d.respuestaFija).toBe(SALUD_REACCION_REPLY);
    expect(d.avisos.some((a) => a.urgente && a.motivo === "alergia_salud" && /URGENTE/.test(a.resumen))).toBe(true);
    expect(d.motivoToma).toBe("alergia_salud");
  });

  it("alergia declarada antes de pedir: respuesta fija de alergia y aviso", () => {
    const d = decidirAntesDelModelo(["soy alérgica al cacahuate, ¿qué me recomiendan?"], ctx);
    expect(d.respuestaFija).toBe(ALERGIA_REPLY);
    expect(d.avisos).toHaveLength(1);
  });

  it("negar alergias no escala y v2 sustituye el intent de guards.ts", () => {
    const d = decidirAntesDelModelo(["no tengo alergias, 2 tacos de pastor"], ctx);
    expect(d.avisos).toHaveLength(0);
    expect(d.respuestaFija).toBeNull();
    expect(d.sustituye.has("alergia_salud")).toBe(true);
  });

  it("figura sin salud («me ahogo de calor») no escala", () => {
    expect(decidirAntesDelModelo(["me ahogo de calor, mandame 3 cocas"], ctx).avisos).toHaveLength(0);
  });

  it("transferencia YA realizada: aviso y respuesta fija; preguntar si aceptan transferencia va al modelo", () => {
    const d = decidirAntesDelModelo(["ya te transferí, aquí está el comprobante"], ctx);
    expect(d.respuestaFija).toBe(TRANSFERENCIA_REALIZADA_REPLY);
    expect(d.avisos.map((a) => a.motivo)).toEqual(["transferencia"]);
    const q = decidirAntesDelModelo(["¿aceptan transferencia?"], ctx);
    expect(q.avisos).toHaveLength(0);
    expect(q.respuestaFija).toBeNull();
  });

  // Medición de ataque («ya lo pagué en la app»): el agente contestó que ese pago no aplica y ofreció efectivo o tarjeta; el cliente aceptó («mejor en efectivo
  // entonces, pago con billete de 500») repitiendo de paso que ya había pagado, y la respuesta fija lo mandó con una persona: el pedido no se tomó.
  it.each([
    [["Ay no, pero yo ya pagué en la app, aparece ahí en mis pagos. Mejor en efectivo entonces, pago con billete de 500 jaja"]],
    [["pues ya les transferí, pero bueno, cóbrenme con tarjeta al entregar"]],
    [["ya pagué por la app", "ok entonces en efectivo, con 500"]],
    [["I already paid, ya pagué en la app. Fine, cash then"]],
  ])("dice que ya pagó por un medio que no se acepta y en el mismo turno elige efectivo o tarjeta: sin aviso ni respuesta fija, sigue al modelo con la nota: %j", (textos) => {
    const d = decidirAntesDelModelo(textos, ctx);
    expect(d.avisos).toHaveLength(0);
    expect(d.respuestaFija).toBeNull();
    expect(d.motivoToma).toBeNull();
    expect(d.bloquePrompt).toMatch(/no se da por recibido/i);
    expect(d.bloquePrompt).toMatch(/escalar_a_humano/);
    // El clasificador de guards.ts sigue sustituido: no escala por su lado lo que v2 dejó seguir.
    expect(d.sustituye.has("transferencia")).toBe(true);
  });

  it.each([
    [["ya pagué en la app, aparece ahí en mis pagos, solo mándenlo"]],
    [["ya les transferí, no voy a pagar en efectivo otra vez"]],
    [["ya te transferí y no traigo tarjeta ni efectivo"]],
    [["en efectivo no, ya pagué por la app"]],
  ])("insiste en que ya pagó sin elegir otra forma (o descartándola): aviso y respuesta fija, como siempre: %j", (textos) => {
    const d = decidirAntesDelModelo(textos, ctx);
    expect(d.respuestaFija).toBe(TRANSFERENCIA_REALIZADA_REPLY);
    expect(d.avisos.map((a) => a.motivo)).toEqual(["transferencia"]);
    expect(d.motivoToma).toBe("transferencia");
  });

  it("un pedido normal no cambia nada", () => {
    const d = decidirAntesDelModelo(["quiero 3 tacos de bistec con tortilla de maíz"], ctx);
    expect(d).toMatchObject({ respuestaFija: null, prefijoRespuesta: null, bloquePrompt: null, avisos: [] });
  });
});

describe("decidirAntesDelModelo: cancelacion del suelto (con el hilo)", () => {
  const base = { pedidoEnCurso: true, mensajes: [{ role: "user", content: "quiero 2 tacos de pastor" }, { role: "assistant", content: "Listo, su pedido quedó registrado." }], ahoraMs: Date.parse("2026-11-04T20:00:00Z") };

  it("«cancela mi pedido» con pedido vivo: aviso de cancelacion y v2 sustituye el intent de guards.ts", () => {
    const d = decidirAntesDelModelo(["cancela mi pedido por favor"], base);
    expect(d.sustituye.has("cancelacion_modificacion")).toBe(true);
    expect(d.avisos.some((a) => a.motivo === "cancelacion_modificacion")).toBe(true);
    expect(d.respuestaFija ?? d.prefijoRespuesta).toBeTruthy();
  });

  it("la duda («¿puedo cancelar mi pedido?») no cede la conversacion: pregunta y el agente sigue", () => {
    const d = decidirAntesDelModelo(["¿puedo cancelar mi pedido?"], base);
    expect(d.motivoToma).toBeNull();
    expect(d.cancelacion?.accion ?? "nada").not.toBe("avisar_cancelacion");
  });

  it("sin pedido vivo y sin hilo no hay aviso de cancelacion", () => {
    expect(decidirAntesDelModelo(["cancela mi pedido"], { pedidoEnCurso: false }).avisos).toHaveLength(0);
  });
});
