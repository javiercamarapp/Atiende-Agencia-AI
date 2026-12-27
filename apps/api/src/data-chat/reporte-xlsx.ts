// Libro de Excel (.xlsx real, sin dependencias) de una respuesta del Copiloto ("Pregúntale a tus datos"): una portada con el origen de
// cada cifra y una hoja por tabla RE-CONSULTADA (las mismas que dibuja el reporte PDF; jamas las cifras del texto del chat).
//
// Reglas (las mismas del libro del CFO, `routes/verticals/restaurantes/cfo-exportar-xlsx.ts`):
//  - El ZIP y los nombres de hoja salen de `xlsx-zip.ts`; el texto se escribe como `inlineStr` y un texto de origen que empiece con
//    = + - @ (o tab / retorno) se neutraliza con un apóstrofo: nunca se escribe una fórmula desde un dato (nombre de platillo, colonia...).
//  - Sin fórmulas: solo valores. Una cifra `null` (sin dato) es el texto «—», NUNCA 0.
//  - Los porcentajes del catálogo ya vienen en puntos (12.5 = 12.5 %): se escriben tal cual con el formato `0.0"%"`, sin dividir.
//  - Determinista: la fecha de generación es un parámetro; mismas tablas + mismo `generadoEn` = mismos bytes.
import type { ReporteTabla, ReporteTablaOmitida } from "@atiende/agent-core/data-chat";
import { escXml, nombreColumna, nombresDefinidos, partesDeAyuda, textoSeguro } from "../routes/verticals/restaurantes/cfo-exportar-xlsx.ts";
import type { AyudasHoja } from "../routes/verticals/restaurantes/cfo-exportar-xlsx.ts";
import { crearZipStored, nombreHojaSeguro, XLSX_CONTENT_TYPE } from "../routes/verticals/restaurantes/xlsx-zip.ts";

export { XLSX_CONTENT_TYPE };

export interface LibroCopilotoEntrada {
  readonly tablas: readonly ReporteTabla[];
  readonly omitidas: readonly ReporteTablaOmitida[];
  readonly organizacion: string;
  readonly generadoEn: Date;
  readonly zonaHoraria: string;
}

const ENC = new TextEncoder();
const SIN_DATO = "—";

// Indices de `cellXfs` (ver ESTILOS): 0 general, 1 encabezado, 2 moneda, 3 entero, 4 decimal, 5 porcentaje, 6 titulo.
const ESTILO = { general: 0, encabezado: 1, moneda: 2, entero: 3, decimal: 4, pct: 5, titulo: 6 } as const;
const ESTILO_POR_TIPO: Readonly<Record<string, number>> = { mxn: ESTILO.moneda, integer: ESTILO.entero, decimal: ESTILO.decimal, percent: ESTILO.pct };

const ESTILOS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/><numFmt numFmtId="165" formatCode="0.0#"/><numFmt numFmtId="166" formatCode="0.0&quot;%&quot;"/></numFmts>` +
  `<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts>` +
  `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0F1F4B"/></patternFill></fill></fills>` +
  `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="7">` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
  `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` +
  `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
  `</cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
  `</styleSheet>`;

type Celda = { readonly texto: string; readonly estilo?: number } | { readonly numero: number; readonly estilo: number };

function celdaXml(ref: string, c: Celda): string {
  if ("numero" in c) return `<c r="${ref}" s="${c.estilo}"><v>${c.numero}</v></c>`;
  return `<c r="${ref}" t="inlineStr"${c.estilo ? ` s="${c.estilo}"` : ""}><is><t xml:space="preserve">${escXml(textoSeguro(c.texto))}</t></is></c>`;
}

function hojaXml(filas: readonly (readonly Celda[])[], anchos: readonly number[], ayudas: AyudasHoja): string {
  const cols = anchos.length ? `<cols>${anchos.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
  const cuerpo = filas.map((fila, r) => `<row r="${r + 1}">${fila.map((c, i) => celdaXml(`${nombreColumna(i)}${r + 1}`, c)).join("")}</row>`).join("");
  const { antes, despues } = partesDeAyuda(ayudas);
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${antes}${cols}<sheetData>${cuerpo}</sheetData>${despues}</worksheet>`
  );
}

const texto = (t: string, estilo?: number): Celda => (estilo === undefined ? { texto: t } : { texto: t, estilo });

function valor(kind: string, v: string | number | null | undefined): Celda {
  if (v === null || v === undefined) return texto(SIN_DATO);
  if (typeof v === "number" && Number.isFinite(v)) return { numero: v, estilo: ESTILO_POR_TIPO[kind] ?? ESTILO.general };
  return texto(String(v));
}

function fechaLocal(d: Date, zonaHoraria: string): string {
  try {
    return new Intl.DateTimeFormat("es-MX", { timeZone: zonaHoraria, dateStyle: "long", timeStyle: "short" }).format(d);
  } catch {
    return d.toISOString();
  }
}

/** Arma el libro: «Resumen» (de dónde sale cada cifra) + una hoja por tabla con sus columnas tal como las define el catálogo. */
export function construirLibroCopiloto(e: LibroCopilotoEntrada): Uint8Array {
  const usados = new Set<string>();
  const hojas: { nombre: string; xml: string; ayudas: AyudasHoja }[] = [];

  const portada: Celda[][] = [
    [texto("Pregúntale a tus datos", ESTILO.titulo)],
    [texto("Cifras reales de tu sistema, consultadas de nuevo al generar este archivo.")],
    [texto("Organización"), texto(e.organizacion)],
    [texto("Generado"), texto(fechaLocal(e.generadoEn, e.zonaHoraria))],
    [],
    [texto("Hoja", ESTILO.encabezado), texto("Periodo", ESTILO.encabezado), texto("Alcance", ESTILO.encabezado), texto("Fuente", ESTILO.encabezado), texto("Nota", ESTILO.encabezado)],
  ];
  const nombres = e.tablas.map((t) => nombreHojaSeguro(t.title, usados));
  e.tablas.forEach((t, i) => {
    portada.push([texto(nombres[i]!), texto(t.periodLabel ?? SIN_DATO), texto(t.scopeLabel), texto(t.source), texto(t.truncated ? `Solo las primeras ${t.rows.length} filas.` : "")]);
  });
  for (const o of e.omitidas) portada.push([texto(o.title), texto(SIN_DATO), texto(SIN_DATO), texto(SIN_DATO), texto(o.motivo)]);
  hojas.push({ nombre: nombreHojaSeguro("Resumen", usados), xml: hojaXml(portada, [28, 24, 28, 36, 30], {}), ayudas: {} });

  e.tablas.forEach((t, i) => {
    const filas: Celda[][] = [t.columns.map((c) => texto(c.label, ESTILO.encabezado))];
    for (const r of t.rows) filas.push(t.columns.map((c) => valor(c.kind, r[c.key])));
    if (t.summary) filas.push([], [texto(t.summary)]);
    // Encabezado fijo y filtros sobre los datos; la barra va en la primera columna de dinero, si todos sus valores son positivos.
    const dinero = t.columns.findIndex((c) => c.kind === "mxn");
    const conBarra = dinero >= 0 && t.rows.length > 1 && t.rows.every((r) => typeof r[t.columns[dinero]!.key] === "number" && (r[t.columns[dinero]!.key] as number) >= 0);
    const ultima = t.rows.length + 1;
    const ayudas: AyudasHoja =
      t.rows.length === 0 ? {} : { filaEncabezado: 1, filtros: `A1:${nombreColumna(t.columns.length - 1)}${ultima}`, barras: conBarra ? [`${nombreColumna(dinero)}2:${nombreColumna(dinero)}${ultima}`] : [] };
    hojas.push({ nombre: nombres[i]!, xml: hojaXml(filas, t.columns.map((c) => (c.kind === "text" ? 32 : 16)), ayudas), ayudas });
  });

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    hojas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") +
    `</Types>`;
  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const workbook =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` +
    hojas.map((h, i) => `<sheet name="${escXml(h.nombre)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") +
    `</sheets>${nombresDefinidos(hojas)}</workbook>`;
  const workbookRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
    `<Relationship Id="rId${hojas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  return crearZipStored([
    { nombre: "[Content_Types].xml", datos: ENC.encode(contentTypes) },
    { nombre: "_rels/.rels", datos: ENC.encode(rels) },
    { nombre: "xl/workbook.xml", datos: ENC.encode(workbook) },
    { nombre: "xl/_rels/workbook.xml.rels", datos: ENC.encode(workbookRels) },
    { nombre: "xl/styles.xml", datos: ENC.encode(ESTILOS) },
    ...hojas.map((h, i) => ({ nombre: `xl/worksheets/sheet${i + 1}.xml`, datos: ENC.encode(h.xml) })),
  ]);
}
