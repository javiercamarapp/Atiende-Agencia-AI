// Resumen del pedido para LEERSE en una llamada (voz). Lo arma el SERVIDOR con la cotizacion, igual que `resumenCanonico` (WhatsApp), pero en frases cortas para el TTS:
// sin simbolos ($, ×, viñetas, asteriscos) ni saltos de linea, con el total en cifras + «pesos» (la forma que la compuerta «total oido» de la llamada reconoce)
// y la pregunta de confirmacion al final. Los precios por renglon no se leen: en la medicion con audio real el modelo decia mal el total o duplicaba un renglon al leerlos.
// PURO: no lee nada ni decide si el resumen procede (eso lo decide `registry.ts`).

export interface LineaResumenHablado {
  readonly name: string;
  /** Unidades cobradas del catalogo (ordenes cuando el producto se vende por orden). */
  readonly quantity: number;
  /** Piezas de UNA orden (`piezasPorOrdenDe`); null/undefined si el producto no se vende por orden. */
  readonly piezasPorOrden?: number | null;
  readonly tortilla?: string | null;
}

export interface EntradaResumenHablado {
  readonly lineas: readonly LineaResumenHablado[];
  readonly canal: "domicilio" | "recoger";
  /** Etiqueta de hora ya legible («hoy a las 8:30 pm»), si la cotizacion lleva hora. */
  readonly hora?: string;
  /** Direccion de entrega que el servidor ya conoce (a domicilio). */
  readonly direccion?: string;
  readonly nombre?: string;
  readonly pago: "efectivo" | "tarjeta";
  readonly efectivoCon?: number;
  readonly total: number;
}

/** Pregunta con la que cierra el resumen hablado: la respuesta «si» del cliente es la que abre la compuerta de la llamada. */
export const PREGUNTA_RESUMEN_HABLADO = "¿Es correcto?";

/** Tope de renglones leidos uno por uno: mas alla se resume («y N productos más») para no leer un minuto de pedido; el total ya los incluye. */
const MAX_RENGLONES_HABLADOS = 8;
const MAX_TEXTO_LIBRE = 120;

/** Importe para la voz: «328 pesos» o «328 pesos con 50 centavos» (forma que `contieneTotal` de la llamada reconoce como 328.50). */
export function pesosHablados(n: number): string {
  const centavos = Math.round(n * 100);
  const entero = Math.trunc(centavos / 100);
  const resto = Math.abs(centavos % 100);
  return resto === 0 ? `${entero} pesos` : `${entero} pesos con ${resto} centavos`;
}

/** Texto libre (nombre, direccion, producto) apto para una frase hablada: una linea, sin simbolos de formato ni signos que cierren la oracion a media frase. */
function limpio(texto: string): string {
  return texto
    .replace(/[*#`~>|•×$\n\r\t]/g, " ")
    .replace(/[!?¿¡;]+/g, " ")
    // Punto y dos puntos solo se conservan ENTRE cifras («8:30», «1.5 L»): sueltos cerrarian la oracion a media frase.
    .replace(/(?<!\d)[.:]+|[.:]+(?!\d)/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+,/g, ",")
    .trim()
    .slice(0, MAX_TEXTO_LIBRE)
    .trim();
}

function renglonHablado(l: LineaResumenHablado): string {
  const porOrden = typeof l.piezasPorOrden === "number" && l.piezasPorOrden > 1;
  // «Tacos de Bistec (orden de 3)» -> «2 órdenes de Tacos de Bistec»; el resto de parentesis («(1/2 orden)», «(600 ml)») se lee como aclaracion tras una coma.
  const sinOrden = porOrden ? l.name.replace(/\s*\(orden de \d+\)/i, "") : l.name;
  const nombre = limpio(sinOrden.replace(/\s*\(([^)]*)\)/g, ", $1"));
  const cantidad = porOrden ? `${l.quantity} ${l.quantity === 1 ? "orden" : "órdenes"} de ${nombre}` : `${l.quantity} ${nombre}`;
  const tortilla = l.tortilla ? `, en tortilla ${l.tortilla === "mixta" ? "mixta" : `de ${l.tortilla === "maiz" ? "maíz" : limpio(l.tortilla)}`}` : "";
  return `${cantidad}${tortilla}`;
}

/**
 * Resumen hablado: «Le confirmo su pedido: A; B. A domicilio en X. A nombre de N. Pago en efectivo. El total es de T pesos. ¿Es correcto?».
 * El total aparece UNA vez y siempre; un pedido largo recorta renglones (con aviso), nunca el total, el pago ni la pregunta.
 */
export function resumenHablado(e: EntradaResumenHablado): string {
  const visibles = e.lineas.slice(0, MAX_RENGLONES_HABLADOS).map(renglonHablado);
  const ocultos = e.lineas.length - visibles.length;
  if (ocultos > 0) visibles.push(`y ${ocultos} ${ocultos === 1 ? "producto" : "productos"} más`);
  const hora = e.hora ? limpio(e.hora) : "";
  const direccion = e.canal === "domicilio" && e.direccion ? limpio(e.direccion) : "";
  const entrega = e.canal === "recoger" ? `Para recoger en sucursal${hora ? `, ${hora}` : ""}.` : `A domicilio${direccion ? ` en ${direccion}` : ""}${hora ? `, ${hora}` : ""}.`;
  const nombre = e.nombre ? limpio(e.nombre) : "";
  const pago = e.pago === "tarjeta" ? `Pago con tarjeta${e.canal === "recoger" ? "" : "; le llevamos la terminal"}.` : `Pago en efectivo${typeof e.efectivoCon === "number" && e.efectivoCon > 0 ? `; paga con ${pesosHablados(e.efectivoCon).replace(" pesos", "")}` : ""}.`;
  return [`Le confirmo su pedido: ${visibles.join("; ")}.`, entrega, ...(nombre ? [`A nombre de ${nombre}.`] : []), pago, `El total es de ${pesosHablados(e.total)}.`, PREGUNTA_RESUMEN_HABLADO].join(" ");
}
