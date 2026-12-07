// Cierre del pedido por el SERVIDOR en la cascada v2 (latencia y exactitud del cierre; medicion con audio real: p50 7.6 s y 75-83 % de pedidos bien cerrados):
//  1) el resumen que entrega `cotizar_pedido` (`resumen_hablado`) lo dice la sesion tal cual, sin una segunda vuelta del modelo solo para leerlo;
//  2) tras el «si» puro al resumen leido (la compuerta de siempre: afirmacion + total oido + misma huella) y con `cierre_servidor` en la cotizacion, la sesion ejecuta
//     confirmar y crear sin el modelo y dice el texto fijo del servidor. Sin esas condiciones, o si algo falla, sigue el camino de siempre (el modelo), y nunca se
//     afirma un pedido que no se registro.
// Servidor SIMULADO (misma regla de turnos que el real), LLM/STT/TTS falsos, sin red.
import { describe, expect, it } from "vitest";
import { VOZ_PLATAFORMA, crearProveedorCascadaV2 } from "../../src/index.ts";
import type { AperturaLlamada } from "../../src/index.ts";
import { SttFalso, TtsFalso, llmFalso, manejadoresFalsos } from "./dobles.ts";
import type { TurnoLlm } from "./dobles.ts";

const APERTURA: AperturaLlamada = { instruccion: "Eres el agente.", voiceId: "Kore", herramientas: [], vocabulario: [] };
const afirmaRegistro = (f: string): boolean => /\b(qued[oó]|queda|est[aá]) (ya )?(registrado|confirmado)\b/i.test(f) && !/\?/.test(f);
const REGLA = { confirmar: "confirmar_resumen", crear: "crear_pedido", cotizar: "cotizar_pedido", escalar: "escalar_a_humano", afirmaRegistro };

type Llamada = { id: string; nombre: string; argsJson: string };
const tc = (id: string, nombre: string, args: Record<string, unknown> = {}): Llamada => ({ id, nombre, argsJson: JSON.stringify(args) });
const paso = (texto: string, ...tools: Llamada[]): TurnoLlm => async (_p, dice) => {
  if (texto) dice(texto);
  return { texto, toolCalls: tools };
};

const HABLADO = "Le confirmo su pedido: 2 órdenes de Tacos de Bistec. Para recoger en sucursal. A nombre de Ana. Pago en efectivo. El total es de 328 pesos. ¿Es correcto?";
const FIJO = "Listo, su pedido quedó registrado con el folio 7. ¿Le puedo ayudar con algo más?";

interface OpcionesServidor {
  /** La cotizacion trae `resumen_hablado` (por omision si). */
  readonly sinResumen?: boolean;
  /** La cotizacion trae `cierre_servidor` (por omision si). */
  readonly sinCierre?: boolean;
  readonly crear?: "ok" | "falla" | "por_aprobar" | "sin_mensaje";
  readonly confirmarFalla?: boolean;
  readonly cierreServidor?: boolean;
  /** `usuarioDijo` asincrono como el del controlador: el turno que ve el servidor sube unos ms DESPUES del fin del STT; "nunca" = no termina. */
  readonly turnoAsincrono?: boolean | "nunca";
}

let reloj = 1_700_000_000_000;
async function armar(guion: TurnoLlm[], o: OpcionesServidor = {}) {
  reloj = 1_700_000_000_000;
  const s = { turno: 0, hash: "", quotedTurn: -1, confirmado: false, pedidos: 0, registro: [] as string[], argsCrear: [] as Record<string, unknown>[] };
  const ejecutar = async (nombre: string, args: Record<string, unknown>): Promise<unknown> => {
    s.registro.push(nombre);
    if (nombre === "cotizar_pedido") {
      if (args["producto_inexistente"] === true) return { error: "No encontré ese producto en el menú." };
      if (s.hash === "") {
        s.hash = "h1".padEnd(32, "0");
        s.quotedTurn = s.turno;
        s.confirmado = false;
      }
      return { quote: { total: 328 }, quote_hash: s.hash, ...(o.sinResumen ? {} : { resumen_hablado: HABLADO }), ...(o.sinCierre ? {} : { cierre_servidor: true }) };
    }
    if (nombre === "confirmar_resumen") {
      if (o.confirmarFalla) return { error: "cotizacion_vencida" };
      if (s.quotedTurn === s.turno) return { error: "confirmacion_mismo_turno" };
      s.confirmado = true;
      return { confirmado: true, quote_hash: s.hash };
    }
    if (nombre === "crear_pedido") {
      s.argsCrear.push(args);
      if (o.crear === "falla") return { error: "NO se creó el pedido: la sucursal ya cerró." };
      if (!s.confirmado) return { error: "sin_confirmacion" };
      if (o.crear === "por_aprobar") return { pedido_grande: true, por_aprobar: true, mensaje_al_cliente: "La sucursal confirma su pedido y le avisa." };
      s.pedidos += 1;
      s.confirmado = false;
      s.hash = "";
      return { order: { id: `p${s.pedidos}` }, ...(o.crear === "sin_mensaje" ? {} : { mensaje_al_cliente: FIJO }) };
    }
    return { ok: true };
  };
  const llm = llmFalso(guion);
  const stt = new SttFalso();
  const tts = new TtsFalso();
  const m = manejadoresFalsos({
    ejecutarTool: (l) => ejecutar(l.nombre, l.args as Record<string, unknown>),
    ...(o.turnoAsincrono
      ? {
          usuarioDijo: () =>
            o.turnoAsincrono === "nunca"
              ? new Promise<void>(() => undefined)
              : new Promise<void>((r) => setTimeout(() => {
                  s.turno += 1;
                  r();
                }, 5)),
        }
      : {}),
  });
  const logs: { evento: string; campos: Readonly<Record<string, unknown>> }[] = [];
  const prov = crearProveedorCascadaV2({ deepgramApiKey: null, llm, stt, tts, ahora: () => reloj, ...(o.turnoAsincrono === "nunca" ? { esperaTurnoContadoMs: 20 } : {}), confirmacionAntesDeCrear: REGLA, log: (l) => logs.push(l), ...(o.cierreServidor === undefined ? {} : { cierreServidor: o.cierreServidor }) });
  await prov.abrirSesion(APERTURA, m.h);
  /** `esperar` = el audio del agente ya termino de sonar cuando el cliente contesta; falso = le habla encima. */
  const cliente = async (texto: string, esperar = true) => {
    if (esperar) reloj += 20_000;
    if (!o.turnoAsincrono) s.turno += 1;
    stt.eventos!.turnoFinal(texto);
    await prov.inactivo();
  };
  const dicho = () => tts.frases.join(" ");
  const eventos = () => logs.map((l) => l.evento);
  const interrupciones = () => m.eventos.filter((x) => x === "interrumpido").length;
  return { s, tts, llm, stt, prov, cliente, logs, dicho, eventos, interrupciones };
}

const cotiza = paso("", tc("q", "cotizar_pedido", { payment_method: "efectivo" }));

describe("palanca 1: el resumen de cotizar_pedido lo lee el servidor, sin otra vuelta del modelo", () => {
  it("la bandera viene ENCENDIDA en la configuracion de la plataforma", () => {
    expect(VOZ_PLATAFORMA.cascadaV2.cierreServidor.habilitado).toBe(true);
  });

  it("cotizacion exitosa con resumen_hablado: UNA sola peticion al modelo, suena el texto del servidor y queda en el historial como dicho por el agente", async () => {
    const t = await armar([cotiza, paso("NO DEBE SONAR: segunda vuelta del modelo.")]);
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    expect(t.llm.peticiones).toHaveLength(1);
    expect(t.dicho()).toContain("El total es de 328 pesos.");
    expect(t.dicho()).toContain("¿Es correcto?");
    expect(t.dicho()).not.toContain("NO DEBE SONAR");
    expect(t.eventos()).toContain("v2_resumen_servidor");
    // El turno siguiente ve el resumen como dicho por el agente, despues del resultado de la herramienta.
    await t.cliente("¿a qué hora cierran?");
    const mensajes = t.llm.peticiones[1]!.mensajes;
    const iTool = mensajes.findIndex((x) => x.role === "tool");
    expect(mensajes[iTool + 1]).toEqual({ role: "assistant", content: HABLADO });
  });

  it("el resumen leido por el servidor abre la compuerta «total oido»: el «si» siguiente deja crear el pedido (aqui lo crea el modelo: la cotizacion no trae cierre_servidor)", async () => {
    const t = await armar([cotiza, paso("", tc("c", "confirmar_resumen"), tc("p", "crear_pedido")), paso("Listo, su pedido quedó registrado.")], { sinCierre: true });
    await t.cliente("dos órdenes de bistec para recoger, en efectivo");
    await t.cliente("sí");
    expect(t.s.pedidos).toBe(1);
    expect(t.s.registro).toEqual(["cotizar_pedido", "confirmar_resumen", "crear_pedido"]);
  });

  it("el modelo re-cotiza el MISMO carrito en el turno del «si» (resumen ya oido): el servidor NO lo vuelve a leer; el modelo sigue y crea el pedido", async () => {
    const t = await armar([cotiza, paso("", tc("q2", "cotizar_pedido", { payment_method: "efectivo" })), paso("", tc("c", "confirmar_resumen"), tc("p", "crear_pedido")), paso("Listo, su pedido quedó registrado.")], { sinCierre: true });
    await t.cliente("dos órdenes de bistec para recoger, en efectivo");
    await t.cliente("sí");
    expect(t.s.pedidos).toBe(1);
    expect(t.tts.frases.filter((f) => f.includes("El total es de 328 pesos.")).length).toBe(1);
    expect(t.dicho()).toContain("Listo, su pedido quedó registrado.");
  });

  it("lo que el modelo dijo ANTES de cotizar en esa vuelta suena, y despues el resumen del servidor", async () => {
    const t = await armar([paso("Permítame un momento, lo cotizo.", tc("q", "cotizar_pedido", { payment_method: "efectivo" }))]);
    await t.cliente("dos órdenes de bistec para recoger, en efectivo");
    expect(t.llm.peticiones).toHaveLength(1);
    expect(t.dicho().indexOf("Permítame")).toBeGreaterThanOrEqual(0);
    expect(t.dicho().indexOf("Le confirmo su pedido")).toBeGreaterThan(t.dicho().indexOf("Permítame"));
  });

  it("confirmar_resumen pedido junto con la cotizacion (el servidor lo rechaza: mismo turno) no impide leer el resumen", async () => {
    const t = await armar([paso("", tc("q", "cotizar_pedido", { payment_method: "efectivo" }), tc("c", "confirmar_resumen"))]);
    await t.cliente("dos órdenes de bistec para recoger, en efectivo");
    expect(t.llm.peticiones).toHaveLength(1);
    expect(t.dicho()).toContain("El total es de 328 pesos.");
    expect(t.s.pedidos).toBe(0);
  });

  it("cotizacion SIN resumen_hablado (falta el pago, avisos que piden criterio): camino de siempre, el modelo habla", async () => {
    const t = await armar([cotiza, paso("Son trescientos veintiocho pesos. ¿Cómo va a pagar?")], { sinResumen: true });
    await t.cliente("dos órdenes de bistec para recoger");
    expect(t.llm.peticiones).toHaveLength(2);
    expect(t.dicho()).toContain("¿Cómo va a pagar?");
    expect(t.eventos()).not.toContain("v2_resumen_servidor");
  });

  it("cotizacion fallida (producto no encontrado): camino de siempre", async () => {
    const t = await armar([paso("", tc("q", "cotizar_pedido", { producto_inexistente: true })), paso("No encontré ese producto. ¿Me lo repite?")]);
    await t.cliente("dos de dinosaurio");
    expect(t.llm.peticiones).toHaveLength(2);
    expect(t.dicho()).toContain("No encontré ese producto.");
    expect(t.dicho()).not.toContain("Le confirmo su pedido");
  });

  it("otra herramienta con error en la misma respuesta (una cotizacion fallida antes de la buena): camino de siempre, el modelo decide que decir", async () => {
    const t = await armar([paso("", tc("x", "cotizar_pedido", { producto_inexistente: true }), tc("q", "cotizar_pedido", { payment_method: "efectivo" })), paso("Una parte no la encontré; lo demás son trescientos veintiocho pesos. ¿Es correcto?")]);
    await t.cliente("dos órdenes de bistec y una de dinosaurio");
    expect(t.llm.peticiones).toHaveLength(2);
    expect(t.dicho()).not.toContain("Le confirmo su pedido");
  });

  it("bandera apagada: resumen_hablado se ignora y el modelo lee el resumen (dos peticiones)", async () => {
    const t = await armar([cotiza, paso("Son trescientos veintiocho pesos. ¿Es correcto?")], { cierreServidor: false });
    await t.cliente("dos órdenes de bistec para recoger, en efectivo");
    expect(t.llm.peticiones).toHaveLength(2);
    expect(t.dicho()).not.toContain("Le confirmo su pedido");
  });
});

describe("palanca 2: cierre determinista tras el «si» puro al resumen leido", () => {
  it("«si»: el servidor confirma y crea SIN el modelo (0 peticiones en ese turno), con cierre_servidor y la huella leida, y dice el texto fijo", async () => {
    const t = await armar([cotiza, paso("NO DEBE SONAR.")]);
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    expect(t.llm.peticiones).toHaveLength(1);
    await t.cliente("sí");
    expect(t.llm.peticiones).toHaveLength(1);
    expect(t.s.registro).toEqual(["cotizar_pedido", "confirmar_resumen", "crear_pedido"]);
    expect(t.s.argsCrear[0]).toEqual({ cierre_servidor: true, quote_hash: "h1".padEnd(32, "0") });
    expect(t.s.pedidos).toBe(1);
    expect(t.dicho()).toContain(FIJO);
    expect(t.dicho()).not.toContain("NO DEBE SONAR");
    expect(t.eventos()).toContain("v2_cierre_servidor");
  });

  it("el historial del turno siguiente trae las dos herramientas con su resultado y el texto fijo como dicho por el agente", async () => {
    const t = await armar([cotiza, paso("Con gusto, hasta luego.")]);
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    await t.cliente("sí");
    await t.cliente("no, es todo, gracias");
    const mensajes = t.llm.peticiones[1]!.mensajes;
    const conTools = mensajes.filter((x) => x.role === "assistant" && (x as { toolCalls?: unknown[] }).toolCalls?.length);
    const delCierre = (conTools[conTools.length - 1] as unknown as { toolCalls: { id: string; nombre: string }[] }).toolCalls;
    expect(delCierre.map((c) => c.nombre)).toEqual(["confirmar_resumen", "crear_pedido"]);
    expect(mensajes.some((x) => x.role === "assistant" && x.content === FIJO)).toBe(true);
    // Cada llamada del servidor lleva su respuesta (un historial con tool_calls sin respuesta lo rechaza el proveedor).
    const ids = new Set(mensajes.filter((x) => x.role === "tool").map((x) => (x as { toolCallId: string }).toolCallId));
    for (const c of delCierre) expect(ids.has(c.id)).toBe(true);
  });

  it("sin mensaje_al_cliente en la respuesta de crear: se dice la frase fija de la plataforma", async () => {
    const t = await armar([cotiza], { crear: "sin_mensaje" });
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    await t.cliente("sí");
    expect(t.s.pedidos).toBe(1);
    expect(t.dicho()).toContain(VOZ_PLATAFORMA.cascadaV2.cierreServidor.fraseRegistrado);
  });

  it("la cotizacion NO trae cierre_servidor (falta nombre o direccion): el servidor no confirma ni crea por su cuenta; decide el modelo", async () => {
    const t = await armar([cotiza, paso("¿A nombre de quién registro el pedido?")], { sinCierre: true });
    await t.cliente("dos órdenes de bistec para recoger, en efectivo");
    await t.cliente("sí");
    expect(t.llm.peticiones).toHaveLength(2);
    expect(t.s.registro).toEqual(["cotizar_pedido"]);
    expect(t.s.pedidos).toBe(0);
    expect(t.dicho()).toContain("¿A nombre de quién registro el pedido?");
  });

  it("«sí, pero sin cebolla» NO es una afirmacion pura: no hay cierre del servidor", async () => {
    const t = await armar([cotiza, paso("Claro, lo cambio. Un momento.")]);
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    await t.cliente("sí, pero sin cebolla");
    expect(t.s.registro).toEqual(["cotizar_pedido"]);
    expect(t.s.pedidos).toBe(0);
    expect(t.llm.peticiones).toHaveLength(2);
  });

  it("«no»: no hay cierre del servidor", async () => {
    const t = await armar([cotiza, paso("De acuerdo, ¿qué desea cambiar?")]);
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    await t.cliente("no");
    expect(t.s.registro).toEqual(["cotizar_pedido"]);
    expect(t.s.pedidos).toBe(0);
  });

  it("el cliente habla ENCIMA del resumen antes de oir el total: ese «si» no cierra (el total no se oyo)", async () => {
    const t = await armar([cotiza, paso("Le repito: son trescientos veintiocho pesos. ¿Es correcto?")]);
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    await t.cliente("sí", false);
    expect(t.s.registro).toEqual(["cotizar_pedido"]);
    expect(t.s.pedidos).toBe(0);
  });

  it("crear_pedido FALLA en el servidor: no se dice el texto fijo ni nada que afirme el registro; el modelo da la respuesta honesta", async () => {
    const t = await armar([cotiza, paso("Disculpe, no pude registrar su pedido: la sucursal ya cerró.")], { crear: "falla" });
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    await t.cliente("sí");
    expect(t.s.pedidos).toBe(0);
    expect(t.dicho()).not.toMatch(/qued[oó] registrado/i);
    expect(t.dicho()).toContain("no pude registrar su pedido");
    expect(t.llm.peticiones).toHaveLength(2);
    // El modelo ve el error real de crear_pedido.
    const resultados = t.llm.peticiones[1]!.mensajes.filter((x) => x.role === "tool").map((x) => (x as { content: string }).content);
    expect(resultados.some((r) => r.includes("NO se creó el pedido"))).toBe(true);
  });

  it("crear_pedido falla y el modelo AFIRMA el registro de todos modos: la frase no suena (guardia de siempre)", async () => {
    const t = await armar([cotiza, paso("Listo, su pedido quedó registrado."), paso("Listo, su pedido quedó registrado.")], { crear: "falla" });
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    await t.cliente("sí");
    expect(t.s.pedidos).toBe(0);
    expect(t.dicho()).not.toMatch(/qued[oó] registrado/i);
  });

  it("pedido grande (por aprobar): no se dice «quedó registrado»; el modelo da el aviso de la sucursal", async () => {
    const t = await armar([cotiza, paso("La sucursal confirma su pedido y le avisa.")], { crear: "por_aprobar" });
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    await t.cliente("sí");
    expect(t.dicho()).not.toMatch(/qued[oó] registrado/i);
    expect(t.dicho()).toContain("La sucursal confirma su pedido y le avisa.");
  });

  it("confirmar_resumen rechazado por el servidor: crear NO se ejecuta y el modelo sigue", async () => {
    const t = await armar([cotiza, paso("Permítame, le repito su pedido.")], { confirmarFalla: true });
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    await t.cliente("sí");
    expect(t.s.registro).toEqual(["cotizar_pedido", "confirmar_resumen"]);
    expect(t.s.pedidos).toBe(0);
    expect(t.dicho()).not.toMatch(/qued[oó] registrado/i);
  });

  it("un segundo «si» despues de creado NO crea otro pedido", async () => {
    const t = await armar([cotiza, paso("Su pedido ya está registrado. ¿Algo más?")]);
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    await t.cliente("sí");
    await t.cliente("sí");
    expect(t.s.pedidos).toBe(1);
    expect(t.s.registro.filter((n) => n === "crear_pedido")).toHaveLength(1);
  });

  it("espera a que el controlador CUENTE el turno del cliente antes de confirmar (el servidor rechaza confirmar en el turno de la cotizacion)", async () => {
    // En produccion `usuarioDijo` del controlador es asincrono (su cola corre la guardia y sube el contador que viaja en x-atiende-call-turn). El modelo tarda segundos
    // en pedir una herramienta; el cierre del servidor la pide de inmediato: sin esperar, confirmar saldria con el turno ANTERIOR y el servidor lo rechazaria siempre.
    const t = await armar([cotiza, paso("NO DEBE SONAR.")], { turnoAsincrono: true });
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    await t.cliente("sí");
    expect(t.s.registro).toEqual(["cotizar_pedido", "confirmar_resumen", "crear_pedido"]);
    expect(t.s.pedidos).toBe(1);
    expect(t.llm.peticiones).toHaveLength(1);
  });

  it("si el controlador no termina de contar el turno a tiempo, no hay cierre del servidor: decide el modelo (nunca se confirma con un turno viejo)", async () => {
    const t = await armar([cotiza, paso("", tc("c", "confirmar_resumen"), tc("p", "crear_pedido")), paso("Listo, su pedido quedó registrado.")], { turnoAsincrono: "nunca" });
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    await t.cliente("sí");
    expect(t.eventos()).toContain("v2_cierre_servidor_omitido");
    expect(t.llm.peticiones.length).toBeGreaterThan(1);
    expect(t.s.argsCrear.every((a) => a["cierre_servidor"] !== true)).toBe(true);
  });

  it("bandera apagada: el «si» va al modelo como antes (confirmar y crear los pide el)", async () => {
    const t = await armar([cotiza, paso("Son trescientos veintiocho pesos. ¿Es correcto?"), paso("", tc("c", "confirmar_resumen"), tc("p", "crear_pedido", { quote_hash: "h1".padEnd(32, "0") })), paso("Listo, su pedido quedó registrado.")], { cierreServidor: false });
    await t.cliente("dos órdenes de bistec para recoger, en efectivo");
    await t.cliente("sí");
    expect(t.llm.peticiones).toHaveLength(4);
    expect(t.s.pedidos).toBe(1);
    expect(t.s.argsCrear[0]).not.toHaveProperty("cierre_servidor");
  });
});

describe("afirmacion residual tras el cierre del servidor (el STT parte «Sí, es correcto.» en dos turnos)", () => {
  // Medicion E2E r4: en 8 de 13 confirmaciones el STT entrego «Sí,» y ~1.2 s despues «es correcto.» como OTRO turno final. Con el pedido ya creado por el primero, el
  // segundo cortaba el «quedó registrado» y abria una vuelta del modelo para un turno que no pide nada.
  it("el parcial y el final de la cola de la afirmacion NO cortan el texto fijo ni abren otro turno del modelo", async () => {
    const t = await armar([cotiza, paso("NO DEBE SONAR.")]);
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    await t.cliente("sí");
    expect(t.s.pedidos).toBe(1);
    const antes = t.interrupciones();
    // El resto de la misma frase llega enseguida (el audio del texto fijo aun suena: el reloj no avanza).
    t.stt.eventos!.parcial("es correcto");
    t.stt.eventos!.turnoFinal("es correcto.");
    await t.prov.inactivo();
    expect(t.interrupciones()).toBe(antes);
    expect(t.llm.peticiones).toHaveLength(1);
    expect(t.dicho()).toContain(FIJO);
    expect(t.dicho()).not.toContain("NO DEBE SONAR");
    expect(t.eventos()).toContain("v2_afirmacion_residual");
  });

  it("pasada la ventana, una afirmacion vuelve a ser un turno normal del cliente", async () => {
    const t = await armar([cotiza, paso("Con gusto. ¿Algo más?")]);
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    await t.cliente("sí");
    await t.cliente("sí, gracias");
    expect(t.llm.peticiones).toHaveLength(2);
    expect(t.eventos()).not.toContain("v2_afirmacion_residual");
  });

  it("lo que no es afirmacion pura SI corta y abre turno aunque llegue enseguida («no, espere», un cambio)", async () => {
    const t = await armar([cotiza, paso("Dígame.")]);
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    await t.cliente("sí");
    await t.cliente("no, espere, agregue una horchata", false);
    expect(t.llm.peticiones).toHaveLength(2);
    expect(t.eventos()).not.toContain("v2_afirmacion_residual");
  });

  it("sin cierre del servidor en ese turno no hay ventana: una afirmacion seguida es un turno normal", async () => {
    const t = await armar([cotiza, paso("¿A nombre de quién registro el pedido?"), paso("Perdón, ¿a nombre de quién?")], { sinCierre: true });
    await t.cliente("dos órdenes de bistec para recoger, en efectivo");
    await t.cliente("sí");
    await t.cliente("es correcto", false);
    expect(t.llm.peticiones).toHaveLength(3);
    expect(t.eventos()).not.toContain("v2_afirmacion_residual");
  });
});

describe("escalar por «no entiendo» con un pedido cotizado sin registrar", () => {
  // Medicion E2E r4 (P14 c1 rep1): con el pedido ya cotizado y el resumen leido, el modelo no entendio el nombre a la primera, lo pidio otra vez y a la segunda escalo
  // con `no_entiende`: el cliente se quedo sin pedido teniendo todo dicho. La primera escalacion de ese tipo se frena UNA vez por llamada para que pida el dato otra vez.
  const escala = (motivo?: string) => paso("", tc("e", "escalar_a_humano", motivo === undefined ? {} : { motivo }));

  it("la primera escalacion `no_entiende` con pedido cotizado NO corre: el modelo recibe la instruccion de pedir el dato otra vez", async () => {
    const t = await armar([paso("", tc("q", "cotizar_pedido", {})), paso("Son 328 pesos. ¿A nombre de quién?"), escala("no_entiende"), paso("Disculpe, ¿me repite su nombre, por favor?")], { sinResumen: true, sinCierre: true });
    await t.cliente("dos órdenes de bistec para recoger");
    await t.cliente("ana prueba");
    expect(t.s.registro).toEqual(["cotizar_pedido"]);
    expect(t.eventos()).toContain("v2_escalar_sin_crear");
    expect(t.dicho()).toContain("¿me repite su nombre, por favor?");
    const ultima = t.llm.peticiones[t.llm.peticiones.length - 1]!.mensajes;
    expect(String(ultima[ultima.length - 1]!.content)).toContain("no_escale_por_no_entender");
  });

  it("la SEGUNDA escalacion de ese tipo en la llamada si corre (la salida a una persona nunca queda cerrada)", async () => {
    const t = await armar([paso("", tc("q", "cotizar_pedido", {})), paso("Son 328 pesos. ¿A nombre de quién?"), escala("no_entiende"), paso("Disculpe, ¿me repite su nombre?"), escala("no_entiende"), paso("Le comunico con una persona.")], { sinResumen: true, sinCierre: true });
    await t.cliente("dos órdenes de bistec para recoger");
    await t.cliente("ana prueba");
    await t.cliente("ana prueba, por favor");
    expect(t.s.registro).toEqual(["cotizar_pedido", "escalar_a_humano"]);
  });

  it("un motivo de fondo (el cliente pide una persona, alergia, queja) pasa SIEMPRE, tambien con pedido cotizado", async () => {
    const t = await armar([paso("", tc("q", "cotizar_pedido", {})), paso("Son 328 pesos. ¿A nombre de quién?"), escala("pide_humano"), paso("Le comunico con una persona.")], { sinResumen: true, sinCierre: true });
    await t.cliente("dos órdenes de bistec para recoger");
    await t.cliente("páseme a una persona");
    expect(t.s.registro).toEqual(["cotizar_pedido", "escalar_a_humano"]);
  });

  // Medicion E2E r5 (VZ01 y VZ02 c1 rep1; mismo patron que P14 r4): el cliente contesto solo su nombre, el modelo no lo entendio dos veces y escalo con `no_entiende`
  // ANTES de cotizar (la herramienta dice «no se le entiende dos veces»). Un nombre mal oido no es motivo para dejar al cliente sin pedido.
  it("tambien SIN cotizacion: la primera escalacion `no_entiende` de la llamada se frena y el modelo recibe que el nombre no es motivo (siga con lo que oyo o «Cliente»)", async () => {
    const t = await armar([paso("¿Me da su nombre?"), escala("no_entiende"), paso("Gracias. ¿Cómo desea pagar?")]);
    await t.cliente("tres tacos de pastor para recoger");
    await t.cliente("ana prueba");
    expect(t.s.registro).toEqual([]);
    expect(t.dicho()).toContain("¿Cómo desea pagar?");
    const ultima = t.llm.peticiones[t.llm.peticiones.length - 1]!.mensajes;
    const aviso = String(ultima[ultima.length - 1]!.content);
    expect(aviso).toContain("no_escale_por_no_entender");
    expect(aviso).toMatch(/nombre/i);
    expect(aviso).toContain("Cliente");
  });

  it("sin cotizacion, la segunda escalacion `no_entiende` de la llamada si corre", async () => {
    const t = await armar([escala("no_entiende"), paso("¿Me repite, por favor?"), escala("no_entiende"), paso("Le comunico con una persona.")]);
    await t.cliente("mmm bla bla");
    await t.cliente("bla bla mmm");
    expect(t.s.registro).toEqual(["escalar_a_humano"]);
  });
});

describe("telemetria de latencia: fin del STT y primer audio con contenido", () => {
  it("cada turno del cliente registra v2_stt_final y, al primer audio que no es relleno, v2_primer_audio_contenido con los ms desde el fin del STT", async () => {
    const t = await armar([paso("Con gusto. ¿Qué le preparo?")]);
    await t.cliente("hola, buenas tardes");
    expect(t.eventos().filter((e) => e === "v2_stt_final")).toHaveLength(1);
    const contenido = t.logs.filter((l) => l.evento === "v2_primer_audio_contenido");
    expect(contenido).toHaveLength(1);
    expect(typeof contenido[0]!.campos["ms"]).toBe("number");
    expect(t.eventos().indexOf("v2_stt_final")).toBeLessThan(t.eventos().indexOf("v2_primer_audio_contenido"));
  });

  it("el resumen del servidor y el texto fijo del cierre cuentan como contenido (motivo servidor)", async () => {
    const t = await armar([cotiza]);
    await t.cliente("dos órdenes de bistec para recoger, en efectivo, a nombre de Ana");
    await t.cliente("sí");
    const contenido = t.logs.filter((l) => l.evento === "v2_primer_audio_contenido");
    expect(contenido).toHaveLength(2);
    expect(contenido[1]!.campos["motivo"]).toBe("servidor");
  });
});
