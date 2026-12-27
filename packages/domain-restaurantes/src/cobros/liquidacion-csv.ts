// Lectura de un CSV de liquidacion (Uber Eats, Rappi, DiDi) exportado a mano desde el portal de la plataforma. Puro y sin E/S: lo usan el API
// (vista previa e importacion) y sus pruebas. Cada plataforma cambia los nombres de columna, por eso hay MAPEO: se sugiere uno por nombre de
// encabezado y la persona lo confirma en la vista previa. Solo viajan los campos mapeados (fecha, codigo de pedido y montos): cualquier otra
// columna del archivo (nombre, telefono, direccion del cliente) se descarta aqui y nunca llega a la base.
import type { CampoLiquidacion, ErrorRenglon, MapeoLiquidacion, RenglonLiquidacionSql } from "./tipos.ts";
import { CAMPOS_LIQUIDACION, MAX_RENGLONES_LIQUIDACION } from "./tipos.ts";

/** Los reportes de las plataformas traen decenas de columnas, no cientos. */
export const MAX_COLUMNAS_LIQUIDACION = 200;

export interface TablaCsv {
  readonly encabezados: readonly string[];
  readonly filas: readonly (readonly string[])[];
}

/** CSV con comillas dobles, separador `,` `;` o tabulador (el que mas aparezca en el encabezado) y BOM opcional. */
export function leerCsv(texto: string): TablaCsv {
  const limpio = texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto;
  const primeraLinea = limpio.split(/\r?\n/, 1)[0] ?? "";
  const candidatos = [",", ";", "\t"] as const;
  const sep = candidatos.reduce((mejor, c) => (primeraLinea.split(c).length > primeraLinea.split(mejor).length ? c : mejor), ",");
  const filas: string[][] = [];
  let fila: string[] = [];
  let celda = "";
  let enComillas = false;
  for (let i = 0; i < limpio.length; i += 1) {
    const ch = limpio[i]!;
    if (enComillas) {
      if (ch === '"') {
        if (limpio[i + 1] === '"') {
          celda += '"';
          i += 1;
        } else enComillas = false;
      } else celda += ch;
    } else if (ch === '"') enComillas = true;
    else if (ch === sep) {
      fila.push(celda);
      celda = "";
      // Un renglon desmedido no es un reporte: se trata como archivo sin encabezado antes de comparar columnas.
      if (fila.length > MAX_COLUMNAS_LIQUIDACION) return { encabezados: [], filas: [] };
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && limpio[i + 1] === "\n") i += 1;
      fila.push(celda);
      filas.push(fila);
      fila = [];
      celda = "";
    } else celda += ch;
  }
  if (celda !== "" || fila.length > 0) {
    fila.push(celda);
    filas.push(fila);
  }
  const utiles = filas.filter((f) => f.some((c) => c.trim() !== ""));
  const [encabezado, ...resto] = utiles;
  return { encabezados: (encabezado ?? []).map((h) => h.trim()), filas: resto };
}

function normalizar(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Palabras clave por campo, en orden de preferencia (nombres reales de los reportes de las tres plataformas, en espanol e ingles). */
const PISTAS: Readonly<Record<CampoLiquidacion, readonly string[]>> = {
  fecha: ["fecha del pedido", "fecha pedido", "order date", "fecha", "date", "dia"],
  pedidoExterno: ["id del pedido", "id pedido", "order id", "numero de pedido", "pedido", "order", "folio"],
  bruto: ["venta bruta", "ventas brutas", "gross sales", "subtotal", "bruto", "gross", "total del pedido", "monto"],
  comision: ["comision", "commission", "fee", "tarifa"],
  ajustes: ["ajuste", "adjustment", "promocion", "descuento", "promo"],
  neto: ["pago neto", "neto a pagar", "net payout", "payout", "neto", "net", "total a depositar", "deposito"],
};

/** Encabezados que delatan datos personales: nunca se sugieren para ningun campo (si la persona los mapea, el codigo los rechaza igual). */
const PERSONALES = /\b(nombre|name|cliente|customer|telefono|phone|celular|correo|email|direccion|address|calle)\b/;

export function esColumnaPersonal(encabezado: string): boolean {
  return PERSONALES.test(normalizar(encabezado));
}

/** Sugiere un mapeo por nombre de encabezado. Una columna se usa a lo mucho para un campo. */
export function sugerirMapeo(encabezados: readonly string[]): MapeoLiquidacion {
  const usados = new Set<string>();
  const mapeo: MapeoLiquidacion = {};
  for (const campo of CAMPOS_LIQUIDACION) {
    for (const pista of PISTAS[campo]) {
      const hit = encabezados.find((h) => !usados.has(h) && !esColumnaPersonal(h) && normalizar(h).includes(pista));
      if (hit) {
        mapeo[campo] = hit;
        usados.add(hit);
        break;
      }
    }
  }
  return mapeo;
}

/** "$1,234.50", "1.234,50", "(12.00)", "-12" -> centavos enteros; null si no es un monto. */
export function aCentavos(raw: string): number | null {
  let s = raw.trim().replace(/\s|\$|MXN/gi, "");
  if (s === "") return null;
  let negativo = false;
  if (/^\(.*\)$/.test(s)) {
    negativo = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-")) {
    negativo = !negativo;
    s = s.slice(1);
  }
  // Coma decimal (1.234,50 o 12,5) cuando la ultima separacion es una coma con 1-2 digitos.
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
  const [ent, dec = ""] = s.split(".");
  const c = Number(ent) * 100 + Number(dec.padEnd(2, "0"));
  return negativo ? -c : c;
}

/** "2026-12-01", "2026/12/01", "01/12/2026" (dia primero, como en Mexico), con hora opcional -> AAAA-MM-DD; null si no es una fecha real. */
export function aFecha(raw: string): string | null {
  const s = raw.trim().split(/[ T]/)[0] ?? "";
  let y: number;
  let m: number;
  let d: number;
  let r = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (r) {
    y = Number(r[1]);
    m = Number(r[2]);
    d = Number(r[3]);
  } else {
    r = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
    if (!r) return null;
    d = Number(r[1]);
    m = Number(r[2]);
    y = Number(r[3]);
  }
  const f = new Date(Date.UTC(y, m - 1, d));
  if (f.getUTCFullYear() !== y || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const CODIGO_PEDIDO = /^[A-Za-z0-9][A-Za-z0-9._#/-]{0,63}$/;

export type ResultadoMapeo =
  | {
      readonly ok: true;
      readonly renglones: readonly RenglonLiquidacionSql[];
      readonly errores: readonly ErrorRenglon[];
      readonly rechazados: number;
      readonly periodoDesde: string | null;
      readonly periodoHasta: string | null;
      readonly totales: { readonly bruto: number; readonly comision: number; readonly ajustes: number; readonly neto: number };
    }
  | { readonly ok: false; readonly motivo: "faltan_columnas" | "columna_personal" | "demasiados_renglones" | "sin_encabezado"; readonly mensaje: string };

/** Aplica el mapeo a la tabla. Un renglon con fecha o monto ilegible se rechaza (con su numero de renglon); el resto sigue. */
export function mapearLiquidacion(tabla: TablaCsv, mapeo: MapeoLiquidacion): ResultadoMapeo {
  if (tabla.encabezados.length === 0) return { ok: false, motivo: "sin_encabezado", mensaje: "El archivo no tiene fila de encabezados." };
  const indice = (campo: CampoLiquidacion): number => (mapeo[campo] ? tabla.encabezados.indexOf(mapeo[campo]!) : -1);
  for (const campo of CAMPOS_LIQUIDACION) {
    const col = mapeo[campo];
    if (col !== undefined && !tabla.encabezados.includes(col)) return { ok: false, motivo: "faltan_columnas", mensaje: `La columna «${col}» no existe en el archivo.` };
    if (col !== undefined && esColumnaPersonal(col)) {
      return { ok: false, motivo: "columna_personal", mensaje: `La columna «${col}» parece un dato personal del cliente y no se importa.` };
    }
  }
  if (indice("fecha") < 0 || indice("bruto") < 0 || (indice("neto") < 0 && indice("comision") < 0)) {
    return { ok: false, motivo: "faltan_columnas", mensaje: "Indica las columnas de fecha, monto bruto y monto neto (o comisión)." };
  }
  if (tabla.filas.length > MAX_RENGLONES_LIQUIDACION) {
    return { ok: false, motivo: "demasiados_renglones", mensaje: `El archivo supera el máximo de ${MAX_RENGLONES_LIQUIDACION} renglones.` };
  }
  const renglones: RenglonLiquidacionSql[] = [];
  const errores: ErrorRenglon[] = [];
  let rechazados = 0;
  const celda = (fila: readonly string[], campo: CampoLiquidacion): string | null => {
    const i = indice(campo);
    return i < 0 ? null : (fila[i] ?? "");
  };
  tabla.filas.forEach((fila, k) => {
    const renglon = k + 2; // la 1 es el encabezado
    const rechazar = (campo: string, motivo: string) => {
      rechazados += 1;
      if (errores.length < 50) errores.push({ renglon, campo, motivo });
    };
    const fecha = aFecha(celda(fila, "fecha") ?? "");
    if (!fecha) return rechazar("fecha", "fecha ilegible");
    const bruto = aCentavos(celda(fila, "bruto") ?? "");
    if (bruto === null) return rechazar("bruto", "monto bruto ilegible");
    const crudoComision = celda(fila, "comision");
    const comision = crudoComision === null || crudoComision.trim() === "" ? 0 : aCentavos(crudoComision);
    if (comision === null) return rechazar("comision", "comisión ilegible");
    const crudoAjustes = celda(fila, "ajustes");
    const ajustes = crudoAjustes === null || crudoAjustes.trim() === "" ? 0 : aCentavos(crudoAjustes);
    if (ajustes === null) return rechazar("ajustes", "ajuste ilegible");
    const crudoNeto = celda(fila, "neto");
    // Sin columna de neto: bruto menos comision mas ajustes (las comisiones vienen positivas en los tres reportes).
    const neto = crudoNeto === null ? bruto - Math.abs(comision) + ajustes : aCentavos(crudoNeto);
    if (neto === null) return rechazar("neto", "monto neto ilegible");
    const codigo = (celda(fila, "pedidoExterno") ?? "").trim();
    if (codigo !== "" && !CODIGO_PEDIDO.test(codigo)) return rechazar("pedidoExterno", "código de pedido no válido (sin espacios ni arroba)");
    renglones.push({
      ...(codigo !== "" ? { pedido_externo: codigo } : {}),
      fecha,
      bruto_centavos: bruto,
      comision_centavos: comision,
      ajustes_centavos: ajustes,
      neto_centavos: neto,
    });
  });
  const fechas = renglones.map((r) => r.fecha).sort();
  const suma = (f: (r: RenglonLiquidacionSql) => number) => renglones.reduce((s, r) => s + f(r), 0);
  return {
    ok: true,
    renglones,
    errores,
    rechazados,
    periodoDesde: fechas[0] ?? null,
    periodoHasta: fechas[fechas.length - 1] ?? null,
    totales: { bruto: suma((r) => r.bruto_centavos), comision: suma((r) => r.comision_centavos), ajustes: suma((r) => r.ajustes_centavos), neto: suma((r) => r.neto_centavos) },
  };
}
