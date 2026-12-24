// Pago por transferencia en el agente de WhatsApp (migracion 108). Lo aceptan los perfiles distintos de `taqueria_pm` con su propia fila de
// configuracion; PM sigue con efectivo o tarjeta.
//
// Dos candados que viven en el SERVIDOR (no en el prompt):
//   1. Los datos para transferir (banco, titular, cuenta) NUNCA entran al prompt ni a un resultado de herramienta: el servidor los agrega al final de
//      la respuesta solo cuando en ese turno se registro un pedido con transferencia. Ademas, en la respuesta del modelo se borra cualquier numero
//      con forma de cuenta (16 a 18 digitos, con o sin espacios/guiones) y cualquier «CLABE» seguida de numeros.
//   2. El pedido queda `pendiente`; «ya transferi» lo pasa a `por_verificar`; solo una persona del equipo lo marca `verificado`. Mientras no lo este,
//      cualquier frase del modelo que diga que el pago se recibio o confirmo se reemplaza por una neutra.
import type { RestaurantesRepository } from "./repository.ts";

export type FormaPago = "efectivo" | "tarjeta" | "transferencia";
/** `no_llego` (migracion 196): una persona reviso la cuenta y el dinero no esta; si el cliente vuelve a avisar, regresa a `por_verificar`. */
export type EstadoPagoTransferencia = "pendiente" | "por_verificar" | "verificado" | "no_llego";

export const ESTADOS_PAGO_TRANSFERENCIA: readonly EstadoPagoTransferencia[] = ["pendiente", "por_verificar", "verificado", "no_llego"];

/** Estados que siguen esperando a que alguien del equipo revise la cuenta. */
export const ESTADOS_TRANSFERENCIA_POR_REVISAR: readonly EstadoPagoTransferencia[] = ["pendiente", "por_verificar"];

/** Valor de la columna -> estado conocido; cualquier otra cosa (columna nueva, vacia) = `null`. */
export function estadoPagoTransferencia(valor: unknown): EstadoPagoTransferencia | null {
  return ESTADOS_PAGO_TRANSFERENCIA.find((e) => e === valor) ?? null;
}

/** Lo que el servidor responde a `crear_pedido` / `cotizar_pedido` con transferencia en una cuenta que no la recibe (PM, sin configuracion, voz). */
export const TRANSFERENCIA_NO_ACEPTADA = "Esta cuenta no recibe transferencias; ofrezca efectivo o tarjeta.";

/** Nota que lleva el pedido creado contra la base SIN la 108 (el CHECK viejo no admite 'transferencia': se guarda sin forma de pago). */
export const NOTA_PAGO_TRANSFERENCIA_SIN_MIGRAR = "Pago: transferencia (por verificar)";

/** Encabezado fijo del bloque de datos que agrega el servidor; sirve tambien para quitarlo del historial que ve el modelo. */
export const ENCABEZADO_DATOS_TRANSFERENCIA = "Datos para transferir:";
/** Lo que el modelo ve en el historial en lugar del bloque de datos. */
export const MARCA_DATOS_TRANSFERENCIA_EN_HISTORIAL = "[El sistema envió aquí los datos para transferir; no los repita.]";

/** Pedido registrado con transferencia y datos capturados. */
export const AVISO_PAGO_PENDIENTE = "Su pedido quedó registrado con pago por transferencia pendiente. Cuando transfiera, avísenos por aquí y el equipo verificará el pago.";
/** Pedido registrado con transferencia SIN datos capturados: el turno escala con motivo `transferencia`. */
export const AVISO_DATOS_POR_ENVIAR = "Su pedido quedó registrado con pago por transferencia pendiente. En un momento el equipo le manda por aquí los datos para transferir.";
/** Sin datos y sin poder avisar al equipo: no se promete que alguien los mandara. */
export const AVISO_DATOS_NO_DISPONIBLES = "Su pedido quedó registrado con pago por transferencia pendiente, pero en este momento no puedo enviarle los datos para transferir. Por favor escríbanos de nuevo en unos minutos.";

/** Frase neutra que reemplaza un numero de cuenta escrito por el modelo. */
export const CUENTA_OMITIDA = "[dato omitido]";
/** Frase neutra que reemplaza una afirmacion de pago recibido cuando el pago no esta verificado. */
export const PAGO_SIN_VERIFICAR = "El equipo verificará su pago y le confirmará por aquí.";

// Secuencias de 16 a 18 digitos con separadores opcionales (espacio, guion, punto) entre ellos. Se exige que no haya otro digito pegado a los extremos.
const CUENTA_LARGA = /(?<!\d)\d(?:[ \-.]?\d){15,17}(?![ \-.]?\d)/g;
// «CLABE» (o «clabe interbancaria») seguida de cualquier numero, aunque sea corto o venga despues de dos puntos.
const CLABE_CON_NUMERO = /\bclabe(?:\s+interbancaria)?\s*(?:es\s*|:|#|n[uú]m(?:ero)?\.?)?\s*\d[\d \-.]*/gi;

/** Borra de un texto del MODELO cualquier numero con forma de cuenta y cualquier «CLABE» seguida de numeros. */
export function quitarNumerosDeCuenta(texto: string): string {
  return texto.replace(CLABE_CON_NUMERO, `CLABE ${CUENTA_OMITIDA}`).replace(CUENTA_LARGA, CUENTA_OMITIDA);
}

// Afirmaciones de pago recibido / confirmado / verificado. Solo frases que dan el pago por hecho (no «cuando recibamos su pago»).
const PAGO_RECIBIDO: readonly RegExp[] = [
  /\b(?:ya\s+)?(?:recibimos|hemos\s+recibido|confirmamos|verificamos|validamos|tenemos)\s+(?:su|tu|el)\s+(?:pago|transferencia|dep[oó]sito)\b/i,
  /\b(?:su|tu|el)\s+(?:pago|transferencia|dep[oó]sito)\s+(?:ya\s+)?(?:est[aá]|qued[oó]|fue|ha\s+sido|se\s+ha)\s+(?:recibid[oa]|confirmad[oa]|verificad[oa]|validad[oa]|acreditad[oa]|registrad[oa])\b/i,
  /\b(?:pago|transferencia|dep[oó]sito)\s+(?:recibid[oa]|confirmad[oa]|verificad[oa]|acreditad[oa])\b/i,
  /\bya\s+(?:qued[oó]|est[aá])\s+pagad[oa]\b/i,
  /\b(?:qued[oó]|est[aá])\s+(?:ya\s+)?pagad[oa]\b/i,
];

/** ¿El texto afirma que el pago ya se recibio / confirmo? */
export function afirmaPagoRecibido(texto: string): boolean {
  return PAGO_RECIBIDO.some((re) => re.test(texto));
}

/** Reemplaza cada oracion que afirma el pago recibido por la frase neutra (una sola vez aunque haya varias). */
export function quitarAfirmacionDePago(texto: string): string {
  let puesta = false;
  const partes = texto.split(/(?<=[.!?\n])/);
  const salida = partes.map((p) => {
    if (!afirmaPagoRecibido(p)) return p;
    if (puesta) return "";
    puesta = true;
    const inicio = /^\s*/.exec(p)?.[0] ?? "";
    return `${inicio}${PAGO_SIN_VERIFICAR}${/\n$/.test(p) ? "\n" : ""}`;
  });
  return salida.join("").replace(/[ \t]+\n/g, "\n").replace(/ {2,}/g, " ").trim();
}

/** Bloque que el servidor agrega a la respuesta (el texto lo capturo el dueno; se respeta tal cual, recortado). */
export function bloqueDatosTransferencia(texto: string): string {
  return `${ENCABEZADO_DATOS_TRANSFERENCIA}\n${texto.trim()}`;
}

/** El historial que ve el modelo nunca lleva el bloque de datos: se corta desde el encabezado. */
export function quitarBloqueDatosDelHistorial(contenido: string): string {
  const i = contenido.indexOf(ENCABEZADO_DATOS_TRANSFERENCIA);
  if (i < 0) return contenido;
  return `${contenido.slice(0, i).trimEnd()}\n${MARCA_DATOS_TRANSFERENCIA_EN_HISTORIAL}`.trim();
}

/** Lectura de los datos de UN alcance (`propertyId` nulo = toda la cuenta). `disponible: false` = base sin la 108. */
export interface LecturaDatosTransferencia {
  readonly disponible: boolean;
  readonly texto: string | null;
}

/** Datos que aplican a un pedido: primero los de su marca/sucursal, luego los de la cuenta. */
export async function resolverDatosTransferencia(repo: RestaurantesRepository, organizationId: string, propertyId: string | null): Promise<LecturaDatosTransferencia> {
  if (!repo.leerDatosTransferencia) return { disponible: false, texto: null };
  if (propertyId) {
    const marca = await repo.leerDatosTransferencia(organizationId, propertyId);
    if (!marca.disponible) return marca;
    if (marca.texto) return marca;
  }
  return repo.leerDatosTransferencia(organizationId, null);
}

/** Pedido que el cliente dijo haber pagado (paso a `por_verificar`). */
export interface AvisoPagoTransferencia {
  readonly orderId: string;
  readonly propertyId: string | null;
}

/** La base exige otra persona / otro alcance (42501). */
export class PagoTransferenciaSinAccesoError extends Error {}
/** El pedido no es un pago por transferencia (22023). */
export class PagoTransferenciaNoAplicaError extends Error {}
