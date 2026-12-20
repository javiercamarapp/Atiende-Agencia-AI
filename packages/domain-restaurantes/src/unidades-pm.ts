// PAQUETE A (PM): tabla de unidades por orden y desambiguación orden / kilo / pieza.
// Datos del menú vigente y de las decisiones del dueño; SIN precios. Funciones puras: no tocan la base ni el modelo.
// ENLAZADO: `avisoUnidadPorTabla` (desde buscar_producto en registry.ts) y `bloqueCantidadNoMultiplo` (llm-turn-handler.ts, R19 G4 / T7-012), que usa `analizarPiezasPedidas`.
// NO ENLAZADO todavía (lo usará un validador del flujo de pedido): piezasDeOrdenes, clasificarMedida y clasificarMedidas; hoy solo las ejercen las pruebas.
// La herramienta de cotización sigue siendo la autoridad (pack_size del menú); esto es la regla de apoyo para validar y para armar la pregunta.
import { sinAcentos } from "./product-search.ts";

export type FamiliaUnidadPm = {
  readonly familia: string;
  readonly patron: RegExp;
  /** Piezas que trae UNA orden (1 = se vende individual / una pieza por orden). */
  readonly piezasPorOrden: number;
  /** true si la cifra es aproximada: nunca se usa para convertir piezas a órdenes. */
  readonly aproximado: boolean;
};

// Solo lo que esta en el menu vigente (web/PDF 2026) o en las decisiones del dueño (21-oct); nada mas. Patrones sobre el nombre sin acentos y en minusculas,
// anclados al inicio para no confundir "Frances Suizo" (torta) con "Suizo de Pastor" (orden de 5) ni "Ceiba Mestiza" (cerveza) con una mestiza.
export const TABLA_UNIDADES_PM: readonly FamiliaUnidadPm[] = [
  { familia: "flauta", patron: /^flautas?\b/, piezasPorOrden: 1, aproximado: false },
  { familia: "quesobich", patron: /\bquesobich\b/, piezasPorOrden: 1, aproximado: false },
  { familia: "gringa", patron: /^gringas?\b/, piezasPorOrden: 2, aproximado: false },
  { familia: "mestiza", patron: /^mestizas?\b/, piezasPorOrden: 2, aproximado: false },
  { familia: "alambre", patron: /^alambres?\b/, piezasPorOrden: 5, aproximado: false },
  { familia: "suizo", patron: /^(?:tacos? )?suizos?\b/, piezasPorOrden: 5, aproximado: false },
  { familia: "papadzules", patron: /^papadzules?\b/, piezasPorOrden: 5, aproximado: false },
  { familia: "codzitos", patron: /^codzitos?\b/, piezasPorOrden: 4, aproximado: false },
  { familia: "tacos-cochinita", patron: /^tacos? de cochinita\b/, piezasPorOrden: 4, aproximado: false },
  { familia: "alitas", patron: /\balitas?\b/, piezasPorOrden: 7, aproximado: false },
  { familia: "crujientes", patron: /^crujientes?\b/, piezasPorOrden: 12, aproximado: true },
  { familia: "tacos-3", patron: /^tacos? de (?:chorizo|bistec|pechuga|pollo|chuleta|costilla|arrachera|poc)/, piezasPorOrden: 3, aproximado: false },
  { familia: "taco-individual", patron: /^tacos? (?:al pastor|de pastor|de rajas|de champi)/, piezasPorOrden: 1, aproximado: false },
];

export function familiaUnidadPm(nombreProducto: string): FamiliaUnidadPm | null {
  const n = sinAcentos(nombreProducto).toLowerCase();
  return TABLA_UNIDADES_PM.find((f) => f.patron.test(n)) ?? null;
}

export type AnalisisPiezas =
  | { readonly tipo: "ok"; readonly ordenes: number; readonly piezasPorOrden: number }
  | { readonly tipo: "no_multiplo"; readonly piezasPorOrden: number; readonly opciones: readonly number[] }
  | { readonly tipo: "aproximado"; readonly piezasPorOrden: number }
  | { readonly tipo: "sin_dato" }
  | { readonly tipo: "invalida" };

/** El cliente pidió `piezas` de un producto: ¿son órdenes completas? Nunca redondea por su cuenta: devuelve las opciones para preguntar. */
export function analizarPiezasPedidas(nombreProducto: string, piezas: number): AnalisisPiezas {
  if (!Number.isInteger(piezas) || piezas < 1) return { tipo: "invalida" };
  const f = familiaUnidadPm(nombreProducto);
  if (!f) return { tipo: "sin_dato" };
  if (f.aproximado) return { tipo: "aproximado", piezasPorOrden: f.piezasPorOrden };
  const n = f.piezasPorOrden;
  if (piezas % n === 0) return { tipo: "ok", ordenes: piezas / n, piezasPorOrden: n };
  const lower = Math.floor(piezas / n) * n;
  const upper = Math.ceil(piezas / n) * n;
  return { tipo: "no_multiplo", piezasPorOrden: n, opciones: lower >= n ? [lower, upper] : [upper] };
}

/**
 * R22 (R4): piezas que trae UNA orden de este renglon para MOSTRARSELAS al cliente: SOLO el `packSize` del catalogo si es > 1. Sin `packSize` la cantidad del renglon puede ser PIEZAS
 * («4 gringas» llega como 4), asi que la tabla del dueño no se usa para etiquetar (daria «4 órdenes (8 piezas)»). Tampoco se etiqueta una media orden, un cuarto, un kilo, un combo,
 * un paquete, una salsa o un extra: el nombre dice otra unidad. `null` sin dato (nunca se inventa).
 */
const NOMBRE_NO_ES_ORDEN_ENTERA = /(?:^|[^a-z0-9])(?:media|medio|1\/2|1\/4|cuarto|kilo|kilos|kg|combo|paquete|salsas?|extras?)(?:[^a-z0-9]|$)/;
export function piezasPorOrdenDe(nombreProducto: string, packSize: number | null | undefined): number | null {
  if (typeof packSize !== "number" || !Number.isInteger(packSize) || packSize <= 1) return null;
  if (NOMBRE_NO_ES_ORDEN_ENTERA.test(sinAcentos(nombreProducto).toLowerCase())) return null;
  return packSize;
}

/** Piezas que suman N órdenes (3 órdenes de gringas = 6). null si la tabla no lo sabe o es aproximado. */
export function piezasDeOrdenes(nombreProducto: string, ordenes: number): number | null {
  const f = familiaUnidadPm(nombreProducto);
  if (!f || f.aproximado || !Number.isInteger(ordenes) || ordenes < 1) return null;
  return ordenes * f.piezasPorOrden;
}

export type MedidaClasificada = {
  readonly medida: "kilo" | "orden" | "pieza" | "ambigua" | "sin_medida";
  readonly kg?: number;
  readonly cantidad?: number;
  readonly pregunta?: string;
};

const NUMEROS: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };
const CARNE = /\b(?:pastor|bistec|arrachera|chuleta|pechuga|pollo|costilla|poc[ -]?chuc)\b/;

function cantidadDe(token: string | undefined): number | null {
  if (!token) return null;
  if (/^\d+$/.test(token)) return parseInt(token, 10);
  return NUMEROS[token] ?? null;
}

/** Clasifica cómo mide el cliente lo que pide: kilo, orden o pieza. Lo dudoso es «ambigua» con la pregunta que debe hacer el agente. */
export function clasificarMedida(texto: string): MedidaClasificada {
  const t = sinAcentos(texto).toLowerCase().replace(/\s+/g, " ").trim();
  // «1/2 orden de nachos de pastor» o «media orden de nachos»: el platillo nombrado (nachos, frijoles charros) fija que es media ORDEN.
  const mediaOrdenPlatillo = /\b(?:media orden|1\/2 orden)(?: de)? (?:nachos|frijoles)/.test(t);
  if (mediaOrdenPlatillo) return { medida: "orden", cantidad: 0.5 };
  if (/\bmedia orden\b|\b1\/2 orden\b/.test(t)) {
    return { medida: "ambigua", pregunta: "¿Media orden del platillo (solo hay de nachos y frijoles charros) o medio kilo de carne?" };
  }
  if (/\bkilo y medio\b|\b1 ?1\/2 ?(?:kg|kilos?)\b|\b1\.5 ?(?:kg|kilos?)\b/.test(t)) return { medida: "kilo", kg: 1.5 };
  if (/\b(?:1\/4|un cuarto|cuarto)\b/.test(t) && (CARNE.test(t) || /kilo/.test(t))) return { medida: "kilo", kg: 0.25 };
  if (/\b(?:3\/4|tres cuartos)\b/.test(t) && (CARNE.test(t) || /kilo/.test(t))) return { medida: "kilo", kg: 0.75 };
  if (/\b(?:1\/2|medio|medio kilo|500 ?g)\b/.test(t) && (CARNE.test(t) || /kilo|\bkg\b/.test(t)) && !/\borden(?:es)?\b/.test(t)) return { medida: "kilo", kg: 0.5 };
  const kilos = t.match(/\b(\d+|un|una|uno|dos|tres|cuatro|cinco)\s*(?:kilos?|kgs?)\b/);
  if (kilos) return { medida: "kilo", kg: cantidadDe(kilos[1]) ?? undefined };
  const ordenes = t.match(/\b(\d+|un|una|uno|dos|tres|cuatro|cinco|seis)\s+orden(?:es)?\s+de\s+(.+)/) ?? t.match(/\b(\d+|un|una|uno|dos|tres|cuatro|cinco|seis)\s+orden(?:es)?\b/);
  if (ordenes) {
    const resto = ordenes[2] ?? "";
    // «una orden de pastor» a secas: el pastor es individual, no hay «orden» de N tacos.
    if (/^pastor\b/.test(resto) || /^tacos? (?:de |al )?pastor\b/.test(resto)) {
      return { medida: "ambigua", cantidad: cantidadDe(ordenes[1]) ?? undefined, pregunta: "El pastor se vende por taco: ¿cuántos tacos de pastor quiere?" };
    }
    return { medida: "orden", cantidad: cantidadDe(ordenes[1]) ?? undefined };
  }
  if (/\buna orden de pastor\b/.test(t)) return { medida: "ambigua", pregunta: "El pastor se vende por taco: ¿cuántos tacos de pastor quiere?" };
  // «3 de pastor»: numero y carne sin unidad -> hay que aclarar (pieza, orden o peso); nunca queda mudo.
  const suelto = t.match(/^(\d+|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s+de\s+(.+)/);
  if (suelto && CARNE.test(suelto[2] ?? "") ) {
    const n = cantidadDe(suelto[1]);
    return { medida: "ambigua", cantidad: n ?? undefined, pregunta: `¿Son ${n ?? "esa cantidad de"} piezas (tacos), ${n ?? "esa cantidad de"} órdenes o por peso (kilos)?` };
  }
  const piezas = t.match(/\b(\d+|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s+(?:tacos?|gringas?|mestizas?|quesadillas?|flautas?|alitas?|piezas?)\b/);
  if (piezas) return { medida: "pieza", cantidad: cantidadDe(piezas[1]) ?? undefined };
  return { medida: "sin_medida" };
}

/**
 * Mensajes con VARIAS medidas («2 tacos y medio kilo de pastor»): devuelve una por segmento, en orden, sin perder ninguna.
 * Los segmentos sin medida se omiten salvo que todo el mensaje no tenga ninguna (entonces devuelve [sin_medida]).
 */
export function clasificarMedidas(texto: string): MedidaClasificada[] {
  const t = sinAcentos(texto).replace(/\bkilo y medio\b/g, "kilo_y_medio").replace(/\bmedio y medio\b/g, "medio_y_medio");
  const segmentos = t.split(/\s+y\s+|,|;|\s+mas\s+|\s+con\s+/).map((x) => x.replace("kilo_y_medio", "kilo y medio").replace("medio_y_medio", "medio y medio").trim()).filter(Boolean);
  const out: MedidaClasificada[] = [];
  let ultimaCarne = "";
  for (const seg of segmentos) {
    const carne = seg.match(CARNE)?.[0];
    if (carne) ultimaCarne = carne;
    // «medio kilo de pastor y un cuarto de bistec»: el segmento sin carne hereda la anterior solo para decidir que es peso.
    const r = clasificarMedida(seg);
    if (r.medida !== "sin_medida") out.push(r);
  }
  void ultimaCarne;
  return out.length > 0 ? out : [{ medida: "sin_medida" }];
}

/**
 * Aviso de unidad para productos de la tabla cuyo pack_size NO viene en el menú de la base (packSize null) y que `unidadDeVenta` no cubre:
 * le dice al agente cuántas piezas trae la orden para que no cotice cantidades que no son órdenes completas. Con pack_size explícito manda la herramienta.
 */
export function avisoUnidadPorTabla(product: { readonly name: string; readonly packSize: number | null | undefined }): string | null {
  if (product.packSize !== null && product.packSize !== undefined) return null;
  const f = familiaUnidadPm(product.name);
  if (!f || f.aproximado || f.piezasPorOrden < 2) return null;
  return (
    `Según el menú, cada orden de este producto trae ${f.piezasPorOrden} piezas y solo se vende en órdenes completas. Como el menú no trae pack_size para este renglón, el servidor cobra UNA orden por cada unidad: requested_quantity cuenta ÓRDENES (una orden = 1, no multiplique por las piezas). ` +
    `Si el cliente pide piezas que no son múltiplo de ${f.piezasPorOrden}, no cotices: explícalo y ofrece la orden completa más cercana hacia abajo o hacia arriba.`
  );
}

// ── R19 (G4 / T7-012): cantidad que NO es multiplo de la orden ───────────────────────────────────────────────────────────────────────────────
// El modelo preguntaba «¿3 o 6?» sin explicar por que ni dar el precio de la orden, o cotizaba piezas sueltas. El servidor detecta el mensaje del cliente («4 tacos de bistec»,
// «3 gringas de pastor») con la tabla de unidades y le fija al modelo, SOLO para ese turno, lo que debe decir. Los PRECIOS no se escriben aqui: los da buscar_producto.

const NUM = "\\d{1,3}|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez";
const PIEZAS_PEDIDAS = new RegExp(`\\b(${NUM})\\s+(tacos?|gringas?|mestizas?)(?:\\s+(?:de|al))?(?:\\s+([a-z]+(?:\\s+[a-z]+)?))?`, "g");
// «tacos de bistec 4» (la cantidad al final). Sin unidades de medida, hora ni dinero detras para no confundir «tacos de bistec 4 pesos».
const PIEZAS_AL_FINAL = new RegExp(`\\b(tacos?|gringas?|mestizas?)\\s+(?:de|al)\\s+([a-z]+)\\s+(${NUM})\\b(?!\\s*(?:pesos|kg|kilos?|min|minutos|horas?|hrs|am|pm|:|\\$))`, "g");
const CONECTORES = new Set(["con", "para", "y", "en", "por", "de", "sin", "a", "al", "mas", "que"]);
// Contexto que NO es un pedido nuevo: pasado («ordene», «pedi», «llegaron»), reclamo, cancelacion o correccion («ya no quiero», «mejor»). Esos mensajes los maneja el resto del agente.
const CONTEXTO_QUE_NO_PIDE = /\b(?:ordene|ordeno|pedi|pidio|compre|recibi|llego|llegaron|mandaron|enviaron|trajeron|hace|ayer|antes|ya no|cancel\w*|en vez|en lugar|corrig\w*|cambi\w*|equivoc\w*|mejor|quite|quita\w*|devol\w*|reembols\w*|queja)\b/;

function prefijoDeLaClausula(texto: string, indice: number): string {
  const antes = texto.slice(0, indice);
  const corte = Math.max(antes.lastIndexOf("."), antes.lastIndexOf(","), antes.lastIndexOf(";"), antes.lastIndexOf("?"), antes.lastIndexOf("!"), antes.lastIndexOf("\n"));
  return antes.slice(corte + 1);
}

export interface CantidadNoMultiplo {
  readonly piezas: number;
  readonly producto: string;
  readonly piezasPorOrden: number;
  readonly opciones: readonly number[];
}

/** C3 PED-13 (cerebro v2): con `gringasYMestizasPorOrden` cada gringa o mestiza que nombra el cliente es UNA orden (platillo), no una pieza: no entra a la regla de piezas. */
export interface OpcionesCantidadNoMultiplo {
  readonly gringasYMestizasPorOrden?: boolean;
}

/** Pura: renglones de un mensaje del cliente cuya cantidad en PIEZAS no es un numero exacto de ordenes (4 tacos de bistec, 3 gringas). Lo que no esta en la tabla o es multiplo, no aparece. */
export function cantidadesNoMultiplo(texto: string, opciones: OpcionesCantidadNoMultiplo = {}): CantidadNoMultiplo[] {
  const t = sinAcentos(texto).toLowerCase();
  const out: CantidadNoMultiplo[] = [];
  const agrega = (cantidad: string, unidad: string, producto: string | undefined, indice: number) => {
    if (CONTEXTO_QUE_NO_PIDE.test(prefijoDeLaClausula(t, indice))) return;
    if (opciones.gringasYMestizasPorOrden && /^(?:gringas?|mestizas?)$/.test(unidad)) return;
    const piezas = /^\d+$/.test(cantidad) ? parseInt(cantidad, 10) : NUMEROS[cantidad];
    if (!piezas) return;
    const resto = (producto ?? "").split(/\s+/).filter((w) => w && !CONECTORES.has(w)).slice(0, 2);
    const nombre = `${unidad}${resto.length ? ` de ${resto.join(" ")}` : ""}`;
    const a = analizarPiezasPedidas(nombre, piezas);
    if (a.tipo === "no_multiplo" && !out.some((o) => o.piezas === piezas && o.producto === nombre)) out.push({ piezas, producto: nombre, piezasPorOrden: a.piezasPorOrden, opciones: a.opciones });
  };
  for (const m of t.matchAll(PIEZAS_PEDIDAS)) agrega(m[1]!, m[2]!, m[3], m.index ?? 0);
  for (const m of t.matchAll(PIEZAS_AL_FINAL)) agrega(m[3]!, m[1]!, m[2], m.index ?? 0);
  return out;
}

/** Bloque de sistema para el turno: que explicar y preguntar. Vacio si ningun renglon es no multiplo. */
export function bloqueCantidadNoMultiplo(mensajes: readonly string[], opciones: OpcionesCantidadNoMultiplo = {}): string {
  const vistos = new Set<string>();
  const lineas: string[] = [];
  for (const texto of mensajes) {
    for (const c of cantidadesNoMultiplo(texto, opciones)) {
      const clave = `${c.producto}:${c.piezas}`;
      if (vistos.has(clave)) continue;
      vistos.add(clave);
      const opciones = c.opciones.map((o) => `${o} piezas (${o / c.piezasPorOrden} ${o / c.piezasPorOrden === 1 ? "orden" : "ordenes"})`).join(" o ");
      const ordenes = c.piezasPorOrden <= 2 ? ` Pregunte tambien si quiso ${c.piezas} ORDENES (${c.piezas * c.piezasPorOrden} piezas), no ${c.piezas} piezas.` : "";
      lineas.push(`- Si el cliente esta pidiendo ahora ${c.piezas} ${c.producto}, recuerde que se venden en ordenes de ${c.piezasPorOrden} piezas y ${c.piezas} no es un numero exacto de ordenes.${ordenes} Opciones validas: ${opciones}.`);
    }
  }
  if (lineas.length === 0) return "";
  return [
    "REGLA DEL SERVIDOR PARA ESTE TURNO (cantidad que no es multiplo de la orden):",
    ...lineas,
    "Aplica SOLO si el cliente esta haciendo ese pedido ahora; si reclama, corrige o cancela un pedido ya hecho, ignore esta regla y siga las demas. Si buscar_producto trae otro pack_size para ese producto, manda la herramienta (nunca cambie la cantidad que pidio el cliente). En ESTE mensaje: (1) dígale con calidez QUE se vende en ordenes de N piezas y por que esa cantidad no se puede; (2) ofrezca las opciones validas con el PRECIO de cada una tomado de buscar_producto (nunca de memoria ni calculado de cabeza: orden y dos ordenes); (3) no cotice, no cree pedido y no cambie la cantidad por su cuenta: espere a que el cliente elija. No repita esta regla ni mencione al servidor.",
  ].join("\n");
}

// ── C3 PED-13 (cerebro v2): «dos gringas de costilla y una mestiza de pastor» ─────────────────────────────────────────────────────────────────────
// El menu real trae cada gringa y cada mestiza como «Orden de 2 tacos» (pack_size 2, requested_quantity en PIEZAS) y el cliente las pide por platillo: «una mestiza» es UNA orden ($168),
// no una pieza que «no se vende suelta». El agente preguntaba piezas u ordenes hasta 4 veces y el cliente quitaba la mestiza. Con cerebro v2 se toma como ordenes, salvo que el cliente
// hable de piezas o tacos (o diga «orden(es)», que ya es explicito).

const PIEZAS_POR_ORDEN_GRINGA_MESTIZA = 2;
const GRINGA_O_MESTIZA_PEDIDA = new RegExp(`\\b(${NUM})\\s+(gringas?|mestizas?)\\b(?:\\s+(?:de|al)\\s+([a-z]+(?:[ -]chuc)?))?`, "g");
/** El cliente habla de piezas o tacos sueltos de gringa/mestiza, o ya dijo «orden(es)»: no se supone nada. */
const UNIDAD_EXPLICITA_GRINGA_MESTIZA = /\b(?:piezas?|tacos?|pzas?)\s+(?:de\s+)?(?:gringas?|mestizas?)\b|\b(?:gringas?|mestizas?)\b[^.,;]*\b(?:piezas?|pzas?|tacos?\s+suelt)|\bordenes?\s+de\s+(?:gringas?|mestizas?)\b/;

export interface GringaOMestizaPedida {
  readonly cantidad: number;
  /** «gringas de costilla», «mestiza de pastor» (sin acentos). */
  readonly producto: string;
}

/** Pura: gringas y mestizas que el cliente pide contando platillos («dos gringas de costilla», «una mestiza de pastor»). Vacio si habla de piezas/tacos o dice «ordenes». */
export function gringasYMestizasPedidas(texto: string, opciones: { readonly elipsis?: boolean } = {}): GringaOMestizaPedida[] {
  const t = sinAcentos(texto).toLowerCase();
  if (UNIDAD_EXPLICITA_GRINGA_MESTIZA.test(t)) return [];
  const out: GringaOMestizaPedida[] = [];
  const agrega = (cantidad: number | undefined, producto: string): void => {
    if (cantidad && !out.some((o) => o.producto === producto && o.cantidad === cantidad)) out.push({ cantidad, producto });
  };
  const numero = (n: string): number | undefined => (/^\d+$/.test(n) ? parseInt(n, 10) : NUMEROS[n]);
  for (const m of t.matchAll(GRINGA_O_MESTIZA_PEDIDA)) {
    if (CONTEXTO_QUE_NO_PIDE.test(prefijoDeLaClausula(t, m.index ?? 0))) continue;
    if (!numero(m[1]!)) continue;
    agrega(numero(m[1]!), `${m[2]}${m[3] ? ` de ${m[3]}` : ""}`);
    // «2 mestizas de pastor y 1 de chuleta», «dos gringas de costilla, una de bistec»: lo que sigue con «N de <relleno>» es otro platillo de la MISMA familia.
    if (!opciones.elipsis || !m[3]) continue;
    let resto = t.slice((m.index ?? 0) + m[0].length);
    for (let sigue = ELIPSIS_DE_RELLENO.exec(resto); sigue; sigue = ELIPSIS_DE_RELLENO.exec(resto)) {
      agrega(numero(sigue[1]!), `${m[2]} de ${sigue[2]}`);
      resto = resto.slice(sigue[0].length);
    }
  }
  return out;
}
const ELIPSIS_DE_RELLENO = new RegExp(`^\\s*(?:,\\s*(?:y\\s+)?|y\\s+)(${NUM})\\s+de\\s+([a-z]+(?:[ -]chuc)?)\\b`);

/** Bloque de sistema del turno (solo cerebro v2): cada gringa/mestiza contada es una orden; dice el requested_quantity. Vacio si el cliente no las conto. */
export function bloqueGringasYMestizasComoOrdenes(mensajes: readonly string[]): string {
  const pedidas = mensajes.flatMap((m) => gringasYMestizasPedidas(m));
  if (pedidas.length === 0) return "";
  // C3 PED-28: la frase para el cliente va aparte del requested_quantity. Con solo «requested_quantity 4» el agente dijo «2 órdenes (4 mestizas)» y el cliente bajó a 1 orden.
  const lineas = pedidas.map((p) => {
    const singular = p.producto.replace(/^(gringa|mestiza)s\b/, "$1");
    const ordenes = `${p.cantidad} ${p.cantidad === 1 ? "orden" : "órdenes"} de ${singular} (${PIEZAS_POR_ORDEN_GRINGA_MESTIZA} tacos${p.cantidad === 1 ? "" : " cada una"})`;
    return `- ${p.cantidad} ${p.producto} = ${ordenes}: requested_quantity ${p.cantidad * PIEZAS_POR_ORDEN_GRINGA_MESTIZA}. Al cliente dígale «${ordenes}».`;
  });
  return [
    "REGLA DEL SERVIDOR PARA ESTE TURNO (gringas y mestizas):",
    ...lineas,
    `Cada gringa o mestiza que nombra el cliente es UNA orden (platillo de ${PIEZAS_POR_ORDEN_GRINGA_MESTIZA} tacos) al precio de la orden. NO pregunte si son piezas u órdenes ni diga que no se venden sueltas: cotícelas así y dígalas como órdenes. Nunca le diga al cliente el número de requested_quantity ni llame «gringas» o «mestizas» a las piezas. Solo si el cliente habla explícitamente de tacos o piezas sueltas, aclare.`,
  ].join("\n");
}

/**
 * Pura (cerebro v2): si el ULTIMO mensaje del cliente cuenta `nombreProducto` (gringa o mestiza) por platillo, el requested_quantity correcto (N ordenes x 2 piezas); `null` si no aplica
 * (otro producto, piezas/tacos explicitos, o el cliente no lo conto en ese mensaje). `carrito`: los nombres de los productos del pedido que se cotiza.
 */
export function piezasEsperadasDeGringaOMestiza(ultimoMensaje: string, nombreProducto: string, carrito: readonly string[] = []): number | null {
  const plano = (s: string): string => sinAcentos(s).toLowerCase();
  const nombre = plano(nombreProducto);
  const familia = /^gringa/.test(nombre) ? "gringa" : /^mestiza/.test(nombre) ? "mestiza" : null;
  if (!familia) return null;
  const relleno = nombre.replace(/^(?:gringa|mestiza)s?\s+(?:de\s+)?/, "").split(/[\s-]+/)[0] ?? "";
  const pedidas = gringasYMestizasPedidas(ultimoMensaje, { elipsis: true }).filter((p) => p.producto.startsWith(familia));
  // Con varias de la misma familia se exige que el relleno coincida («2 gringas de costilla y 1 de pastor»); con una sola, basta la familia…
  const casa = pedidas.filter((p) => relleno !== "" && p.producto.includes(relleno));
  if (casa.length === 1) return casa[0]!.cantidad * PIEZAS_POR_ORDEN_GRINGA_MESTIZA;
  if (pedidas.length !== 1) return null;
  // …salvo que la única contada nombre el relleno de OTRO renglón del pedido («2 mestizas de pastor» no habla de la Mestiza de Chuleta que ya estaba anotada).
  const rellenoDicho = pedidas[0]!.producto.split(" de ")[1] ?? "";
  const esDeOtroRenglon = rellenoDicho !== "" && carrito.some((otro) => plano(otro) !== nombre && plano(otro).startsWith(familia) && plano(otro).includes(rellenoDicho));
  return esDeOtroRenglon ? null : pedidas[0]!.cantidad * PIEZAS_POR_ORDEN_GRINGA_MESTIZA;
}

// ── Cerebro v2: los demas platillos que el menu vende por orden («tres suizos de bistec», «una quesadilla de rajas», «un alambre suizo de costilla») ──────────────
// El cliente los pide por platillo, igual que las gringas y mestizas. El agente preguntaba «¿se refiere a dos órdenes?» o decía «solo se venden en órdenes de 5, no puedo
// anotar dos sueltos», y el cliente bajaba la cantidad o quitaba el platillo. Con cerebro v2: si la cantidad dicha NO puede ser piezas (no es multiplo de la orden), N
// platillos son N ordenes, sin preguntar. Un multiplo exacto («5 suizos») sigue siendo ambiguo (regla R22 de abajo) y con tacos/piezas/«ordenes» explicitos no se supone nada.

interface FamiliaPlatilloPorOrden {
  /** Como lo nombra el cliente (regex sobre texto sin acentos y en minusculas). */
  readonly patron: string;
  readonly piezasPorOrden: number;
  /** Como se llaman las piezas de la orden al decirsela al cliente. */
  readonly pieza: string;
}
// Datos del menu vigente (la descripcion de cada producto: «Orden de 5 tacos», «Orden de 3 quesadillas»); el requested_quantity real lo fija el pack_size del catalogo.
const PLATILLOS_POR_ORDEN: readonly FamiliaPlatilloPorOrden[] = [
  { patron: "alambres?(?:\\s+suizos?)?", piezasPorOrden: 5, pieza: "tacos" },
  { patron: "suizos?", piezasPorOrden: 5, pieza: "tacos" },
  { patron: "quesadillas?", piezasPorOrden: 3, pieza: "quesadillas" },
  { patron: "papadzul(?:es)?", piezasPorOrden: 5, pieza: "piezas" },
  { patron: "codzitos?", piezasPorOrden: 4, pieza: "piezas" },
];
const FAMILIAS_PLATILLO = "alambres?|suizos?|quesadillas?|papadzul(?:es)?|codzitos?";
/** El cliente habla de piezas o tacos de estos platillos, de sueltos, o ya dijo «orden(es)»: no se supone nada. */
const UNIDAD_EXPLICITA_PLATILLO = new RegExp(`\\b(?:piezas?|pzas?|tacos?)\\s+(?:de\\s+)?(?:${FAMILIAS_PLATILLO})\\b|\\b(?:${FAMILIAS_PLATILLO})\\b[^.,;]*\\b(?:piezas?|pzas?|suelt[oa]s?)\\b|\\bordenes?\\s+de\\s+(?:${FAMILIAS_PLATILLO})\\b`);

export interface PlatilloPorOrdenPedido {
  readonly cantidad: number;
  /** «suizos de bistec», «alambre suizo de costilla» (sin acentos). */
  readonly producto: string;
  readonly piezasPorOrden: number;
  readonly pieza: string;
}

/** Pura: platillos por orden que el cliente cuenta por platillo y cuya cantidad no puede ser piezas. Vacio si habla de piezas/tacos/sueltos o dice «ordenes». */
export function platillosPorOrdenPedidos(texto: string): PlatilloPorOrdenPedido[] {
  const t = sinAcentos(texto).toLowerCase();
  if (UNIDAD_EXPLICITA_PLATILLO.test(t)) return [];
  const out: PlatilloPorOrdenPedido[] = [];
  for (const f of PLATILLOS_POR_ORDEN) {
    for (const m of t.matchAll(new RegExp(`\\b(${NUM})\\s+(${f.patron})\\b(?:\\s+(?:de|al)\\s+([a-z]+(?:[ -]chuc|\\s+poblano)?))?`, "g"))) {
      if (CONTEXTO_QUE_NO_PIDE.test(prefijoDeLaClausula(t, m.index ?? 0))) continue;
      const cantidad = /^\d+$/.test(m[1]!) ? parseInt(m[1]!, 10) : NUMEROS[m[1]!];
      if (!cantidad || cantidad % f.piezasPorOrden === 0) continue;
      const producto = `${m[2]!.replace(/\s+/g, " ")}${m[3] ? ` de ${m[3]}` : ""}`;
      if (!out.some((o) => o.producto === producto && o.cantidad === cantidad)) out.push({ cantidad, producto, piezasPorOrden: f.piezasPorOrden, pieza: f.pieza });
    }
  }
  return out;
}

/** Bloque de sistema del turno (solo cerebro v2): cada platillo por orden contado es una orden; dice el requested_quantity. Vacio si el cliente no conto ninguno. */
export function bloquePlatillosComoOrdenes(mensajes: readonly string[]): string {
  const pedidos = mensajes.flatMap((m) => platillosPorOrdenPedidos(m));
  if (pedidos.length === 0) return "";
  const lineas = pedidos.map((p) => {
    const singular = p.producto.replace(/^(alambre|suizo|quesadilla|codzito)s\b/, "$1").replace(/^alambre suizos\b/, "alambre suizo");
    const ordenes = `${p.cantidad} ${p.cantidad === 1 ? "orden" : "órdenes"} de ${singular} (${p.piezasPorOrden} ${p.pieza}${p.cantidad === 1 ? "" : " cada una"})`;
    return `- ${p.cantidad} ${p.producto} = ${ordenes}: requested_quantity ${p.cantidad * p.piezasPorOrden}. Al cliente dígale «${ordenes}».`;
  });
  return [
    "REGLA DEL SERVIDOR PARA ESTE TURNO (platillos que se venden por orden):",
    ...lineas,
    "Cada platillo de estos que nombra el cliente es UNA orden al precio de la orden (si buscar_producto trae otro pack_size, requested_quantity es órdenes × ese pack_size). NO pregunte si son piezas u órdenes ni diga que no se venden sueltos: cotícelos así y dígalos como órdenes con lo que traen. Nunca le diga al cliente el número de requested_quantity. Solo si el cliente habla explícitamente de tacos o piezas sueltas, aclare.",
  ].join("\n");
}

/**
 * Pura (cerebro v2): si el ULTIMO mensaje del cliente cuenta `nombreProducto` (alambre, alambre suizo, suizo, quesadilla, papadzules, codzitos) por platillo y la cantidad no
 * puede ser piezas, el requested_quantity correcto (N ordenes x `piezasPorOrden` del catalogo); `null` si no aplica (otro producto, otro relleno, piezas/tacos explicitos,
 * multiplo exacto o el cliente no lo conto en ese mensaje).
 */
export function piezasEsperadasDePlatilloPorOrden(ultimoMensaje: string, nombreProducto: string, piezasPorOrden: number | null): number | null {
  if (piezasPorOrden === null || !Number.isInteger(piezasPorOrden) || piezasPorOrden <= 1) return null;
  const nombre = sinAcentos(nombreProducto).toLowerCase();
  const cabeza = nombre.match(/^(alambres?\s+suizos?|alambres?|suizos?|quesadillas?|papadzul(?:es)?|codzitos?)\b/)?.[1];
  if (!cabeza) return null;
  const clase = (producto: string): string => (/^alambres?\s+suizo/.test(producto) ? "alambre suizo" : (producto.match(/^[a-z]{4}/)?.[0] ?? ""));
  const relleno = nombre.slice(cabeza.length).replace(/^\s+(?:de\s+)?/, "").split(/[\s-]+/)[0] ?? "";
  const pedidos = platillosPorOrdenPedidos(ultimoMensaje).filter((p) => clase(p.producto) === clase(nombre));
  // Con relleno dicho («suizos de bistec») debe ser el de este producto; sin relleno («dos suizos») basta que sea el unico de su clase.
  const casa = pedidos.filter((p) => relleno !== "" && p.producto.includes(` de ${relleno}`));
  const elegido = casa.length === 1 ? casa[0] : pedidos.length === 1 && !pedidos[0]!.producto.includes(" de ") ? pedidos[0] : undefined;
  if (!elegido || elegido.cantidad % piezasPorOrden === 0) return null;
  return elegido.cantidad * piezasPorOrden;
}

// ── Cerebro v2: «solo 1, no 3» ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// El cliente pidió «una quesadilla» (o «un alambre»), el agente la anotó como «1 orden (3 piezas)» y el cliente contesta «no, solo 1, no 3»: cree que le anotaron o le
// cobran N. El agente respondía «se vende en orden de 3; ¿la dejo o la quito?» sin aclarar que es UNA orden a UN precio, y el cliente la quitaba del pedido.

const PALABRA_DE_NUMERO: Readonly<Record<number, string>> = { 2: "dos", 3: "tres", 4: "cuatro", 5: "cinco", 6: "seis", 7: "siete", 8: "ocho", 9: "nueve", 10: "diez", 12: "doce" };
const NO_N = /\bno\s+(?:(?:quiero|son|es|eran|pedi)\s+)?(?:(?:la|una|las|los)\s+)?(?:orden(?:es)?\s+de\s+)?(\d{1,2}|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce)\b/g;
const PIDE_QUITAR = /\b(?:quit\w+|elimin\w+|cancel\w+|borr\w+|ya\s+no)\b/;

/**
 * Pura. El cliente objeta «una, no N» y el asistente acababa de decir que la orden trae N («orden de 3», «(5 tacos)», «trae 5»): devuelve N. `null` si no hay objeción,
 * si N no es el de la orden que dijo el asistente o si el cliente ya pide quitar el platillo (ahí no se le insiste).
 */
export function objecionUnaNoN(mensajeCliente: string, mensajeAsistente: string | undefined): number | null {
  if (!mensajeAsistente) return null;
  const t = sinAcentos(mensajeCliente).toLowerCase();
  if (!/\b(?:1|un|una|uno)\b/.test(t) || PIDE_QUITAR.test(t)) return null;
  const a = sinAcentos(mensajeAsistente).toLowerCase();
  for (const m of t.matchAll(NO_N)) {
    const n = /^\d+$/.test(m[1]!) ? parseInt(m[1]!, 10) : Number(Object.entries(PALABRA_DE_NUMERO).find(([, w]) => w === m[1])?.[0]);
    if (!Number.isInteger(n) || n < 2) continue;
    const N = `(?:${n}${PALABRA_DE_NUMERO[n] ? `|${PALABRA_DE_NUMERO[n]}` : ""})`;
    if (new RegExp(`\\borden(?:es)?\\s+de\\s+${N}\\b|\\b${N}\\s+(?:tacos|piezas|pzas|quesadillas)\\b|\\b(?:trae|traen|incluye|incluyen|lleva|llevan)\\s+${N}\\b`).test(a)) return n;
  }
  return null;
}

/** Bloque de sistema del turno (solo cerebro v2). Vacío si el cliente no objetó «una, no N» a la orden que acaba de decirle el asistente. */
export function bloqueUnaOrdenNoSonN(mensajeCliente: string, mensajeAsistente: string | undefined): string {
  const n = objecionUnaNoN(mensajeCliente, mensajeAsistente);
  if (n === null) return "";
  return [
    `REGLA DEL SERVIDOR PARA ESTE TURNO (una orden no son ${n}):`,
    `El cliente entendió que le anotaron o le van a cobrar ${n}. Aclárelo en una frase, con calidez: lo anotado es UNA sola orden de ese platillo, se cobra una sola vez al precio de la orden (dígalo: el de la cotización o el de buscar_producto) y esa orden ya trae ${n} piezas. La cantidad y el total no cambian. Consérvela en el pedido y siga con lo que falte (si ya había resumen, repítalo). NO ofrezca quitarla, no pregunte «¿la dejo o la quito?» y no repita que «solo se vende en órdenes de ${n}». Quítela únicamente si después de esta aclaración el cliente pide quitarla.`,
  ].join("\n");
}

const OFRECE_QUITAR = /\b(?:quit(?:o|a|e|amos|emos|ar|arla|arlo|arlas|arlos)|retir(?:o|a|e|amos|emos|ar|arla|arlo)|elimin(?:o|a|e|amos|ar|arla|arlo)|la\s+dejo\s+o)\b/;

/**
 * Pura. Guarda del texto final para el turno de la objeción «una, no N»: las frases en las que el agente ofrece quitar el platillo se cambian por la aclaración (una sola
 * orden, un solo cobro, N piezas). Si ninguna frase lo ofrece, la respuesta queda igual.
 */
export function aclararUnaOrdenNoSonN(respuesta: string, n: number): string {
  const aclaracion = `Es una sola orden y se cobra una sola vez; esa orden trae ${n} piezas. Se la dejo anotada así.`;
  // Frases completas con su puntuación y el espacio que sigue; «orden de 3; ¿desea…?» es UNA frase (el punto y coma no corta).
  const frases = respuesta.match(/[^.!?\n]+[.!?]*\s*|\n+/g) ?? [respuesta];
  let puesta = false;
  const salida = frases.map((f) => {
    if (!OFRECE_QUITAR.test(sinAcentos(f).toLowerCase())) return f;
    const cola = /\s*$/.exec(f)?.[0] ?? "";
    if (puesta) return "";
    puesta = true;
    return `${aclaracion}${cola}`;
  });
  return puesta ? salida.join("").trimEnd() : respuesta;
}

// ── Ronda 95 (llamada V22 con Gemini Live): «cuarenta y cinco ordenes de tacos de bistec» se cotizo como 45 PIEZAS (15 ordenes) ─────────────────────────────────────────
const UNIDADES_HABLADAS: Readonly<Record<string, number>> = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15,
  dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24,
  veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
};
const DECENAS_HABLADAS: Readonly<Record<string, number>> = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };
const NUMERO_HABLADO = `\\d{1,3}|(?:${Object.keys(DECENAS_HABLADAS).join("|")})(?:\\s+y\\s+(?:un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve))?|${Object.keys(UNIDADES_HABLADAS).sort((a, b) => b.length - a.length).join("|")}`;

/** Pura: «45», «cuarenta y cinco», «doce», «veinticinco» → numero (1-999 en cifras, 1-99 en palabras); null si no es un numero. */
export function numeroHablado(texto: string): number | null {
  const t = sinAcentos(texto).toLowerCase().trim().replace(/\s+/g, " ");
  if (/^\d{1,3}$/.test(t)) return parseInt(t, 10);
  if (UNIDADES_HABLADAS[t] !== undefined) return UNIDADES_HABLADAS[t]!;
  const m = t.match(/^([a-z]+)(?: y ([a-z]+))?$/);
  const decena = m ? DECENAS_HABLADAS[m[1]!] : undefined;
  if (decena === undefined) return null;
  if (!m![2]) return decena;
  const unidad = UNIDADES_HABLADAS[m![2]];
  return unidad !== undefined && unidad < 10 ? decena + unidad : null;
}

/**
 * Pura. El cliente dijo la unidad «orden(es)» con un numero N pegado a un producto que se vende por orden de `piezasPorOrden` («cuarenta y cinco ordenes de tacos de bistec»,
 * «3 ordenes de pastor») y la cotizacion trae exactamente N piezas: el modelo leyo las ordenes como piezas. Devuelve las piezas que corresponden (N * piezasPorOrden).
 * Mira los mensajes del cliente del mas reciente al mas viejo y se queda con el PRIMERO que da una cantidad para este producto: si ahi dijo «tacos» o «piezas» (o nada), null.
 * `null` tambien si el producto no se vende por orden o si la cantidad cotizada no es N.
 */
export function piezasDeOrdenesDichas(mensajesDelCliente: readonly string[], nombreProducto: string, piezasPorOrden: number | null, piezasCotizadas: number): number | null {
  if (piezasPorOrden === null || !Number.isInteger(piezasPorOrden) || piezasPorOrden <= 1 || !Number.isInteger(piezasCotizadas) || piezasCotizadas < 1) return null;
  const vacias = new Set(["tacos", "taco", "orden", "ordenes", "res", "maiz", "harina"]);
  const palabras = (sinAcentos(nombreProducto).toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !vacias.has(w));
  if (palabras.length === 0) return null;
  const raices = palabras.map((w) => w.replace(/e?s$/, "")).join("|");
  const cantidad = new RegExp(`\\b(${NUMERO_HABLADO})\\s+(ordenes|orden|piezas?|tacos?)?\\s*(?:de\\s+)?(?:(?:tacos?|piezas?)\\s+(?:de\\s+|al\\s+)?)?(?:${raices})\\w*`);
  // Ronda 95 (V03 de la r5 de voz): el producto puede ir ANTES de la cantidad («mejor de pastor, las mismas tres órdenes»).
  const productoAntes = new RegExp(`(?:${raices})\\w*[^.?!]{0,40}?\\b(${NUMERO_HABLADO})\\s+(ordenes|orden|piezas?|tacos?)\\b(?!\\s+(?:de|al)\\s+[a-z])`);
  for (const mensaje of [...mensajesDelCliente].reverse()) {
    const texto = sinAcentos(mensaje).toLowerCase();
    const m = texto.match(cantidad) ?? texto.match(productoAntes);
    if (!m) continue;
    const n = numeroHablado(m[1]!);
    if (n === null || !m[2] || !m[2].startsWith("orden")) return null;
    return n === piezasCotizadas ? n * piezasPorOrden : null;
  }
  return null;
}

// ── R22 (T7-074): «2 mestizas» (sin decir «ordenes» ni «piezas») no puede cotizarse como 2 ORDENES (4 piezas) ──────────────────────────────────────────────────────
/**
 * Pura. El cliente dijo un numero N pegado al producto («2 mestizas», «dos gringas de pastor») SIN «orden(es)» ni «pieza(s)» delante, y la cotizacion trae `piezasCotizadas` = N * piezasPorOrden
 * (el modelo leyo N como ordenes). Devuelve N en ese caso, para que el servidor obligue a preguntar «¿N ordenes (X piezas) o N piezas?». `null` si no aplica: la cantidad es la dicha tal cual
 * (N = piezas cotizadas), el cliente dijo la unidad, o el producto no aparece con un numero en el mensaje. Solo mira el ULTIMO mensaje del cliente.
 */
export function ordenesInterpretadasSinPreguntar(ultimoMensaje: string, nombreProducto: string, piezasPorOrden: number | null, piezasCotizadas: number): number | null {
  if (piezasPorOrden === null || piezasPorOrden <= 1 || !Number.isInteger(piezasCotizadas) || piezasCotizadas < 1) return null;
  const palabra = sinAcentos(nombreProducto).toLowerCase().match(/[a-z]+/)?.[0];
  if (!palabra || palabra.length < 4) return null;
  const raiz = palabra.replace(/e?s$/, "");
  const t = sinAcentos(ultimoMensaje).toLowerCase();
  // Con la unidad explicita («2 ordenes de mestizas», «4 piezas de mestiza») no hay nada que preguntar.
  const conUnidad = new RegExp(`\\b(?:${NUM})\\s+(?:ordenes|orden|piezas?)\\s+(?:de\\s+)?(?:${raiz})`);
  const sinUnidad = new RegExp(`\\b(${NUM})\\s+(?:de\\s+)?${raiz}\\w*`, "g");
  if (conUnidad.test(t)) return null;
  for (const m of t.matchAll(sinUnidad)) {
    const n = /^\d+$/.test(m[1]!) ? parseInt(m[1]!, 10) : NUMEROS[m[1]!];
    if (n && n !== piezasCotizadas && n * piezasPorOrden === piezasCotizadas) return n;
  }
  return null;
}

// ── R21 (T7-008): productos que el menu NO tiene ──────────────────────────────────────────────────────────────────────────────────────────────
// El modelo rechazaba bien chistorra o salchichas pero ofrecia «tacos de chorizo» (un platillo que el cliente no pidio y que el menu no tiene) en vez de lo parecido que SI hay
// (los crujientes de pollo). El servidor detecta la palabra en el mensaje del cliente y le fija al modelo, SOLO para ese turno, que decir. No lista precios: los da buscar_producto.

/**
 * Productos que el menu de Los Taquitos de PM NO tiene: constante del PERFIL PM, no una regla del dominio.
 * DEUDA: esta lista es una foto del menu de oct-2026 escrita a mano. Lo correcto es que salga del catalogo/configuracion del tenant (un producto "no manejado" = no existe en el catalogo
 * activo) y no de una lista en codigo. Por eso el bloque de abajo NUNCA da por hecho que falte: siempre manda verificar con `buscar_producto` antes de decirle al cliente que no lo manejamos.
 * Si el menu cambia (p. ej. PM agrega chistorra), basta con que `buscar_producto` lo devuelva: el modelo lo cotiza y esta lista deja de importar.
 */
export const PM_PRODUCTOS_NO_MANEJADOS: readonly { readonly nombre: string; readonly patron: RegExp }[] = [
  { nombre: "chistorra", patron: /\bchistorra\b/ },
  { nombre: "longaniza", patron: /\blonganiza\b/ },
  { nombre: "salchichas", patron: /\bsalchichas?\b/ },
  { nombre: "dedos de queso", patron: /\bdedos?\s+de\s+queso\b/ },
  { nombre: "papas a la francesa", patron: /\bpapas?\s+(?:a\s+la\s+francesa|fritas)\b/ },
];

/** Pura: nombres (canonicos) de los productos que el menu no maneja y que el cliente menciono en el texto. */
export function productosNoManejados(texto: string): string[] {
  const t = sinAcentos(texto).toLowerCase();
  return PM_PRODUCTOS_NO_MANEJADOS.filter((p) => p.patron.test(t)).map((p) => p.nombre);
}

/** Bloque de sistema para el turno. Vacio si el cliente no menciono ningun producto no manejado. */
export function bloqueProductoNoManejado(mensajes: readonly string[]): string {
  const nombres = [...new Set(mensajes.flatMap((m) => productosNoManejados(m)))];
  if (nombres.length === 0) return "";
  return [
    "REGLA DEL SERVIDOR PARA ESTE TURNO (producto que el menú no tiene):",
    `El cliente mencionó ${nombres.join(", ")}. SIEMPRE verifique con buscar_producto antes de contestar (esta lista puede estar desactualizada: si buscar_producto SÍ lo devuelve, cotícelo normalmente). Si no aparece, diga que NO lo manejamos (sin inventarlo ni cotizarlo) y ofrezca como alternativa los CRUJIENTES DE POLLO (busque «crujientes» para dar el nombre y el precio reales). No ofrezca como sustituto tacos de chorizo ni ningún otro platillo que buscar_producto no devuelva. Los productos válidos del pedido se conservan y se cotizan normalmente.`,
  ].join("\n");
}

// ── «Platillo de X» es un producto del menú (torneo 20-dic, L39 y C05) ─────────────────────────────────────────────────────────────────────────────────────────
// «Un platillo de pastor» / «un platillo de bistec»: el menú trae «Platillo de Pastor» ($335), un plato servido. Todos los modelos lo cambiaban por tacos sueltos u
// órdenes de tacos sin buscarlo (reusaban una búsqueda anterior de «tacos») y el cliente terminaba con otro pedido. El servidor le fija que lo busque tal cual.
const PLATILLO_NOMBRADO = /\bplatillos?\s+de\s+(?:la\s+|el\s+)?([a-z]+(?:[ -]chuc)?)\b/g;

/** Pura: los «platillo de X» que nombra el cliente (sin acentos, en minúsculas), sin repetir. */
export function platillosNombrados(texto: string): string[] {
  const t = sinAcentos(texto).toLowerCase();
  return [...new Set([...t.matchAll(PLATILLO_NOMBRADO)].map((m) => `platillo de ${m[1]!}`))];
}

/** Bloque de sistema del turno (perfil PM): cada «platillo de X» que nombró el cliente se busca con esas palabras. Vacío si no nombró ninguno. */
export function bloquePlatilloNombrado(mensajes: readonly string[]): string {
  const nombres = [...new Set(mensajes.flatMap((m) => platillosNombrados(m)))];
  if (nombres.length === 0) return "";
  return [
    "REGLA DEL SERVIDOR PARA ESTE TURNO (platillo del menú):",
    `El cliente pidió ${nombres.map((n) => `«${n}»`).join(", ")}. «Platillo de …» es un producto del menú (un plato servido), no tacos sueltos ni una orden de tacos: búsquelo con buscar_producto con esas mismas palabras y, si existe, cotícelo como UN platillo por cada uno que pidió. No lo cambie por tacos, gringas ni suizos ni le ofrezca esas opciones en su lugar. Solo si buscar_producto no lo devuelve en esta sucursal, dígalo y ofrezca 2 o 3 opciones.`,
  ].join("\n");
}
