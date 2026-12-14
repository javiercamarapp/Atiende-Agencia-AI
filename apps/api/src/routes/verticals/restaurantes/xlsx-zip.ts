// ZIP mínimo (método "stored", CRC-32 por entrada) y utilidades de nombre de hoja para escribir .xlsx sin
// dependencias. Puro (sin I/O ni reloj). Lo usa el libro de Excel del CFO (`cfo-exportar-xlsx.ts`).

// ---- CRC-32 (IEEE 802.3), tabla precalculada ----
const TABLA_CRC: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = TABLA_CRC[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

interface EntradaZip {
  readonly nombre: string;
  readonly datos: Uint8Array;
}

const ENC = new TextEncoder();

/** ZIP mínimo (stored). Fecha DOS fija (2026-01-01) para que la salida sea determinista. */
export function crearZipStored(entradas: readonly EntradaZip[]): Uint8Array {
  const DOS_FECHA = ((2026 - 1980) << 9) | (1 << 5) | 1;
  const DOS_HORA = 0;
  const locales: Uint8Array[] = [];
  const centrales: Uint8Array[] = [];
  let offset = 0;

  for (const e of entradas) {
    const nombre = ENC.encode(e.nombre);
    const crc = crc32(e.datos);
    const local = new Uint8Array(30 + nombre.length + e.datos.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // versión mínima
    lv.setUint16(6, 0x0800, true); // bit 11: nombres UTF-8
    lv.setUint16(8, 0, true); // método 0 = stored
    lv.setUint16(10, DOS_HORA, true);
    lv.setUint16(12, DOS_FECHA, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, e.datos.length, true);
    lv.setUint32(22, e.datos.length, true);
    lv.setUint16(26, nombre.length, true);
    lv.setUint16(28, 0, true);
    local.set(nombre, 30);
    local.set(e.datos, 30 + nombre.length);
    locales.push(local);

    const central = new Uint8Array(46 + nombre.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, DOS_HORA, true);
    cv.setUint16(14, DOS_FECHA, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, e.datos.length, true);
    cv.setUint32(24, e.datos.length, true);
    cv.setUint16(28, nombre.length, true);
    cv.setUint32(42, offset, true);
    central.set(nombre, 46);
    centrales.push(central);
    offset += local.length;
  }

  const tamCentral = centrales.reduce((a, c) => a + c.length, 0);
  const fin = new Uint8Array(22);
  const fv = new DataView(fin.buffer);
  fv.setUint32(0, 0x06054b50, true);
  fv.setUint16(8, entradas.length, true);
  fv.setUint16(10, entradas.length, true);
  fv.setUint32(12, tamCentral, true);
  fv.setUint32(16, offset, true);

  const out = new Uint8Array(offset + tamCentral + 22);
  let p = 0;
  for (const parte of [...locales, ...centrales, fin]) {
    out.set(parte, p);
    p += parte.length;
  }
  return out;
}

/** Nombre de hoja válido en Excel: sin `[]:*?/\`, <= 31 caracteres, único (sin distinguir mayúsculas). */
export function nombreHojaSeguro(titulo: string, usados: Set<string>): string {
  const base = titulo.replace(/[[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 31) || "Hoja";
  let nombre = base;
  let i = 2;
  while (usados.has(nombre.toLowerCase())) {
    const sufijo = ` (${i})`;
    nombre = base.slice(0, 31 - sufijo.length) + sufijo;
    i += 1;
  }
  usados.add(nombre.toLowerCase());
  return nombre;
}

export const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
