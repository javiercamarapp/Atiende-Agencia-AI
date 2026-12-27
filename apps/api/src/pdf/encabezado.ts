// Lo comun a los tres PDF de Atiende (Estadisticas, listas y reporte de Preguntale): colores de marca, encabezado de cada hoja (el negocio
// y el documento), firma de Atiende al pie, fechas legibles y barras horizontales. Lo unico que no es trazo es el logo del negocio (ver logo.ts).
import { LineCapStyle, rgb } from "pdf-lib";
import type { PDFFont, PDFImage, PDFPage } from "pdf-lib";

/** Azul de marca (#1D4ED8), el mismo del panel y de los correos. */
export const AZUL_MARCA = rgb(0.114, 0.306, 0.847);
/** Serie secundaria (#8FB1F6): acompana al azul; en una grafica solo un elemento lleva el azul de marca. */
export const AZUL_SUAVE = rgb(0.561, 0.694, 0.965);
export const TINTA = rgb(0.059, 0.122, 0.294);
export const GRIS_TEXTO = rgb(0.278, 0.333, 0.471);
export const LINEA = rgb(0.86, 0.89, 0.95);
export const FONDO_TABLA = rgb(0.925, 0.945, 0.996);

/** Letra minima dentro de las graficas. */
export const LETRA_GRAFICA = 8;
/** Alto que ocupa el encabezado, contado desde el margen superior. */
export const ALTO_ENCABEZADO = 30;

type Limpiar = (texto: string) => string;

/** Simbolo de Atiende (viewBox 40x32) en trazo. `y` es el borde superior. */
export function dibujarSimbolo(page: PDFPage, x: number, y: number, alto: number): void {
  const k = alto / 32;
  for (const [x0, y0] of [[2, 6], [6, 14], [2, 22]] as const) {
    page.drawLine({ start: { x: x + x0 * k, y: y - y0 * k }, end: { x: x + (x0 + 9) * k, y: y - y0 * k }, thickness: 4 * k, color: AZUL_SUAVE, lineCap: LineCapStyle.Round });
  }
  page.drawCircle({ x: x + 26 * k, y: y - 6 * k, size: 5 * k, color: AZUL_SUAVE });
  page.drawSvgPath("M14 32 L20 20 Q22 16 27 16 L31 16 Q34 16 36 13 L38 10", { x, y, scale: k, borderColor: AZUL_MARCA, borderWidth: 7, borderLineCap: LineCapStyle.Round });
}

/** Recorta a una linea con «...» si no cabe. `texto` ya limpio. */
export function recortarA(texto: string, max: number, fuente: PDFFont, size: number): string {
  if (fuente.widthOfTextAtSize(texto, size) <= max) return texto;
  let l = texto;
  while (l.length > 1 && fuente.widthOfTextAtSize(`${l}...`, size) > max) l = l.slice(0, -1);
  return `${l.trimEnd()}...`;
}

export interface DatosEncabezado {
  readonly margen: number;
  /** De quien es la hoja: va en TODAS, porque una hoja suelta tiene que decirlo. */
  readonly organizacion?: string;
  /** Logo del negocio, si es PNG o JPG; sin él, va su nombre. */
  readonly logo?: PDFImage | null;
  readonly documento: string;
  readonly regular: PDFFont;
  readonly negrita: PDFFont;
  readonly limpiar: Limpiar;
}

/** Encabezado de una hoja: el negocio a la izquierda (su logo y su nombre), el documento a la derecha y una línea. Atiende firma al pie. */
export function dibujarEncabezado(page: PDFPage, d: DatosEncabezado): void {
  const { width, height } = page.getSize();
  const arriba = height - d.margen;
  const util = width - d.margen * 2;
  let x = d.margen;
  if (d.logo) {
    const k = Math.min(18 / d.logo.height, 60 / d.logo.width);
    page.drawImage(d.logo, { x, y: arriba - 9 - (d.logo.height * k) / 2, width: d.logo.width * k, height: d.logo.height * k });
    x += d.logo.width * k + 8;
  }
  const org = d.organizacion ? d.limpiar(d.organizacion) : "atiende";
  page.drawText(recortarA(org, util * 0.55, d.negrita, 11), { x, y: arriba - 13, size: 11, font: d.negrita, color: d.organizacion ? TINTA : AZUL_MARCA });
  const doc = recortarA(d.limpiar(d.documento), util * 0.34, d.regular, 8.5);
  page.drawText(doc, { x: width - d.margen - d.regular.widthOfTextAtSize(doc, 8.5), y: arriba - 12.5, size: 8.5, font: d.regular, color: GRIS_TEXTO });
  page.drawLine({ start: { x: d.margen, y: arriba - 21 }, end: { x: width - d.margen, y: arriba - 21 }, thickness: 0.6, color: LINEA });
}

/** La firma de Atiende, chica y al pie. `derecha` es donde termina; `y`, la línea base del texto. */
export function dibujarFirma(page: PDFPage, negrita: PDFFont, derecha: number, y: number): void {
  const ancho = negrita.widthOfTextAtSize("atiende", 7.5);
  page.drawText("atiende", { x: derecha - ancho, y, size: 7.5, font: negrita, color: AZUL_MARCA });
  dibujarSimbolo(page, derecha - ancho - 14, y + 7.5, 8);
}

// ---- Fechas ---------------------------------------------------------------------------------------------------------------------

const diaUtc = (iso: string): Date | null => {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00Z`) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
const conFormato = (d: Date, o: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat("es-MX", { timeZone: "UTC", ...o }).format(d);

/** «2026-08-31» y «2026-09-27» -> «31 de agosto al 27 de septiembre de 2026». Un formato inesperado sale tal cual. */
export function rangoLegible(desde: string, hasta: string): string {
  const a = diaUtc(desde);
  const b = diaUtc(hasta);
  if (!a || !b) return `${desde} a ${hasta}`;
  const fin = conFormato(b, { day: "numeric", month: "long", year: "numeric" });
  if (desde === hasta) return fin;
  const mismoAnio = a.getUTCFullYear() === b.getUTCFullYear();
  if (mismoAnio && a.getUTCMonth() === b.getUTCMonth()) return `${a.getUTCDate()} al ${fin}`;
  return `${conFormato(a, { day: "numeric", month: "long", ...(mismoAnio ? {} : { year: "numeric" }) })} al ${fin}`;
}

/** «2026-09-07» -> «7 sep», para el eje de una grafica. */
export function diaCorto(iso: string): string {
  const d = diaUtc(iso);
  return d ? `${d.getUTCDate()} ${conFormato(d, { month: "short" }).replace(".", "")}` : iso;
}

/** Sin zona de la organizacion se usa la del centro de Mexico, y se dice: una hora sin zona no significa nada. */
export const ZONA_POR_OMISION = "America/Mexico_City";

/** El nombre de la zona viene sin acentos; estas ciudades los llevan. */
const CIUDADES: Readonly<Record<string, string>> = { "America/Merida": "Mérida", "America/Cancun": "Cancún", "America/Mazatlan": "Mazatlán" };

/** «28 de septiembre de 2026, 9:00 a.m. (hora del centro de México)». Una zona desconocida cae a la del centro. */
export function fechaHoraLegible(d: Date, zona: string = ZONA_POR_OMISION): string {
  const o = { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true } as const;
  const con = (z: string) => new Intl.DateTimeFormat("es-MX", { ...o, timeZone: z }).format(d).replace(/\s+/g, " ");
  try {
    return `${con(zona)} (${zona === ZONA_POR_OMISION ? "hora del centro de México" : `hora de ${CIUDADES[zona] ?? zona.split("/").pop()!.replace(/_/g, " ")}`})`;
  } catch {
    return `${con(ZONA_POR_OMISION)} (hora del centro de México)`;
  }
}

// ---- Barras horizontales ----------------------------------------------------------------------------------------------------------

export interface BarraHorizontal {
  readonly etiqueta: string;
  readonly valor: number;
  /** Cifra ya escrita; va siempre fuera de la barra. */
  readonly texto: string;
}

export const ALTO_BARRA_H = 19;

/** Un renglon por elemento, de mayor a menor: etiqueta, barra y cifra. El azul de marca va solo en la mayor. `y` es el borde superior. */
export function dibujarBarrasH(page: PDFPage, o: { readonly x: number; readonly y: number; readonly ancho: number; readonly barras: readonly BarraHorizontal[]; readonly regular: PDFFont; readonly negrita: PDFFont; readonly limpiar: Limpiar; /** Alto de cada renglón. */ readonly alto?: number }): number {
  const alto = o.alto ?? ALTO_BARRA_H;
  const filas = [...o.barras].sort((a, b) => b.valor - a.valor);
  const max = Math.max(...filas.map((f) => Math.max(0, f.valor)), 0);
  const anchoEtiqueta = o.ancho * 0.32;
  const anchoTexto = Math.max(...filas.map((f) => o.negrita.widthOfTextAtSize(o.limpiar(f.texto), LETRA_GRAFICA)), 0) + 6;
  const anchoBarra = o.ancho - anchoEtiqueta - anchoTexto - 8;
  filas.forEach((f, i) => {
    const y = o.y - i * alto;
    const texto = o.limpiar(f.texto);
    page.drawText(recortarA(o.limpiar(f.etiqueta), anchoEtiqueta - 6, o.regular, LETRA_GRAFICA + 0.5), { x: o.x, y: y - 10, size: LETRA_GRAFICA + 0.5, font: o.regular, color: TINTA });
    page.drawRectangle({ x: o.x + anchoEtiqueta, y: y - 12, width: anchoBarra, height: 9, color: FONDO_TABLA });
    const w = max > 0 ? (Math.max(0, f.valor) / max) * anchoBarra : 0;
    if (w > 0) page.drawRectangle({ x: o.x + anchoEtiqueta, y: y - 12, width: Math.max(w, 1), height: 9, color: i === 0 ? AZUL_MARCA : AZUL_SUAVE });
    page.drawText(texto, { x: o.x + o.ancho - o.negrita.widthOfTextAtSize(texto, LETRA_GRAFICA), y: y - 10, size: LETRA_GRAFICA, font: o.negrita, color: TINTA });
  });
  return filas.length * alto;
}
