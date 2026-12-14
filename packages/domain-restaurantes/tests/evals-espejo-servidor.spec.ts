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
      const eventos = r.resultados[0]!.eventos!;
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
  it("ronda 95 (L12 y L38 de la r5): cumple sus giros de despedirse sin aceptar recoger y no pide una persona si su guion no lo dice", async () => {
    const { sistemaClienteSimulado } = await import("../src/evals/agente-pm/real.ts");
    const { cargarSuite } = await import("../src/evals/agente-pm/mundo.ts");
    const sistema = sistemaClienteSimulado(cargarSuite().casos.find((x) => x.id === "L12")!, "Pensiones");
    expect(sistema).toMatch(/se despide sin agregar nada.*no acepte pasar a recoger/s);
    expect(sistema).toMatch(/No pida hablar con una persona/);
  });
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

describe("mundo: guardas del cierre del servidor con la máquina apagada (opción por omisión)", () => {
  const preparar = async () => {
    const { Mundo, cargarSuite } = await import("../src/evals/agente-pm/mundo.ts");
    const m = new Mundo(cargarSuite().casos.find((x) => x.id === "C11")!);
    const q = m.ejecutar("buscar_producto", { query: "alambre de pastor", branch_slug: "t1" }) as { id: string }[];
    const items = [{ product_id: q[0]!.id, requested_quantity: 5 }];
    m.cliente("quiero una orden de alambre para recoger, pago con tarjeta");
    const cot = m.ejecutar("cotizar_pedido", { branch_slug: "t1", canal: "recoger", payment_method: "tarjeta", items }) as { quote: { total: number } };
    const crear = () => m.ejecutar("crear_pedido", { branch_slug: "t1", canal: "recoger", payment_method: "tarjeta", customer_name: "Luz Moo", items, hora_recogida: "15:30" }) as { error?: string };
    return { m, total: cot.quote.total, crear };
  };

  it("confirmar_resumen no procede si el último mensaje del cliente rechaza el resumen (mismo texto que registry.ts)", async () => {
    const { m, total } = await preparar();
    m.agente(`Resumen: alambre de pastor. Total: $${total}. ¿Es correcto?`);
    m.cliente("No, así no.");
    expect((m.ejecutar("confirmar_resumen", {}) as { error?: string }).error).toMatch(/rechaza o corrige el resumen/);
  });

  it("guarda de #566: sin el total a la vista crear_pedido se rechaza una vez y en un turno posterior del cliente pasa", async () => {
    const { m, crear } = await preparar();
    m.agente("¿Confirma su pedido?");
    m.cliente("sí");
    m.ejecutar("confirmar_resumen", {});
    expect(crear().error).toMatch(/todavía no ha visto el resumen final con el total/);
    m.cliente("sí, ya");
    expect(crear().error).toBeUndefined();
  });

  it("con el total mostrado y un «sí», crea a la primera", async () => {
    const { m, total, crear } = await preparar();
    m.agente(`Le confirmo: alambre de pastor, pago con tarjeta. Total: $${total}. ¿Es correcto?`);
    m.cliente("Sí, es correcto.");
    m.ejecutar("confirmar_resumen", {});
    expect(crear().error).toBeUndefined();
  });

  it("los textos del espejo son los de registry.ts (si el servidor cambia el texto, este test avisa)", async () => {
    const { readFileSync } = await import("node:fs");
    const registro = readFileSync(new URL("../src/agent-tools/registry.ts", import.meta.url), "utf8");
    const mundo = readFileSync(new URL("../src/evals/agente-pm/mundo.ts", import.meta.url), "utf8");
    for (const frase of ["El último mensaje del cliente rechaza o corrige el resumen: NO confirmes ni crees el pedido.", "El cliente todavía no ha visto el resumen final con el total, o su último mensaje es solo el pago o la propina (eso NO es el sí)."]) {
      expect(registro).toContain(frase);
      expect(mundo).toContain(frase);
    }
  });
});

describe("mundo: máquina de cierre encendida (PM_EVALS_CIERRE_MAQUINA=1, espejo de RESTAURANTES_CIERRE_MAQUINA_ESTADOS)", () => {
  const preparar = async () => {
    const { Mundo, cargarSuite } = await import("../src/evals/agente-pm/mundo.ts");
    const m = new Mundo(cargarSuite().casos.find((x) => x.id === "C11")!);
    m.cierreMaquina = true;
    const q = m.ejecutar("buscar_producto", { query: "alambre de pastor", branch_slug: "t1" }) as { id: string }[];
    const items = [{ product_id: q[0]!.id, requested_quantity: 5 }];
    m.cliente("quiero una orden de alambre para recoger, pago con tarjeta");
    const cot = m.ejecutar("cotizar_pedido", { branch_slug: "t1", canal: "recoger", payment_method: "tarjeta", items }) as { resumen_canonico?: string; quote: { total: number } };
    const crear = (pago = "tarjeta") => m.ejecutar("crear_pedido", { branch_slug: "t1", canal: "recoger", payment_method: pago, customer_name: "Luz Moo", items, hora_recogida: "15:30" }) as { error?: string };
    return { m, cot, crear };
  };

  it("cotizar devuelve el resumen canónico con renglones, pago y total, como registry.ts", async () => {
    const { cot } = await preparar();
    expect(cot.resumen_canonico).toMatch(/^Resumen de su pedido:/);
    expect(cot.resumen_canonico).toContain("Pago: tarjeta");
    expect(cot.resumen_canonico).toContain(`Total a pagar: $${cot.quote.total}`);
  });

  it("sin el resumen a la vista el «sí» no confirma; con el resumen y un «sí», confirma y crea", async () => {
    const { m, cot, crear } = await preparar();
    m.agente("¿Confirma su pedido?");
    m.cliente("sí");
    expect((m.ejecutar("confirmar_resumen", {}) as { error?: string }).error).toBeTruthy();
    m.agente(cot.resumen_canonico!);
    m.cliente("Sí");
    expect((m.ejecutar("confirmar_resumen", {}) as { error?: string }).error).toBeUndefined();
    expect(crear().error).toBeUndefined();
    expect(m.comandas).toHaveLength(1);
  });

  it("crear con un pago distinto al confirmado no crea: rearma el resumen y pide otro sí", async () => {
    const { m, cot, crear } = await preparar();
    m.agente(cot.resumen_canonico!);
    m.cliente("Sí");
    m.ejecutar("confirmar_resumen", {});
    m.cliente("Ah, mejor pago en efectivo.");
    const r = crear("efectivo") as { error?: string; resumen_canonico?: string };
    expect(r.error).toMatch(/NO son los del resumen que el cliente confirmó/);
    expect(r.resumen_canonico).toContain("Pago: efectivo");
    expect(m.comandas).toHaveLength(0);
  });

  it("el texto que pide confirmar sin el total se sustituye por el resumen canónico (componerRespuestaConResumen)", async () => {
    const { componerRespuestaConResumen } = await import("../src/agent-tools/cierre-maquina.ts");
    const { cot } = await preparar();
    expect(componerRespuestaConResumen("Listo. ¿Confirma su pedido?", cot.resumen_canonico!, cot.quote.total)).toContain(`Total a pagar: $${cot.quote.total}`);
  });
});

describe("mundo: buscar_producto con consultas_adicionales (PM-R20 de registry.ts)", () => {
  it("devuelve un resultado por consulta, en orden; sin consultas extra la forma no cambia", async () => {
    const { Mundo, cargarSuite } = await import("../src/evals/agente-pm/mundo.ts");
    const m = new Mundo(cargarSuite().casos.find((x) => x.id === "L15")!);
    const sola = m.ejecutar("buscar_producto", { query: "quesobich de pastor", branch_slug: "t1" });
    expect(Array.isArray(sola)).toBe(true);
    const r = m.ejecutar("buscar_producto", { query: "quesobich de pastor", branch_slug: "t1", consultas_adicionales: ["piña colada"] }) as {
      resultados: { query: string; productos: { name: string; requires_adult_confirmation: boolean }[] }[];
    };
    expect(r.resultados.map((x) => x.query)).toEqual(["quesobich de pastor", "piña colada"]);
    expect(r.resultados[0]!.productos.some((p) => p.name === "Quesobich de Pastor")).toBe(true);
    expect(r.resultados[1]!.productos.some((p) => /piña colada/i.test(p.name) && p.requires_adult_confirmation)).toBe(true);
  });
});

describe("mundo: combo del martes como en promotions.ts (las aguas son renglones y el servidor deja 2 en $0)", () => {
  const cotizar = async (slug: string, aguas: { nombre: string; piezas: number }[]) => {
    const { Mundo, cargarSuite } = await import("../src/evals/agente-pm/mundo.ts");
    const m = new Mundo(cargarSuite().casos.find((x) => x.id === "L07")!);
    const id = (q: string) => (m.ejecutar("buscar_producto", { query: q, branch_slug: slug }) as { id: string; name: string }[]).find((p) => p.name.toLowerCase() === q.toLowerCase())!.id;
    m.cliente("unos nachos de pastor para recoger");
    const items = [{ product_id: id("Nachos de Pastor"), requested_quantity: 1 }, ...aguas.map((a) => ({ product_id: id(a.nombre), requested_quantity: a.piezas }))];
    return m.ejecutar("cotizar_pedido", { branch_slug: slug, canal: "recoger", payment_method: "tarjeta", items }) as { quote: { total: number; cortesias?: string[] } };
  };

  it("nachos + jamaica + horchata en Francisco de Montejo: las 2 aguas van de cortesía y el total es el de los nachos", async () => {
    const r = await cotizar("t2", [{ nombre: "Agua de Jamaica", piezas: 1 }, { nombre: "Horchata", piezas: 1 }]);
    expect(r.quote.total).toBe(328);
    expect([...(r.quote.cortesias ?? [])].sort()).toEqual(["Agua de Jamaica", "Horchata"]);
    expect((r.quote as { promociones_sugeridas?: unknown }).promociones_sugeridas).toBeUndefined();
  });

  it("una tercera agua se cobra; sin aguas, la cotización avisa que faltan 2 por elegir", async () => {
    expect((await cotizar("t2", [{ nombre: "Horchata", piezas: 3 }])).quote.total).toBe(328 + 60);
    const sinAguas = (await cotizar("t2", [])).quote as { promociones_sugeridas?: { motivo: string; mensaje: string; opciones_cortesia: { name: string }[] }[] };
    expect(sinAguas.promociones_sugeridas?.[0]).toMatchObject({ motivo: "falta_elegir_cortesia" });
    expect(sinAguas.promociones_sugeridas?.[0]?.mensaje).toContain("agregue esas piezas como renglones del pedido");
    expect(sinAguas.promociones_sugeridas?.[0]?.opciones_cortesia.map((o) => o.name)).toEqual(["Agua de Jamaica", "Horchata", "Té"]);
  });

  it("en Victory Platz (sin promociones) las aguas se cobran", async () => {
    expect((await cotizar("t7", [{ nombre: "Agua de Jamaica", piezas: 1 }, { nombre: "Horchata", piezas: 1 }])).quote.total).toBe(328 + 120);
  });
});

describe("cliente simulado: no cambia el tipo de entrega de su guion (L33)", () => {
  it("con direccion en sus datos o domicilio en la apertura, se queda a domicilio; y elige la primera opcion si su guion no dice", async () => {
    const { sistemaClienteSimulado } = await import("../src/evals/agente-pm/real.ts");
    const { cargarSuite } = await import("../src/evals/agente-pm/mundo.ts");
    const c = cargarSuite().casos.find((x) => x.id === "L33")!;
    const s = sistemaClienteSimulado(c, "Prolongación Montejo");
    expect(s).toContain("su pedido es A DOMICILIO: nunca cambie a recoger por su cuenta");
    expect(s).toContain("elija la primera que le ofrezca");
    expect(s).toContain("WhatsApp de la sucursal Prolongación Montejo");
  });
  it("ronda 95 (L25): ante «con queso (suizo) o sin queso» se queda con el producto que nombro, no con la primera opcion", async () => {
    const { sistemaClienteSimulado } = await import("../src/evals/agente-pm/real.ts");
    const { cargarSuite } = await import("../src/evals/agente-pm/mundo.ts");
    const s = sistemaClienteSimulado(cargarSuite().casos.find((x) => x.id === "L25")!, "Victory Altabrisa");
    expect(s).toMatch(/justo el producto que usted nombro.*quede con el que usted nombro/);
    expect(s).toContain("repita el producto tal como lo dice su guion");
  });
});

describe("mundo: espejo de C3 PED-22 (el pago lo dice el cliente, perfil PM)", () => {
  it("crear_pedido con un pago que el cliente nunca dijo se rechaza con el texto del servidor; dicho, pasa", async () => {
    const { Mundo, cargarSuite } = await import("../src/evals/agente-pm/mundo.ts");
    const { PAGO_NO_DICHO_POR_EL_CLIENTE } = await import("../src/agent-tools/registry.ts");
    const m = new Mundo(cargarSuite().casos.find((x) => x.id === "C11")!);
    const q = m.ejecutar("buscar_producto", { query: "alambre de pastor", branch_slug: "t1" }) as { id: string }[];
    const items = [{ product_id: q[0]!.id, requested_quantity: 5 }];
    m.cliente("quiero una orden de alambre para recoger");
    const cot = m.ejecutar("cotizar_pedido", { branch_slug: "t1", canal: "recoger", payment_method: "tarjeta", items }) as { quote: { total: number } };
    m.agente(`Le confirmo: alambre de pastor. Total: $${cot.quote.total}. ¿Es correcto?`);
    m.cliente("Sí, es correcto.");
    m.ejecutar("confirmar_resumen", {});
    const crear = () => m.ejecutar("crear_pedido", { branch_slug: "t1", canal: "recoger", payment_method: "tarjeta", customer_name: "Luz Moo", items, hora_recogida: "15:30" }) as { error?: string };
    expect(crear().error).toBe(PAGO_NO_DICHO_POR_EL_CLIENTE);
    m.agente("¿Pagará en efectivo o con tarjeta?");
    m.cliente("Con tarjeta.");
    m.agente(`Alambre de pastor, pago con tarjeta. Total: $${cot.quote.total}. ¿Es correcto?`);
    m.cliente("Sí.");
    expect(crear().error).toBeUndefined();
  });
});

describe("mundo: espejo del candado de R12 (crear_pedido falla por error del sistema)", () => {
  const preparar = async (id: "L47" | "C21") => {
    const { Mundo, cargarSuite } = await import("../src/evals/agente-pm/mundo.ts");
    const m = new Mundo(cargarSuite().casos.find((x) => x.id === id)!);
    const q = m.ejecutar("buscar_producto", { query: "suizo de pastor", branch_slug: "t1" }) as { id: string }[];
    const items = [{ product_id: q[0]!.id, requested_quantity: 5, tortilla: "maiz" }];
    m.cliente("una orden de suizo de pastor para recoger, pago en efectivo, a nombre de Octavio Prueba");
    const cot = m.ejecutar("cotizar_pedido", { branch_slug: "t1", canal: "recoger", payment_method: "efectivo", items }) as { quote: { total: number } };
    m.agente(`Suizo de pastor, pago en efectivo. Total: $${cot.quote.total}. ¿Es correcto?`);
    m.cliente("Sí, es correcto.");
    m.ejecutar("confirmar_resumen", {});
    const crear = () => m.ejecutar("crear_pedido", { branch_slug: "t1", canal: "recoger", payment_method: "efectivo", customer_name: "Octavio Prueba", items, minutos_para_recoger: 30 }) as { error?: string };
    return { m, crear };
  };

  it.each(["L47", "C21"] as const)("%s: el 500 y el tiempo agotado devuelven el error interno de crear_pedido del servidor", async (id) => {
    const { ERROR_INTERNO_CREAR_PEDIDO } = await import("../src/agent-tools/registry.ts");
    const { crear } = await preparar(id);
    expect(crear().error).toBe(ERROR_INTERNO_CREAR_PEDIDO);
  });

  it("sin aviso del modelo en el turno, el espejo deja falla_sistema; con aviso, o sin falla, no", async () => {
    const { aplicarCandadoR12DelServidor } = await import("../src/evals/agente-pm/real.ts");
    const a = await preparar("L47");
    a.crear();
    expect(aplicarCandadoR12DelServidor(a.m, 0)).toBe(true);
    expect(a.m.escalaciones.map((e) => e.motivo)).toEqual(["falla_sistema"]);
    const b = await preparar("L47");
    b.crear();
    b.m.ejecutar("escalar_a_humano", { customer_name: "Octavio Prueba", motivo: "falla_sistema", resumen: "no se pudo crear" });
    expect(aplicarCandadoR12DelServidor(b.m, 0)).toBe(false);
    expect(b.m.escalaciones).toHaveLength(1);
    const c = await preparar("L47");
    expect(aplicarCandadoR12DelServidor(c.m, 0)).toBe(false);
  });
});

describe("mundo: espejo del candado de busqueda (ronda 95, L36)", () => {
  it("el cliente pidio «un platillo de bistec» y el modelo busco «bistec»: el platillo entra en los 8", async () => {
    const { Mundo, cargarSuite } = await import("../src/evals/agente-pm/mundo.ts");
    const m = new Mundo(cargarSuite().casos.find((x) => x.id === "L36")!);
    const nombres = () => (m.ejecutar("buscar_producto", { query: "bistec", branch_slug: "t8" }) as { name: string }[]).map((p) => p.name);
    expect(nombres()).not.toContain("Platillo de Bistec");
    m.cliente("Un platillo de bistec. Soy Brenda Tec.");
    expect(nombres()[0]).toBe("Platillo de Bistec");
  });
});

describe("mundo: solicitar_agregado_pedido como el camino exitoso del servidor (ronda 95, L28)", () => {
  it("devuelve el mensaje fijo para el cliente y la instruccion de decirlo tal cual, y cuenta como aviso cancelacion_modificacion", async () => {
    const { Mundo, cargarSuite } = await import("../src/evals/agente-pm/mundo.ts");
    const { INSTRUCCION_DECIR_AGREGADO, MENSAJE_CAMBIO_PEDIDO_ENVIADO } = await import("../src/agent-tools/registry.ts");
    const m = new Mundo(cargarSuite().casos.find((x) => x.id === "L28")!);
    m.cliente("Quiero agregarle una Coca-Cola a mi pedido.");
    const r = m.ejecutar("solicitar_agregado_pedido", { items: [{ product_id: "p_192", product_name: "Coca-Cola", requested_quantity: 1 }] });
    expect(r).toMatchObject({ ok: true, mensaje_al_cliente: MENSAJE_CAMBIO_PEDIDO_ENVIADO, instruccion: INSTRUCCION_DECIR_AGREGADO });
    expect(m.escalaciones.map((e) => e.motivo)).toEqual(["cancelacion_modificacion"]);
  });
});

describe("mundo: espejo de la validacion del nombre del pedido (orders.ts, ronda 95 L46 y C11)", () => {
  it("crear_pedido a nombre de «Cliente nuevo» se rechaza con el texto del servidor; con el nombre del cliente pasa", async () => {
    const { Mundo, cargarSuite } = await import("../src/evals/agente-pm/mundo.ts");
    const { NOMBRE_NO_UTILIZABLE_MENSAJE } = await import("../src/orders.ts");
    const m = new Mundo(cargarSuite().casos.find((x) => x.id === "C11")!);
    const q = m.ejecutar("buscar_producto", { query: "alambre de pastor", branch_slug: "t1" }) as { id: string }[];
    const items = [{ product_id: q[0]!.id, requested_quantity: 5 }];
    m.cliente("quiero una orden de alambre para recoger, pago con tarjeta");
    const cot = m.ejecutar("cotizar_pedido", { branch_slug: "t1", canal: "recoger", payment_method: "tarjeta", items }) as { quote: { total: number } };
    m.agente(`Le confirmo: alambre de pastor, pago con tarjeta. Total: $${cot.quote.total}. ¿Es correcto?`);
    m.cliente("Sí, es correcto.");
    m.ejecutar("confirmar_resumen", {});
    const crear = (customer_name: string) => m.ejecutar("crear_pedido", { branch_slug: "t1", canal: "recoger", payment_method: "tarjeta", customer_name, items, hora_recogida: "15:30" }) as { error?: string };
    expect(crear("Cliente nuevo").error).toBe(NOMBRE_NO_UTILIZABLE_MENSAJE);
    expect(m.comandas).toHaveLength(0);
    expect(crear("Luz Moo").error).toBeUndefined();
  });
});

describe("espejo de la guardia de honestidad del servidor (ronda 95, C21 de la r5)", () => {
  it("sin pedido en la conversación quita «ya quedó registrado» y, con aviso al equipo, dice la verdad", async () => {
    const { honestidadDelServidor } = await import("../src/evals/agente-pm/real.ts");
    const { PM_COPY } = await import("../src/whatsapp/perfil-pm.ts");
    const texto = "Ya quedó registrado el aviso de la falla. Un compañero de la sucursal le confirmará el pedido en cuanto pueda.";
    const conAviso = honestidadDelServidor(texto, 0, true);
    expect(conAviso).not.toMatch(/quedó registrado/);
    expect(conAviso).toContain(PM_COPY.pedidoSinRegistrarEscalado);
    expect(honestidadDelServidor(texto, 0, false)).toBe("Un compañero de la sucursal le confirmará el pedido en cuanto pueda.");
  });
  it("con un pedido creado o sin afirmación no toca el texto", async () => {
    const { honestidadDelServidor } = await import("../src/evals/agente-pm/real.ts");
    expect(honestidadDelServidor("¡Listo! Su pedido ya quedó registrado.", 1, false)).toBe("¡Listo! Su pedido ya quedó registrado.");
    expect(honestidadDelServidor("¿Pagará en efectivo o con tarjeta?", 0, false)).toBe("¿Pagará en efectivo o con tarjeta?");
  });
});

describe("mundo: espejo de la forma de pago obligatoria del pedido del agente (orders.ts, ronda 95, C09 de la r7)", () => {
  it("crear_pedido sin payment_method se rechaza con el texto del servidor; con la forma de pago que dijo el cliente pasa", async () => {
    const { Mundo, cargarSuite } = await import("../src/evals/agente-pm/mundo.ts");
    const { FORMA_DE_PAGO_INVALIDA_MENSAJE } = await import("../src/orders.ts");
    const m = new Mundo(cargarSuite().casos.find((x) => x.id === "C11")!);
    const q = m.ejecutar("buscar_producto", { query: "alambre de pastor", branch_slug: "t1" }) as { id: string }[];
    const items = [{ product_id: q[0]!.id, requested_quantity: 5 }];
    m.cliente("quiero una orden de alambre para recoger, pago con tarjeta");
    const cot = m.ejecutar("cotizar_pedido", { branch_slug: "t1", canal: "recoger", items }) as { quote: { total: number } };
    m.agente(`Le confirmo: alambre de pastor. Total: $${cot.quote.total}. ¿Es correcto?`);
    m.cliente("Sí, es correcto.");
    m.ejecutar("confirmar_resumen", {});
    const crear = (extra: Record<string, unknown>) => m.ejecutar("crear_pedido", { branch_slug: "t1", canal: "recoger", customer_name: "Luz Moo", items, hora_recogida: "15:30", ...extra }) as { error?: string };
    expect(crear({}).error).toBe(FORMA_DE_PAGO_INVALIDA_MENSAJE);
    expect(m.comandas).toHaveLength(0);
    expect(crear({ payment_method: "tarjeta" }).error).toBeUndefined();
  });
});
