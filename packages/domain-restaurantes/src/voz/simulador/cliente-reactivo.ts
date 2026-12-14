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
    "- Si el agente pregunto otra cosa, responda eso con el dato de su guion; lo planeado lo dira despues.",
    "- No cambie de opinion ni de pedido salvo que su guion lo haga.",
    `- Si ya no tiene nada que agregar (el agente confirmo su pedido, le dijo que lo pasa con una persona o se despidio) y no hay frase planeada, responda exactamente ${FIN_CLIENTE}.`,
  ].join("\n");
}

export interface OpcionesClienteReactivo {
  readonly apiKey: string;
  readonly model: string;
  /** Se llama con el costo real de cada respuesta del cliente (se suma al gasto de la corrida). */
  readonly alCosto?: (usd: number) => void;
  readonly baseUrl?: string;
  /** Silencio del agente que se espera antes de contestar (por omision 1500 ms; 0 en pruebas). */
  readonly quietudMs?: number;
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
    quietudMs: opts.quietudMs ?? 1500,
    async decir({ planeado, guionCliente, transcripcion }) {
      const conversacion = conversacionOida(transcripcion);
      const turno = planeado === null ? "No queda frase planeada: diga lo que falte de su guion o responda al agente; si no falta nada, " + FIN_CLIENTE + "." : `Frase PLANEADA para este turno: ${planeado}`;
      const r = await proveedor.complete({
        system: instruccionClienteReactivo(guionCliente),
        messages: [{ role: "user", content: `${conversacion ? `Conversacion hasta ahora:\n${conversacion}\n\n` : "La llamada acaba de empezar.\n\n"}${turno}\n¿Que dice usted ahora?` }],
        maxOutputTokens: 200,
      });
      opts.alCosto?.(r.costUsd);
      if (process.env.VOZ_EVALS_TRAZA_CLIENTE === "1") console.error(`[cliente-reactivo] planeado=${JSON.stringify(planeado)} -> ${JSON.stringify(r.text)}`);
      const texto = r.text.replace(/^["«]|["»]$/g, "").trim();
      if (!texto || texto.includes(FIN_CLIENTE)) return planeado;
      return texto;
    },
  };
}
