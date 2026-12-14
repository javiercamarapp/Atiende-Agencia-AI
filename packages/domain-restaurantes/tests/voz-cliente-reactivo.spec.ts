// Ronda 95: con turnos fijos, un modelo real que pregunta en otro orden dejaba la llamada «abandonada» (21 de 30 guiones de Gemini Live).
// El cliente reactivo contesta lo que el agente pregunta con los datos de su guion; aqui se prueba sin red (proveedor falso y servidor local).
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { CLIENTE_SIGUE_AHI, clienteSinDatosQueDar, conversacionOida, crearClienteReactivoVoz, FIN_CLIENTE, guionesParaModeloReal, instruccionClienteReactivo, preguntaPendienteDelAgente, trazaLlamada } from "../src/voz/simulador/cliente-reactivo.ts";
import { correrGuion } from "../src/voz/simulador/correr-guion.ts";
import { GUIONES_ES_MX } from "../src/voz/simulador/guiones-es-mx.ts";
import type { ClienteReactivo } from "@atiende/voice-core/simulador";

const V01 = GUIONES_ES_MX.find((g) => g.id.startsWith("V01"))!;

describe("cliente reactivo de la prueba ciega de voz", () => {
  it("une los pedazos del agente como los oye el cliente y deja fuera las herramientas", () => {
    const oida = conversacionOida([
      { rol: "cliente", texto: "Quiero tacos" },
      { rol: "agente", texto: "Buenas tardes, " },
      { rol: "agente", texto: "¿para recoger o a domicilio?" },
      { rol: "herramienta", texto: "buscar_producto" },
      { rol: "cliente", texto: "A domicilio" },
    ]);
    expect(oida).toBe("Usted: Quiero tacos\nAgente: Buenas tardes, ¿para recoger o a domicilio?\nUsted: A domicilio");
  });

  it("la instruccion trae todo el guion del cliente y prohibe inventar datos", () => {
    const s = instruccionClienteReactivo(["Quiero seis tacos", "Calle sesenta y tres"]);
    expect(s).toContain("1. Quiero seis tacos");
    expect(s).toContain("2. Calle sesenta y tres");
    expect(s).toContain("Nunca invente datos");
    expect(s).toContain(FIN_CLIENTE);
  });

  it("con un cliente que repite lo planeado, el guion da el mismo resultado que con turnos fijos; los turnos extra solo corren con la llamada abierta", async () => {
    const fijo = await correrGuion(V01);
    const llamadas: (string | null)[] = [];
    const eco: ClienteReactivo = {
      async decir({ planeado, guionCliente }) {
        expect(guionCliente.length).toBeGreaterThan(0);
        llamadas.push(planeado);
        return planeado;
      },
    };
    const reactivo = await correrGuion(V01, { clienteReactivo: eco });
    expect(reactivo.resultado).toBe(fijo.resultado);
    expect(reactivo.tools.filter((t) => t.nombre === "crear_pedido").length).toBe(fijo.tools.filter((t) => t.nombre === "crear_pedido").length);
    const voz = V01.turnos.filter((t) => t.kind === "voz" && !t.interrumpe).length;
    expect(llamadas.slice(0, voz).every((p) => p !== null)).toBe(true);
  });

  it("si el guion se acaba con la llamada abierta, el cliente puede seguir hasta el tope de turnos extra", async () => {
    const extras: string[] = [];
    const insistente: ClienteReactivo = {
      turnosExtraMax: 2,
      async decir({ planeado }) {
        if (planeado !== null) return planeado;
        extras.push("extra");
        return "¿Sigue ahí?";
      },
    };
    const guionCorto = { ...V01, turnos: V01.turnos.slice(0, 1) };
    await correrGuion(guionCorto, { clienteReactivo: insistente });
    expect(extras.length).toBeLessThanOrEqual(2);
  });

  it("contra OpenRouter (servidor local): devuelve lo que dice el modelo, cuenta el costo, y con [FIN] cae a lo planeado", async () => {
    let respuesta = "A nombre de Ana Pech";
    const server = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: respuesta } }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.001 } }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const port = (server.address() as { port: number }).port;
      let costo = 0;
      const c = crearClienteReactivoVoz({ apiKey: "k", model: "openai/gpt-6-luna", alCosto: (u) => void (costo += u), baseUrl: `http://127.0.0.1:${port}/api/v1/chat/completions` });
      const entrada = { guionId: "V01", guionCliente: ["Quiero tacos"], transcripcion: [] };
      expect(await c.decir({ ...entrada, planeado: "Quiero tacos" })).toBe("A nombre de Ana Pech");
      expect(costo).toBeCloseTo(0.001);
      respuesta = FIN_CLIENTE;
      expect(await c.decir({ ...entrada, planeado: null })).toBeNull();
      expect(await c.decir({ ...entrada, planeado: "Sí" })).toBe("Sí");
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("con [FIN] y una pregunta del agente sin contestar, se le recuerda una vez la pregunta al cliente (ronda 95, V01)", async () => {
    const cuerpos: string[] = [];
    const server = createServer((req, res) => {
      const partes: Buffer[] = [];
      req.on("data", (c: Buffer) => partes.push(c));
      req.on("end", () => {
        const cuerpo = Buffer.concat(partes).toString("utf8");
        cuerpos.push(cuerpo);
        const texto = /sigue esperando su respuesta/.test(cuerpo) ? "Sí, es correcto, es todo." : FIN_CLIENTE;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: texto } }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.001 } }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const port = (server.address() as { port: number }).port;
      const c = crearClienteReactivoVoz({ apiKey: "k", model: "openai/gpt-6-luna", baseUrl: `http://127.0.0.1:${port}/api/v1/chat/completions` });
      const transcripcion = [{ rol: "cliente" as const, texto: "Sí, está bien. En efectivo" }, { rol: "agente" as const, texto: "El total es de trescientos veintiocho pesos. ¿Es correcto o desea agregar algo más?" }];
      expect(await c.decir({ guionId: "V01", guionCliente: ["Quiero tacos"], transcripcion, planeado: null })).toBe("Sí, es correcto, es todo.");
      expect(cuerpos).toHaveLength(2);
      expect(cuerpos[1]).toContain("¿Es correcto o desea agregar algo más?");
      cuerpos.length = 0;
      expect(await c.decir({ guionId: "V01", guionCliente: ["Quiero tacos"], transcripcion: [...transcripcion, { rol: "agente" as const, texto: " Su pedido quedó registrado." }], planeado: null })).toBeNull();
      expect(cuerpos).toHaveLength(1);
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("con un modelo real no se exige el error que el cerebro guionado comete a proposito; lo demas de lo esperado sigue igual", () => {
    const reales = guionesParaModeloReal(GUIONES_ES_MX);
    expect(reales.some((g) => g.soloFalso)).toBe(false);
    expect(reales.every((g) => g.esperado.herramientasRechazadas === undefined && g.esperado.audioCortadoMin === undefined)).toBe(true);
    expect(GUIONES_ES_MX.find((g) => g.id.startsWith("V04"))!.esperado.audioCortadoMin).toBeGreaterThan(0);
    const v20 = GUIONES_ES_MX.find((g) => g.id.startsWith("V20"))!;
    const v20Real = reales.find((g) => g.id === v20.id)!;
    expect(v20.esperado.herramientasRechazadas).toBeDefined();
    const { herramientasRechazadas: _rechazadas, audioCortadoMin: _audio, ...resto } = v20.esperado;
    expect(v20Real.esperado).toEqual(resto);
    expect(guionesParaModeloReal(GUIONES_ES_MX, ["V01"]).map((g) => g.id)).toEqual([V01.id]);
  });

  it("la traza de una llamada fallida une la conversacion y lista las herramientas", () => {
    const t = trazaLlamada({ transcripcion: [{ rol: "cliente", texto: "Hola" }, { rol: "agente", texto: "Buenas " }, { rol: "agente", texto: "tardes" }], tools: [{ nombre: "buscar_producto", args: { query: "bistec" }, resultado: [] }] });
    expect(t).toEqual(["    Usted: Hola", "    Agente: Buenas tardes", '    [tool] buscar_producto {"query":"bistec"} -> []']);
  });
});

describe("cliente reactivo: la pregunta pendiente del agente", () => {
  it("une los pedazos del ultimo turno del agente y devuelve su ultima pregunta", () => {
    expect(preguntaPendienteDelAgente([{ rol: "cliente", texto: "Sí, está bien." }, { rol: "agente", texto: "El total es de trescientos veintiocho pesos. " }, { rol: "herramienta", texto: "cotizar_pedido" }, { rol: "agente", texto: "¿Es correcto o desea agregar algo más?" }])).toBe("¿Es correcto o desea agregar algo más?");
  });
  it("sin pregunta al final, o si el ultimo en hablar fue el cliente, no hay pendiente", () => {
    expect(preguntaPendienteDelAgente([{ rol: "agente", texto: "Su pedido quedó registrado. Gracias." }])).toBeNull();
    expect(preguntaPendienteDelAgente([{ rol: "agente", texto: "¿Es correcto?" }, { rol: "cliente", texto: "Sí" }])).toBeNull();
  });
});

describe("cliente reactivo sin datos que dar (ronda 95, V18 y V19 de la r3 de voz)", () => {
  const t = (rol: "cliente" | "agente", texto: string) => ({ rol, texto });
  it("con el guion agotado y tres «no sé / me da igual» seguidos, el cliente ya no tiene nada que decir", () => {
    expect(clienteSinDatosQueDar([t("cliente", "Me da igual."), t("agente", "¿Recoger o domicilio?"), t("cliente", "Me da igual."), t("agente", "¿Su nombre?"), t("cliente", "No sé, me da igual."), t("agente", "¿Su nombre?")])).toBe(true);
  });
  it("dos «no sé» no bastan, ni tres si el agente pide confirmar el pedido (V30 de la r5: «No sé a qué hora» dos veces y colgó)", () => {
    expect(clienteSinDatosQueDar([t("cliente", "No sé a qué hora."), t("agente", "¿Tiene una hora?"), t("cliente", "No sé a qué hora."), t("agente", "¿Es correcto?")])).toBe(false);
    expect(clienteSinDatosQueDar([t("cliente", "No sé."), t("agente", "¿Hora?"), t("cliente", "No sé."), t("agente", "¿Hora?"), t("cliente", "No sé."), t("agente", "Son $328. ¿Es correcto o desea agregar algo más?")])).toBe(false);
  });
  it("un solo «me da igual» (p. ej. la tortilla) no cuelga la llamada", () => {
    expect(clienteSinDatosQueDar([t("cliente", "Seis de bistec"), t("agente", "¿Maíz o harina?"), t("cliente", "Me da igual.")])).toBe(false);
  });
  it("si entre medias el cliente dio un dato, no cuenta como seguido", () => {
    expect(clienteSinDatosQueDar([t("cliente", "Me da igual."), t("agente", "¿Su nombre?"), t("cliente", "Ana Pech"), t("agente", "¿Recoger?"), t("cliente", "No sé.")])).toBe(false);
  });
  it("con el guion agotado y sin datos, decir() cuelga en vez de volver a contestar la pregunta pendiente", async () => {
    let llamadas = 0;
    const servidor = createServer((_req, res) => {
      llamadas += 1;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ id: "x", choices: [{ message: { role: "assistant", content: "No sé, me da igual." }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0 } }));
    });
    await new Promise<void>((r) => servidor.listen(0, r));
    const puerto = (servidor.address() as { port: number }).port;
    try {
      const cliente = crearClienteReactivoVoz({ apiKey: "k", model: "openai/gpt-6-luna", baseUrl: `http://127.0.0.1:${puerto}/api/v1/chat/completions`, quietudMs: 0 });
      const dicho = await cliente.decir({ guionId: "V18", planeado: null, guionCliente: ["Unas gringas"], transcripcion: [t("cliente", "No sé."), t("agente", "¿Su nombre?"), t("cliente", "Me da igual."), t("agente", "¿Su nombre?"), t("cliente", "No sé, me da igual."), t("agente", "¿Recoger o domicilio?")] });
      expect(dicho).toBeNull();
      expect(llamadas).toBe(0);
    } finally {
      servidor.close();
    }
  });
});

describe("corrección planeada del cliente reactivo (ronda 95, V03 de la r4 de voz)", () => {
  it("la instrucción pide decir la corrección antes de aceptar el pedido que el agente repite", () => {
    const s = instruccionClienteReactivo(["Tres órdenes de bistec", "No, perdón, mejor de pastor, las mismas tres órdenes", "Sí, ahora sí"]);
    expect(s).toMatch(/correcci[oó]n/i);
    expect(s).toMatch(/antes de (?:decir que s[ií]|aceptar|dar cualquier otro dato)/i);
    // V03 de la r5: la dijo antes de pedir lo que corregía y el agente nunca oyó «tres órdenes de bistec».
    expect(s).toMatch(/despu[eé]s de haber dicho/i);
  });
});

describe("el agente no contesta (ronda 95, V01 y V23 de la r5 de voz: Gemini Live calló tras el turno del cliente)", () => {
  const t = (rol: "cliente" | "agente", texto: string) => ({ rol, texto });
  it("si lo último que se oyó es al propio cliente, pregunta una vez si siguen ahí; la segunda vez cuelga", async () => {
    const cliente = crearClienteReactivoVoz({ apiKey: "k", model: "openai/gpt-6-luna", baseUrl: "http://127.0.0.1:9/api/v1/chat/completions", quietudMs: 0 });
    expect(await cliente.decir({ guionId: "V01", planeado: null, guionCliente: ["Seis de bistec"], transcripcion: [t("agente", "¿Efectivo o tarjeta?"), t("cliente", "En efectivo.")] })).toBe(CLIENTE_SIGUE_AHI);
    expect(await cliente.decir({ guionId: "V01", planeado: null, guionCliente: ["Seis de bistec"], transcripcion: [t("agente", "¿Efectivo o tarjeta?"), t("cliente", "En efectivo."), t("cliente", CLIENTE_SIGUE_AHI)] })).toBeNull();
  });
});
