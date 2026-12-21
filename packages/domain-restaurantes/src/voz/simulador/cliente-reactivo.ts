// Cliente REACTIVO de la prueba ciega de voz contra un modelo real (Gemini Live o la cascada). Con turnos fijos, un modelo real que pregunta en
// otro orden que el agente guionado (la direccion antes que los productos, el pago antes que el nombre) dejaba la llamada «abandonada» sin estar
// mal (ronda 95: 21 de 30 guiones de Gemini Live fallaron asi). Este cliente responde a lo que el agente acaba de preguntar CON LOS DATOS DE SU
// GUION, sin inventar nada, y dice lo planeado tal cual cuando lo planeado ya responde o el agente no pregunto nada concreto.
// Solo para corridas manuales con costo (VOZ_EVALS_REAL / VOZ_CASCADA_REAL); nunca en CI.
import { OpenRouterProvider } from "@atiende/agent-core";
import type { ClienteReactivo } from "@atiende/voice-core/simulador";

/** Marca con la que el cliente dice que ya no tiene nada que agregar. */
export const FIN_CLIENTE = "[FIN]";

/** Une los fragmentos del agente (Gemini Live transcribe por pedazos) y deja la conversacion como la oiria el cliente. Pura. */
export function conversacionOida(transcripcion: readonly { readonly rol: "cliente" | "agente" | "herramienta"; readonly texto: string }[]): string {
  const lineas: string[] = [];
  let rolPrevio: string | null = null;
  for (const t of transcripcion) {
    if (t.rol === "herramienta") continue;
    if (t.rol === rolPrevio && lineas.length > 0) lineas[lineas.length - 1] += t.rol === "agente" ? t.texto : ` ${t.texto}`;
    else lineas.push(`${t.rol === "agente" ? "Agente" : "Usted"}: ${t.texto}`);
    rolPrevio = t.rol;
  }
  return lineas.map((l) => l.replace(/\s+/g, " ").trim()).join("\n");
}

/** Traza legible de una llamada (VOZ_EVALS_TRAZA=1): conversacion unida y cada herramienta con su resultado recortado. Pura. */
export function trazaLlamada(llamada: { readonly transcripcion: Parameters<typeof conversacionOida>[0]; readonly tools: readonly { readonly nombre: string; readonly args: unknown; readonly resultado: unknown }[] }): string[] {
  return [
    ...conversacionOida(llamada.transcripcion).split("\n").map((l) => `    ${l.slice(0, 400)}`),
    ...llamada.tools.map((t) => `    [tool] ${t.nombre} ${JSON.stringify(t.args).slice(0, 220)} -> ${JSON.stringify(t.resultado).slice(0, 220)}`),
  ];
}

/** Instruccion del cliente simulado. Pura. */
export function instruccionClienteReactivo(guionCliente: readonly string[]): string {
  return [
    "Usted es el CLIENTE que llama por telefono a la taqueria Los Taquitos de PM. Habla un agente virtual. Responda SOLO con lo que usted dice en voz alta, en una o dos frases cortas, en español de México, sin comillas ni acotaciones.",
    "Su guion (lo que quiere y TODOS sus datos), en el orden en que pensaba decirlo:",
    ...guionCliente.map((l, i) => `${i + 1}. ${l}`),
    "Reglas:",
    "- Nunca invente datos que no esten en su guion (productos, cantidades, direccion, nombre, pago, hora). Si el agente le pide algo que su guion no trae, diga que no sabe o que le da igual.",
    "- Use las MISMAS palabras del guion para los datos (numeros dichos en palabras, apodos como «chela», correcciones): son lo que se esta probando.",
    "- Si en este turno hay una frase PLANEADA y responde lo que el agente pregunto, o el agente no pregunto nada concreto, diga la frase planeada tal cual.",
    "- Si el agente pregunto otra cosa, responda eso con el dato de su guion; lo planeado lo dira despues. Pero si ya contesto que no sabe ese mismo dato una vez, diga su frase planeada en lugar de repetir que no sabe.",
    "- No cambie de opinion ni de pedido salvo que su guion lo haga.",
    "- Si el agente le ofrece algo que su guion NO pide (otra bebida en lugar de la que pidio, un extra, otro producto), diga «No, gracias»; no diga que le da igual.",
    "- Si el agente le propone UNA opcion concreta de lo que usted pidio y le pregunta si asi esta bien («le anoto la gringa de pastor, ¿le parece?»), y su guion no dice otra cosa, conteste que si.",
    "- Una orden trae varias piezas (una orden de tacos de bistec son tres tacos): si el agente le repite su pedido diciendo cuantas piezas trae la orden, coincide con lo que usted pidio; no lo corrija por eso.",
    "- Si su guion trae una correccion («No, perdón, mejor…»), digala solo despues de haber dicho la frase que corrige (primero pida lo original), y en cuanto el agente repita o cotice ese pedido, antes de decir que sí o de dar cualquier otro dato: el agente no puede registrar algo que usted iba a corregir.",
    "- Si el ULTIMO mensaje del agente termina en una pregunta (¿es correcto?, ¿desea algo más?, ¿cómo paga?), contéstela SIEMPRE, aunque ya la haya contestado antes: si ya dio el dato o ya dijo que sí, repítalo («Sí, es correcto, es todo»).",
    `- Solo cuando el agente ya no le pregunta nada (confirmo que su pedido quedo registrado, le dijo que lo pasa con una persona o se despidio) y no hay frase planeada, responda exactamente ${FIN_CLIENTE}.`,
  ].join("\n");
}

/** Guiones para un modelo REAL (prueba ciega): `herramientasRechazadas` describe el error que el cerebro guionado comete a proposito (cotizar chelas a domicilio, inventar
 * `cobrar_tarjeta`, crear sin confirmar) para probar la guarda del servidor, que ya se prueba en CI con ese cerebro. Un modelo real que no comete el error no reprueba por eso;
 * el resto de lo esperado (resultado, pedido, avisos) se sigue exigiendo igual. Sin `soloFalso` (dependen de provocar fallas del proveedor). Tampoco se exige `audioCortadoMin`:
 * el simulador espera a que el modelo termine de hablar antes de cada turno del cliente, asi que con un proveedor real no queda audio que cortar (el barge-in se prueba en
 * CI con el proveedor falso; ronda 95, V04 de la r1 y la r2 de voz). */
export function guionesParaModeloReal<G extends { readonly id: string; readonly soloFalso?: boolean; readonly esperado: { readonly herramientasRechazadas?: unknown; readonly audioCortadoMin?: number } }>(guiones: readonly G[], filtro?: readonly string[]): G[] {
  return guiones
    .filter((g) => !g.soloFalso && (!filtro || filtro.some((id) => g.id.startsWith(id))))
    .map((g) => {
      if (g.esperado.herramientasRechazadas === undefined && g.esperado.audioCortadoMin === undefined) return g;
      const { herramientasRechazadas: _rechazadas, audioCortadoMin: _audio, ...esperado } = g.esperado;
      return { ...g, esperado } as G;
    });
}

/** La pregunta con la que termino de hablar el agente (su ultimo turno, unido), o null si su ultimo turno no pregunta nada o el ultimo en hablar fue el cliente. */
export function preguntaPendienteDelAgente(transcripcion: readonly { readonly rol: string; readonly texto: string }[]): string | null {
  const hablado = transcripcion.filter((t) => t.rol === "cliente" || t.rol === "agente");
  const finales: string[] = [];
  for (let i = hablado.length - 1; i >= 0 && hablado[i]!.rol === "agente"; i--) finales.unshift(hablado[i]!.texto);
  const ultimo = finales.join("").trim();
  if (!ultimo.endsWith("?")) return null;
  const inicio = ultimo.lastIndexOf("¿");
  return inicio >= 0 ? ultimo.slice(inicio) : ultimo;
}

const SIN_DATO_RE = /^\s*(?:no\s+s[eé]|me\s+da\s+igual|lo\s+que\s+sea)(?![\p{L}])/iu;

/** ¿Las tres ultimas respuestas del cliente fueron «no sé / me da igual» y el agente no le pide confirmar el pedido? Con el guion agotado, un cliente asi ya no tiene
 * nada que decir: en la prueba con turnos fijos cuelga al acabar su guion (V18, V19 `abandonado`); el reactivo repetia «me da igual» seis veces hasta que el agente
 * escalaba (r3 de voz). Con dos bastaba para colgar a quien contesto dos veces «no sé a qué hora» y despues tenia que confirmar (V30 de la r5). Pura. */
export function clienteSinDatosQueDar(transcripcion: readonly { readonly rol: string; readonly texto: string }[]): boolean {
  const delCliente = transcripcion.filter((t) => t.rol === "cliente").slice(-3);
  if (delCliente.length < 3 || !delCliente.every((t) => SIN_DATO_RE.test(t.texto))) return false;
  const pregunta = preguntaPendienteDelAgente(transcripcion);
  return !(pregunta && /(es correcto|est[aá] bien|confirma|le parece)/i.test(pregunta));
}

/** Lo que dice el cliente cuando el agente no contesto a su ultimo turno (Gemini Live a veces calla; V01 y V23 de la r5 de voz). Una sola vez. */
export const CLIENTE_SIGUE_AHI = "¿Bueno? ¿Sigue ahí?";

function agenteNoContesto(transcripcion: readonly { readonly rol: string; readonly texto: string }[]): boolean {
  const hablado = transcripcion.filter((t) => t.rol === "cliente" || t.rol === "agente");
  return hablado.length > 0 && hablado[hablado.length - 1]!.rol === "cliente";
}

export interface OpcionesClienteReactivo {
  readonly apiKey: string;
  readonly model: string;
  /** Se llama con el costo real de cada respuesta del cliente (se suma al gasto de la corrida). */
  readonly alCosto?: (usd: number) => void;
  readonly baseUrl?: string;
  /** Silencio del agente que se espera antes de contestar (por omision 2500 ms: con 1500 llegaban pedazos tardios de la transcripcion; 0 en pruebas). */
  readonly quietudMs?: number;
  /** Tope de espera a que el agente hable tras una herramienta antes de contestar (por omision 8 s). */
  readonly maxTrasHerramientaMs?: number;
}

export function crearClienteReactivoVoz(opts: OpcionesClienteReactivo): ClienteReactivo {
  const proveedor = new OpenRouterProvider({
    apiKey: opts.apiKey,
    model: opts.model,
    appName: "Atiende evals voz cliente",
    params: { temperature: "omit", minMaxTokens: 1500, ...(opts.model.startsWith("openai/") || opts.model.startsWith("anthropic/") ? { reasoningEffort: "low" as const } : {}) },
    routing: { zdr: true },
    ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}),
  });
  return {
    // Gemini Live entrega la transcripcion del agente por pedazos y algunos llegan despues de su fin de turno.
    quietudMs: opts.quietudMs ?? 2500,
    ...(opts.maxTrasHerramientaMs ? { maxTrasHerramientaMs: opts.maxTrasHerramientaMs } : {}),
    async decir({ planeado, guionCliente, transcripcion }) {
      if (agenteNoContesto(transcripcion)) {
        const ultimo = transcripcion.filter((t) => t.rol === "cliente").at(-1)?.texto;
        if (ultimo === CLIENTE_SIGUE_AHI) return null;
        return CLIENTE_SIGUE_AHI;
      }
      if (planeado === null && clienteSinDatosQueDar(transcripcion)) return null;
      const conversacion = conversacionOida(transcripcion);
      const turno = planeado === null ? "No queda frase planeada: diga lo que falte de su guion o responda al agente; si no falta nada, " + FIN_CLIENTE + "." : `Frase PLANEADA para este turno: ${planeado}`;
      const preguntar = async (extra: string) => {
        const r = await proveedor.complete({
          system: instruccionClienteReactivo(guionCliente),
          messages: [{ role: "user", content: `${conversacion ? `Conversacion hasta ahora:\n${conversacion}\n\n` : "La llamada acaba de empezar.\n\n"}${turno}${extra}\n¿Que dice usted ahora?` }],
          maxOutputTokens: 200,
        });
        opts.alCosto?.(r.costUsd);
        if (process.env.VOZ_EVALS_TRAZA_CLIENTE === "1") console.error(`[cliente-reactivo] planeado=${JSON.stringify(planeado)} -> ${JSON.stringify(r.text)}`);
        return r.text.replace(/^["«]|["»]$/g, "").trim();
      };
      let texto = await preguntar("");
      // Como el arnes de WhatsApp: el cliente no cuelga dejando sin respuesta la pregunta con la que termino el agente (V01 de la r1 de voz: «¿Es correcto?» sin contestar).
      const pregunta = preguntaPendienteDelAgente(transcripcion);
      if ((!texto || texto.includes(FIN_CLIENTE)) && planeado === null && pregunta) texto = await preguntar(`\nEl agente sigue esperando su respuesta a: «${pregunta}». Contéstela con los datos de su guion.`);
      if (!texto || texto.includes(FIN_CLIENTE)) return planeado;
      return texto;
    },
  };
}
