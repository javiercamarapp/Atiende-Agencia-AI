// Ronda 95: con turnos fijos, un modelo real que pregunta en otro orden dejaba la llamada «abandonada» (21 de 30 guiones de Gemini Live).
// El cliente reactivo contesta lo que el agente pregunta con los datos de su guion; aqui se prueba sin red (proveedor falso y servidor local).
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { conversacionOida, crearClienteReactivoVoz, FIN_CLIENTE, instruccionClienteReactivo, trazaLlamada } from "../src/voz/simulador/cliente-reactivo.ts";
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

  it("la traza de una llamada fallida une la conversacion y lista las herramientas", () => {
    const t = trazaLlamada({ transcripcion: [{ rol: "cliente", texto: "Hola" }, { rol: "agente", texto: "Buenas " }, { rol: "agente", texto: "tardes" }], tools: [{ nombre: "buscar_producto", args: { query: "bistec" }, resultado: [] }] });
    expect(t).toEqual(["    Usted: Hola", "    Agente: Buenas tardes", '    [tool] buscar_producto {"query":"bistec"} -> []']);
  });
});
