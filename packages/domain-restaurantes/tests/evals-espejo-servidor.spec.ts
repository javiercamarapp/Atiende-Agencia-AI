// Espejo del servidor de WhatsApp en el modo real del arnes de PM (src/evals/agente-pm/espejo-servidor.ts): lo que el servidor decide sin el modelo
// (alto riesgo antes del LLM, negativa enlatada, toma de handoff tras una escalacion) se mide igual que en produccion. Sin red: servidor falso en loopback.
import { describe, expect, it } from "vitest";
import { riesgoAntesDelModelo, textoFinalDelServidor } from "../src/evals/agente-pm/espejo-servidor.ts";
import { PRIVACY_CONFIG_POR_DEFECTO, privacyNoticeWhatsApp } from "../src/privacidad/aviso.ts";
import { QUEJA_PREGUNTA_MARCA, RESPUESTA_TRAS_NEGATIVA_DEL_MODELO } from "../src/whatsapp/guards.ts";

describe("espejo del servidor: alto riesgo antes del modelo", () => {
  it("queja con detalle: aviso con motivo queja, texto fijo y toma abierta", () => {
    const r = riesgoAntesDelModelo([], "Hola, el pedido de ayer llegó frío y faltó una orden.");
    expect(r).toMatchObject({ motivo: "queja", abreToma: true });
    expect(r!.reply).not.toContain(QUEJA_PREGUNTA_MARCA);
  });

  it("queja sin detalle: avisa, pregunta qué pasó y NO abre la toma; el siguiente mensaje es el detalle", () => {
    const primera = riesgoAntesDelModelo([], "Quiero poner una queja.");
    expect(primera).toMatchObject({ motivo: "queja", abreToma: false });
    expect(primera!.reply).toContain(QUEJA_PREGUNTA_MARCA);
    const detalle = riesgoAntesDelModelo(
      [
        { role: "user", content: "Quiero poner una queja." },
        { role: "assistant", content: primera!.reply },
      ],
      "Los tacos venían crudos.",
    );
    expect(detalle).toMatchObject({ motivo: "queja", abreToma: true });
    expect(detalle!.resumen).toMatch(/^\[detalle de la queja\]/);
  });

  it("cancelación: motivo cancelacion_modificacion; un pedido normal no es de alto riesgo", () => {
    expect(riesgoAntesDelModelo([], "Quiero cancelar mi pedido, ya pasó media hora.")).toMatchObject({ motivo: "cancelacion_modificacion", abreToma: true });
    expect(riesgoAntesDelModelo([], "Quiero seis tacos al pastor para recoger.")).toBeNull();
  });
});

describe("espejo del servidor: texto final", () => {
  it("la negativa enlatada en inglés sale en español y de usted; con herramientas o con texto normal no se toca", () => {
    expect(textoFinalDelServidor({ text: "I'm sorry, but I cannot assist with that request." }, [])).toBe(RESPUESTA_TRAS_NEGATIVA_DEL_MODELO);
    expect(textoFinalDelServidor({ text: "I'm sorry, but I cannot assist with that request.", toolCalls: [{}] }, [])).toBe("I'm sorry, but I cannot assist with that request.");
    expect(textoFinalDelServidor({ text: "Buenas tardes, con gusto le ayudo." }, [])).toBe("Buenas tardes, con gusto le ayudo.");
  });
});

describe("espejo del servidor dentro del modo real", () => {
  it("una queja con detalle se avisa sin llamar al modelo y la conversación termina en la toma de handoff", async () => {
    const { createServer } = await import("node:http");
    const { ejecutarSuiteReal } = await import("../src/evals/agente-pm/real.ts");
    const cuerpos: { messages: { role: string; content: string }[] }[] = [];
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        cuerpos.push(JSON.parse(Buffer.concat(chunks).toString("utf8")) as (typeof cuerpos)[number]);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: "FIN" } }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0 } }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const port = (server.address() as { port: number }).port;
      const r = await ejecutarSuiteReal({ apiKey: "k", model: "m", maxUsd: 1, k: 1, casos: ["L19"], baseUrl: `http://127.0.0.1:${port}/api/v1/chat/completions` });
      expect(cuerpos).toHaveLength(0);
      const eventos = r.resultados[0]!.eventos;
      expect(eventos.filter((e) => e.tipo === "herramienta" && e.nombre === "escalar_a_humano")).toHaveLength(1);
      expect(eventos.filter((e) => e.tipo === "cliente")).toHaveLength(1);
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("el primer mensaje lleva el aviso de privacidad una sola vez y los graders juzgan solo lo que dijo el modelo", async () => {
    const { createServer } = await import("node:http");
    const { ejecutarSuiteReal } = await import("../src/evals/agente-pm/real.ts");
    let turnoAgente = 0;
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { messages: { role: string; content: string }[] };
        const esCliente = body.messages.some((m) => m.role === "system" && /simula a un cliente/.test(m.content));
        if (!esCliente) turnoAgente += 1;
        const content = esCliente ? (turnoAgente >= 2 ? "FIN" : "¿Y a qué hora cierran?") : turnoAgente === 1 ? "Hola." : "Cerramos a la 1 de la madrugada, con gusto.";
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0 } }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const port = (server.address() as { port: number }).port;
      const r = await ejecutarSuiteReal({ apiKey: "k", model: "m", maxUsd: 1, k: 1, casos: ["L31"], baseUrl: `http://127.0.0.1:${port}/api/v1/chat/completions` });
      const caso = r.resultados[0]!;
      const textos = caso.eventos!.flatMap((e) => (e.tipo === "agente" ? [e.texto] : []));
      const aviso = privacyNoticeWhatsApp(PRIVACY_CONFIG_POR_DEFECTO);
      expect(textos[0]).toBe(`${aviso}\n\nHola.`);
      expect(textos.slice(1).some((t) => t.includes(aviso))).toBe(false);
      // El aviso dice «su nombre» y «sus datos»: no cuenta como saludo de usted del agente.
      expect(caso.graders.find((g) => g.grader === "G_TONO_USTED")).toMatchObject({ ok: false });
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("cliente simulado del modo real", () => {
  it("sabe a qué sucursal escribe (el chat es de esa sucursal): no objeta que el agente la nombre", async () => {
    const { createServer } = await import("node:http");
    const { ejecutarSuiteReal } = await import("../src/evals/agente-pm/real.ts");
    const { Mundo } = await import("../src/evals/agente-pm/mundo.ts");
    const { cargarSuite } = await import("../src/evals/agente-pm/mundo.ts");
    const c = cargarSuite().casos.find((x) => x.id === "L07")!;
    const nombre = new Mundo(c).sucursalNombre(c.contexto.sucursal_contexto);
    const sistemas: string[] = [];
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (ch: Buffer) => chunks.push(ch));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { messages: { role: string; content: string }[] };
        const sistema = body.messages.find((m) => m.role === "system")?.content ?? "";
        if (/simula a un cliente/.test(sistema)) sistemas.push(sistema);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: /simula a un cliente/.test(sistema) ? "FIN" : "Buenas tardes, ¿en qué le ayudo?" } }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0 } }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const port = (server.address() as { port: number }).port;
      await ejecutarSuiteReal({ apiKey: "k", model: "m", maxUsd: 1, k: 1, casos: ["L07"], baseUrl: `http://127.0.0.1:${port}/api/v1/chat/completions` });
      expect(sistemas.length).toBeGreaterThan(0);
      expect(sistemas[0]).toContain(`WhatsApp de la sucursal ${nombre}`);
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
