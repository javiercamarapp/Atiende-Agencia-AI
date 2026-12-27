// Render PDF del reporte del Copiloto con pdf-lib (ya dependencia de apps/api): sin servicios externos, sin
// navegador, sin imagenes. Hoja A4 vertical, Helvetica estandar (WinAnsi: acentos y n del espanol si; cualquier otro
// caracter se sustituye por "?" en vez de lanzar). Las graficas son VECTORIALES y deterministas (barras, lineas y dona
// dibujadas con rectangulos, lineas y rutas SVG): salen de las tablas, nunca del modelo. Cada pagina lleva en su
// encabezado el nombre de la organizacion y un pie con fecha, periodo, alcance y "cifras reales".
//
// Determinista: fecha de creacion/modificacion = `generadoEn` (inyectada), no el reloj del proceso.
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { PDFFont, PDFPage } from "pdf-lib";
import { formatCell } from "@atiende/agent-core/data-chat";
import { ALTO_BARRA_H, ALTO_ENCABEZADO, AZUL_MARCA, dibujarBarrasH, dibujarEncabezado, dibujarFirma, diaCorto, fechaHoraLegible, FONDO_TABLA, GRIS_TEXTO, LETRA_GRAFICA, LINEA, TINTA } from "../pdf/encabezado.ts";
import type { MotivoSinNarrativa, ReporteContenido, ReporteGrafica, ReporteTabla } from "@atiende/agent-core/data-chat";

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 40;
const CONTENT_W = PAGE_W - MARGIN * 2;
const FOOTER_H = 32;
/** Tope duro: un reporte nunca produce PDFs gigantes (4 tablas x 50 filas caben de sobra). */
export const REPORTE_PDF_MAX_PAGINAS = 40;

const TEXT = TINTA;
const MUTED = GRIS_TEXTO;
const RULE = LINEA;
const HEADER_BG = FONDO_TABLA;
const BLUE = AZUL_MARCA;
const NOTE_BG = rgb(0.96, 0.97, 0.99);

const MOTIVOS: Record<MotivoSinNarrativa, string> = {
  sin_ia: "la asistencia con IA no está activada para tu cuenta",
  interruptor: "la asistencia con IA está pausada por el momento",
  tope: "se alcanzó el tope de uso de la asistencia con IA de tu cuenta",
  proveedor: "el proveedor de IA no respondió a tiempo",
  tiempo: "no alcanzó el tiempo para redactarla",
  guardia: "la verificación de cifras no pudo respaldar el texto redactado",
};

const TIPO_ETIQUETA: Record<string, string> = { kpi: "Cifra", tendencia: "Tendencia", anomalia: "Anomalía", riesgo: "Riesgo", recomendacion: "Recomendación" };

export interface ReportePdfInput {
  readonly contenido: ReporteContenido;
  /** Nombre de la organizacion: va en el encabezado de todas las hojas. */
  readonly organizacion: string;
  readonly vertical: string;
  readonly generadoEn: Date;
  readonly zonaHoraria: string;
}

function unicos(valores: readonly (string | undefined)[]): string[] {
  return [...new Set(valores.filter((v): v is string => Boolean(v && v.trim())))];
}

export function periodoDelReporte(tablas: readonly ReporteTabla[]): string {
  const p = unicos(tablas.map((t) => t.periodLabel));
  return p.length > 0 ? p.join("; ") : "No aplica";
}

export function alcanceDelReporte(tablas: readonly ReporteTabla[]): string {
  const a = unicos(tablas.map((t) => t.scopeLabel));
  return a.length > 0 ? a.join("; ") : "Tu alcance actual";
}

function compacto(kind: string, v: number): string {
  const abs = Math.abs(v);
  const n = abs >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}M` : abs >= 10_000 ? `${(v / 1_000).toFixed(0)}k` : abs >= 1_000 ? `${(v / 1_000).toFixed(1)}k` : Number.isInteger(v) ? String(v) : abs >= 100 ? v.toFixed(0) : v.toFixed(1);
  return kind === "mxn" ? (n.startsWith("-") ? `-$${n.slice(1)}` : `$${n}`) : kind === "percent" ? `${n}%` : n;
}

class Pdf {
  page!: PDFPage;
  y = 0;
  readonly paginas: PDFPage[] = [];
  private readonly permitidos: Set<number>;
  constructor(
    readonly doc: PDFDocument,
    readonly regular: PDFFont,
    readonly negrita: PDFFont,
    private readonly organizacion: string,
    private readonly documento: string,
  ) {
    this.permitidos = new Set(regular.getCharacterSet());
    this.nuevaPagina();
  }

  nuevaPagina(): void {
    if (this.paginas.length >= REPORTE_PDF_MAX_PAGINAS) throw new Error("reporte_pdf_demasiadas_paginas");
    this.page = this.doc.addPage([PAGE_W, PAGE_H]);
    this.paginas.push(this.page);
    dibujarEncabezado(this.page, { margen: MARGIN, organizacion: this.organizacion, documento: this.documento, regular: this.regular, negrita: this.negrita, limpiar: (t) => this.limpiar(t) });
    this.y = PAGE_H - MARGIN - ALTO_ENCABEZADO;
  }

  limpiar(texto: string): string {
    let out = "";
    for (const ch of texto.replace(/[\r\n\t]+/g, " ")) out += this.permitidos.has(ch.codePointAt(0)!) ? ch : "?";
    return out;
  }

  ancho(t: string, font: PDFFont, size: number): number {
    return font.widthOfTextAtSize(t, size);
  }

  ajustar(texto: string, anchoMax: number, font: PDFFont, size: number): string[] {
    const lineas: string[] = [];
    let actual = "";
    for (const palabra of this.limpiar(texto).split(" ")) {
      if (!palabra) continue;
      let w = palabra;
      while (this.ancho(w, font, size) > anchoMax && w.length > 1) {
        let corte = w.length - 1;
        while (corte > 1 && this.ancho(w.slice(0, corte), font, size) > anchoMax) corte -= 1;
        if (actual) {
          lineas.push(actual);
          actual = "";
        }
        lineas.push(w.slice(0, corte));
        w = w.slice(corte);
      }
      const candidata = actual ? `${actual} ${w}` : w;
      if (this.ancho(candidata, font, size) <= anchoMax) actual = candidata;
      else {
        if (actual) lineas.push(actual);
        actual = w;
      }
    }
    if (actual) lineas.push(actual);
    return lineas.length > 0 ? lineas : [""];
  }

  /** Salta de pagina si no caben `alto` puntos (sin romper el pie). */
  espacio(alto: number): void {
    if (this.y - alto < MARGIN + FOOTER_H) this.nuevaPagina();
  }

  texto(t: string, o: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; x?: number; ancho?: number; gap?: number } = {}): void {
    const size = o.size ?? 9;
    const font = o.font ?? this.regular;
    for (const l of this.ajustar(t, o.ancho ?? CONTENT_W, font, size)) {
      this.espacio(size + 4);
      this.page.drawText(l, { x: o.x ?? MARGIN, y: this.y - size, size, font, color: o.color ?? TEXT });
      this.y -= size + 3;
    }
    this.y -= o.gap ?? 0;
  }

  titulo(t: string): void {
    this.espacio(40);
    this.y -= 6;
    this.texto(t, { size: 12, font: this.negrita, color: BLUE, gap: 3 });
    this.page.drawLine({ start: { x: MARGIN, y: this.y + 2 }, end: { x: PAGE_W - MARGIN, y: this.y + 2 }, thickness: 0.6, color: RULE });
    this.y -= 6;
  }

  /** Recuadro de aviso con borde izquierdo azul. */
  nota(t: string): void {
    const lineas = this.ajustar(t, CONTENT_W - 20, this.regular, 9);
    const alto = lineas.length * 12 + 12;
    this.espacio(alto + 6);
    this.page.drawRectangle({ x: MARGIN, y: this.y - alto, width: CONTENT_W, height: alto, color: NOTE_BG });
    this.page.drawRectangle({ x: MARGIN, y: this.y - alto, width: 3, height: alto, color: BLUE });
    lineas.forEach((l, i) => this.page.drawText(l, { x: MARGIN + 12, y: this.y - 14 - i * 12, size: 9, font: this.regular, color: TEXT }));
    this.y -= alto + 8;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Graficas vectoriales.
// ---------------------------------------------------------------------------------------------------------------

const CHART_W = CONTENT_W;
const CHART_H = 170;
const MAX_PUNTOS = 15;

function columna(t: ReporteTabla, key: string): { kind: string; label: string } {
  const c = t.columns.find((x) => x.key === key);
  return { kind: c?.kind ?? "decimal", label: c?.label ?? key };
}

function datosGrafica(t: ReporteTabla, g: ReporteGrafica): { etiquetas: string[]; valores: number[]; ky: string } {
  const ky = columna(t, g.y).kind;
  const etiquetas: string[] = [];
  const valores: number[] = [];
  for (const row of t.rows.slice(0, MAX_PUNTOS)) {
    const v = row[g.y];
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    const x = row[g.x];
    etiquetas.push(typeof x === "number" ? formatCell(columna(t, g.x).kind as never, x) : (x ?? ""));
    valores.push(v);
  }
  return { etiquetas, valores, ky };
}

function dibujarEjes(p: Pdf, x0: number, yBase: number, w: number, h: number, min: number, max: number, ky: string): (v: number) => number {
  const span = max - min || 1;
  const yOf = (v: number): number => yBase + ((v - min) / span) * h;
  for (let i = 0; i <= 4; i += 1) {
    const v = min + (span * i) / 4;
    const yy = yOf(v);
    p.page.drawLine({ start: { x: x0, y: yy }, end: { x: x0 + w, y: yy }, thickness: 0.4, color: RULE });
    const label = p.limpiar(compacto(ky, v));
    p.page.drawText(label, { x: x0 - 4 - p.ancho(label, p.regular, LETRA_GRAFICA), y: yy - 2.5, size: LETRA_GRAFICA, font: p.regular, color: MUTED });
  }
  return yOf;
}

function etiquetasX(p: Pdf, etiquetas: string[], xs: number[], yBase: number, paso: number): void {
  etiquetas.forEach((e, i) => {
    if (i % paso !== 0) return;
    let l = p.limpiar(diaCorto(e));
    while (l.length > 1 && p.ancho(l, p.regular, LETRA_GRAFICA) > 58) l = l.slice(0, -1);
    p.page.drawText(l, { x: xs[i]! - p.ancho(l, p.regular, LETRA_GRAFICA) / 2, y: yBase - 12, size: LETRA_GRAFICA, font: p.regular, color: MUTED });
  });
}

function graficaBarrasLineas(p: Pdf, t: ReporteTabla, g: ReporteGrafica): void {
  const { etiquetas, valores, ky } = datosGrafica(t, g);
  if (valores.length === 0) return;
  const left = 44;
  const x0 = MARGIN + left;
  const w = CHART_W - left - 8;
  const yBase = p.y - CHART_H + 8;
  const h = CHART_H - 28;
  const min = Math.min(0, ...valores);
  const max = Math.max(0, ...valores) || 1;
  const yOf = dibujarEjes(p, x0, yBase, w, h, min, max, ky);
  const n = valores.length;
  const slot = w / n;
  const xs = valores.map((_, i) => x0 + slot * (i + 0.5));
  const paso = Math.max(1, Math.ceil(n / 8));
  if (g.kind === "bar") {
    const bw = Math.min(40, slot * 0.62);
    valores.forEach((v, i) => {
      const alto = Math.max(Math.abs(yOf(v) - yOf(0)), 0.5);
      p.page.drawRectangle({ x: xs[i]! - bw / 2, y: Math.min(yOf(v), yOf(0)), width: bw, height: alto, color: BLUE });
      if (n <= 8) {
        const lab = p.limpiar(compacto(ky, v));
        p.page.drawText(lab, { x: xs[i]! - p.ancho(lab, p.regular, LETRA_GRAFICA) / 2, y: (v >= 0 ? yOf(v) : yOf(0)) + 2, size: LETRA_GRAFICA, font: p.regular, color: TEXT });
      }
    });
  } else {
    for (let i = 1; i < n; i += 1) p.page.drawLine({ start: { x: xs[i - 1]!, y: yOf(valores[i - 1]!) }, end: { x: xs[i]!, y: yOf(valores[i]!) }, thickness: 1.6, color: BLUE });
    valores.forEach((v, i) => p.page.drawCircle({ x: xs[i]!, y: yOf(v), size: 2.2, color: BLUE }));
  }
  etiquetasX(p, etiquetas, xs, yBase, paso);
}

const positivosDe = (t: ReporteTabla, g: ReporteGrafica) => {
  const { etiquetas, valores, ky } = datosGrafica(t, g);
  return valores.flatMap((v, i) => (v > 0 ? [{ etiqueta: etiquetas[i] ?? "", valor: v, ky }] : []));
};
const altoBarras = (t: ReporteTabla, g: ReporteGrafica): number => Math.max(1, positivosDe(t, g).length) * ALTO_BARRA_H;

/** «donut» en los datos: partes de un total. Se dibuja en barras, con la participacion escrita (calculada por codigo). */
function graficaPartes(p: Pdf, t: ReporteTabla, g: ReporteGrafica): void {
  const partes = positivosDe(t, g);
  const total = partes.reduce((a, b) => a + b.valor, 0);
  if (total <= 0) return;
  dibujarBarrasH(p.page, {
    x: MARGIN,
    y: p.y,
    ancho: CONTENT_W,
    barras: partes.map((x) => ({ etiqueta: diaCorto(x.etiqueta), valor: x.valor, texto: `${compacto(x.ky, x.valor)} (${((x.valor / total) * 100).toFixed(1)}%)` })),
    regular: p.regular,
    negrita: p.negrita,
    limpiar: (x) => p.limpiar(x),
  });
}

function dibujarGrafica(p: Pdf, contenido: ReporteContenido, g: ReporteGrafica): void {
  const t = contenido.tablas.find((x) => x.tool === g.tool);
  if (!t) return;
  const alto = g.kind === "donut" ? altoBarras(t, g) : CHART_H;
  p.espacio(alto + 34);
  p.texto(g.titulo, { size: 9.5, font: p.negrita, gap: 2 });
  p.texto(`${columna(t, g.y).label} por ${columna(t, g.x).label.toLowerCase()} · ${t.periodLabel ?? t.source}`, { size: 8, color: MUTED, gap: 4 });
  if (g.kind === "donut") graficaPartes(p, t, g);
  else graficaBarrasLineas(p, t, g);
  p.y -= alto + 20;
}

// ---------------------------------------------------------------------------------------------------------------
// Tablas.
// ---------------------------------------------------------------------------------------------------------------

function dibujarTabla(p: Pdf, t: ReporteTabla): void {
  const cols = t.columns;
  const size = cols.length > 6 ? 7 : 8;
  const lineH = size + 3;
  const pad = 3;
  const pesos = cols.map((c) => (c.kind === "text" ? 1.8 : 1));
  const suma = pesos.reduce((a, b) => a + b, 0);
  const anchos = pesos.map((w) => (w / suma) * CONTENT_W);

  p.espacio(70);
  p.texto(t.title, { size: 10.5, font: p.negrita, gap: 1 });
  p.texto([t.source, t.periodLabel, t.scopeLabel].filter(Boolean).join(" · "), { size: 7.5, color: MUTED, gap: 4 });

  const encabezado = (): void => {
    const lineas = cols.map((c, i) => p.ajustar(c.label, anchos[i]! - pad * 2, p.negrita, size).slice(0, 3));
    const alto = Math.max(...lineas.map((l) => l.length)) * lineH + pad * 2;
    p.espacio(alto + lineH * 2);
    p.page.drawRectangle({ x: MARGIN, y: p.y - alto, width: CONTENT_W, height: alto, color: HEADER_BG });
    let x = MARGIN;
    cols.forEach((c, i) => {
      lineas[i]!.forEach((l, n) => {
        const w = p.ancho(l, p.negrita, size);
        p.page.drawText(l, { x: c.kind === "text" ? x + pad : x + anchos[i]! - pad - w, y: p.y - pad - size - n * lineH, size, font: p.negrita, color: TEXT });
      });
      x += anchos[i]!;
    });
    p.y -= alto;
  };
  encabezado();

  for (const row of t.rows) {
    const celdas = cols.map((c, i) => p.ajustar(formatCell(c.kind, row[c.key] ?? null), anchos[i]! - pad * 2, p.regular, size).slice(0, 3));
    const alto = Math.max(...celdas.map((l) => l.length)) * lineH + pad * 2;
    if (p.y - alto < MARGIN + FOOTER_H) {
      p.nuevaPagina();
      encabezado();
    }
    let x = MARGIN;
    cols.forEach((c, i) => {
      celdas[i]!.forEach((l, n) => {
        const w = p.ancho(l, p.regular, size);
        p.page.drawText(l, { x: c.kind === "text" ? x + pad : x + anchos[i]! - pad - w, y: p.y - pad - size - n * lineH, size, font: p.regular, color: TEXT });
      });
      x += anchos[i]!;
    });
    p.page.drawLine({ start: { x: MARGIN, y: p.y - alto }, end: { x: MARGIN + CONTENT_W, y: p.y - alto }, thickness: 0.3, color: RULE });
    p.y -= alto;
  }
  if (t.truncated) p.texto(`Se muestran las primeras ${t.rows.length} filas; hay más en el sistema.`, { size: 7.5, color: MUTED });
  p.y -= 10;
}

// ---------------------------------------------------------------------------------------------------------------
// Documento.
// ---------------------------------------------------------------------------------------------------------------

export async function renderReportePdf(input: ReportePdfInput): Promise<Uint8Array> {
  const { contenido, organizacion, generadoEn, zonaHoraria } = input;
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const negrita = await doc.embedFont(StandardFonts.HelveticaBold);
  const p = new Pdf(doc, regular, negrita, organizacion, "Reporte de Pregúntale");

  const periodo = periodoDelReporte(contenido.tablas);
  const alcance = alcanceDelReporte(contenido.tablas);
  const cuando = fechaHoraLegible(generadoEn, zonaHoraria);
  const pie1 = `Generado el ${cuando} · Cifras reales de tu sistema`;
  const pie2 = `Periodo: ${periodo} · Alcance: ${alcance}`;

  doc.setTitle(p.limpiar(contenido.titulo));
  doc.setSubject(p.limpiar(`Periodo: ${periodo} | Alcance: ${alcance} | Cifras reales`));
  doc.setAuthor("Atiende");
  doc.setProducer("Atiende");
  doc.setCreator("Atiende");
  doc.setCreationDate(generadoEn);
  doc.setModificationDate(generadoEn);

  // ---- portada compacta ----
  p.texto(contenido.titulo, { size: 18, font: negrita, gap: 4 });
  p.texto(`Generado el ${cuando}`, { size: 8.5, color: MUTED });
  p.texto(`Periodo: ${periodo}`, { size: 8.5, color: MUTED });
  p.texto(`Alcance: ${alcance}`, { size: 8.5, color: MUTED, gap: 6 });

  // ---- narrativa verificada, o la leyenda honesta ----
  if (contenido.narrativa) {
    p.titulo("Resumen");
    p.texto(contenido.narrativa.resumen, { size: 10, gap: 4 });
    for (const s of contenido.narrativa.secciones) {
      p.texto(s.titulo, { size: 10, font: negrita, gap: 1 });
      p.texto(s.texto, { size: 9.5, gap: 5 });
    }
    if (contenido.hallazgos.length > 0) {
      p.titulo("Hallazgos");
      for (const h of contenido.hallazgos) {
        p.texto(`${TIPO_ETIQUETA[h.tipo] ?? h.tipo}: ${h.texto}`, { size: 9.5, gap: 1 });
        const fuentes = h.fuentes.map((f) => `${contenido.tablas.find((t) => t.tool === f.tool)?.title ?? f.tool}, fila ${f.fila}`).join("; ");
        p.texto(`Fuente: ${fuentes}`, { size: 7.5, color: MUTED, gap: 4 });
      }
    }
  } else {
    const motivo = contenido.motivoSinNarrativa ? MOTIVOS[contenido.motivoSinNarrativa] : MOTIVOS.sin_ia;
    p.nota(`Narrativa no disponible: ${motivo}. Este reporte contiene solo las tablas y gráficas con cifras reales de tu sistema.`);
  }

  // ---- graficas ----
  if (contenido.graficas.length > 0) {
    p.titulo("Gráficas");
    for (const g of contenido.graficas) dibujarGrafica(p, contenido, g);
  }

  // ---- tablas ----
  p.titulo("Datos");
  for (const t of contenido.tablas) dibujarTabla(p, t);

  if (contenido.omitidas.length > 0) {
    p.titulo("Consultas no incluidas");
    for (const o of contenido.omitidas) p.texto(`${o.title}: ${o.motivo}`, { size: 9, gap: 2 });
  }

  // ---- pie en TODAS las paginas (la organizacion ya va en el encabezado de cada una) ----
  const total = p.paginas.length;
  p.paginas.forEach((page, i) => {
    page.drawLine({ start: { x: MARGIN, y: MARGIN + 22 }, end: { x: PAGE_W - MARGIN, y: MARGIN + 22 }, thickness: 0.5, color: RULE });
    // Dos lineas fijas: la fecha y "cifras reales" arriba; periodo y alcance abajo (recortado con "..." si no cabe).
    [pie1, pie2].forEach((texto, n) => {
      let l = p.limpiar(texto);
      if (regular.widthOfTextAtSize(l, 7.5) > CONTENT_W - 64) {
        while (l.length > 1 && regular.widthOfTextAtSize(`${l}...`, 7.5) > CONTENT_W - 64) l = l.slice(0, -1);
        l = `${l}...`;
      }
      page.drawText(l, { x: MARGIN, y: MARGIN + 11 - n * 10, size: 7.5, font: regular, color: MUTED });
    });
    const num = `Página ${i + 1} de ${total}`;
    dibujarFirma(page, negrita, PAGE_W - MARGIN, MARGIN + 1);
    page.drawText(num, { x: PAGE_W - MARGIN - regular.widthOfTextAtSize(num, 7.5), y: MARGIN + 11, size: 7.5, font: regular, color: MUTED });
  });

  // Sin object streams: los metadatos (titulo, periodo, alcance) quedan legibles en el archivo.
  return doc.save({ useObjectStreams: false });
}
