// Contadores DETERMINISTAS del agente de WhatsApp (rescate-orig-restaurantes-1 §3, P11 y P32). En voz la maquina de la llamada ya cuenta los
// malentendidos (`malentendidosMax: 2`); en WhatsApp dependia de que el modelo siguiera el prompt ("colonia no reconocida dos veces -> escalar").
// La clave `ubicacion_solicitada` lleva la cuenta de la solicitud del pin con el boton nativo (§5): se pide UNA sola vez por pedido.
// Aqui el SERVIDOR cuenta, entre turnos (migracion 047, `whatsapp_conversations.agent_counters`), y al llegar a 2 escala por su cuenta.
import type { RestaurantesRepository } from "../repository.ts";

export type ClaveContadorAgente = "colonia_no_reconocida" | "no_entiende" | "ubicacion_solicitada";

/** Con este numero de intentos seguidos el servidor escala (el mismo "dos veces" del prompt y de la maquina de voz). */
export const CONTADOR_AGENTE_UMBRAL = 2;

/** Textos fijos (siempre de usted, nunca prometen resultado) con que el servidor responde cuando escala por contador. */
export const COPY_ESCALACION_CONTADOR = {
  zona_no_reconocida: "No logro ubicar su colonia con lo que me indica. Permítame avisar al gerente de la sucursal para que le ayude; en un momento le responden.",
  no_entiende: "Disculpe, no logro entender bien su mensaje. Permítame avisar al gerente de la sucursal para que le ayude; en un momento le responden.",
} as const;

/** La respuesta del modelo pide repetir o dice que no entendio ("¿me puede repetir...?", "no le entendí"). Conservador: solo frases claras. */
export function pideRepetir(texto: string): boolean {
  return /\b(no (le )?entend[ií]|no (logro|alcanc[eé])( a)? (entender|escuchar)|me (puede|podr[ií]a) repetir|puede repetir(me)?|podr[ií]a repetir(me)?|repita(me)? (por favor|su)|¿me repite)/i.test(texto);
}

/**
 * Cerebro v2 (C4 ROB-04): ¿el mensaje del cliente es SOLO un nombre de persona («Gerardo Uc», «soy María José Pech»)? Un nombre no es un intento fallido de dar la
 * colonia: si el modelo lo manda a buscar_sucursal_cercana, no cuenta para el contador de colonia no reconocida. Conservador: 1 a 5 palabras de letras, sin
 * numeros ni palabras de direccion o de frase. Pura.
 */
export function pareceSoloNombre(texto: string): boolean {
  const t = sinPuntuacionFinal(String(texto ?? "").trim().replace(/^(?:soy|me llamo|mi nombre es|a nombre de)\s+/i, ""));
  if (!t || /\d/.test(t)) return false;
  const palabras = t.split(/\s+/);
  if (palabras.length < 1 || palabras.length > 5) return false;
  if (!palabras.every((p) => /^[\p{L}'´-]+$/u.test(p))) return false;
  return !palabras.some((p) => /^(?:en|col|colonia|fracc|fraccionamiento|calle|av|avenida|privada|cerca|frente|junto|por|del?|la|el|los|las|no|si|sí|es|esta|está|que|centro|norte|sur|oriente|poniente)$/i.test(p));
}

/** Palabras de una direccion que no nombran la colonia (no prueban que el cliente la haya escrito). */
const NO_NOMBRA_COLONIA = new Set(["colonia", "fraccionamiento", "fracc", "calle", "avenida", "numero", "casa", "entre", "esquina", "domicilio", "direccion", "merida", "yucatan", "centro", "norte", "oriente", "poniente", "privada", "residencial"]);

function palabrasDeColonia(texto: string): string[] {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z]+/).filter((p) => p.length >= 4 && !NO_NOMBRA_COLONIA.has(p));
}

/**
 * Cerebro v2: ¿la colonia que el modelo mando a buscar_sucursal_cercana viene en lo que el CLIENTE acaba de escribir? El contador de «colonia no reconocida» cuenta
 * intentos del cliente, no llamadas del modelo: una busqueda sin colonia (el cliente solo dijo «a domicilio») o con una que el cliente no escribio en este turno no
 * es un intento fallido de el. Compara por las primeras 4 letras de cada palabra (tolera acentos, plurales y una falta al final). Pura.
 */
export function intentoDeColoniaDelCliente(coloniaBuscada: unknown, textoDelCliente: string): boolean {
  if (typeof coloniaBuscada !== "string" || coloniaBuscada.trim() === "") return false;
  const delCliente = new Set(palabrasDeColonia(String(textoDelCliente ?? "")).map((p) => p.slice(0, 4)));
  return palabrasDeColonia(coloniaBuscada).some((p) => delCliente.has(p.slice(0, 4)));
}

/** Lo mismo que `.replace(/[.!]+$/, "")` en tiempo lineal (CodeQL js/polynomial-redos: ese regex era cuadratico con muchos «!» seguidos de otra letra). Pura. */
function sinPuntuacionFinal(texto: string): string {
  let fin = texto.length;
  while (fin > 0 && (texto[fin - 1] === "." || texto[fin - 1] === "!")) fin--;
  return texto.slice(0, fin);
}

/** Cuenta (o reinicia) y devuelve el valor; `null` = no hay donde contar (base sin migrar): el llamador usa su cuenta local del turno. */
export async function contarAgente(repo: RestaurantesRepository, organizationId: string, phone: string, clave: ClaveContadorAgente, accion: "incrementar" | "reiniciar"): Promise<number | null> {
  return repo.contadorAgenteWhatsApp(organizationId, phone, clave, accion);
}
