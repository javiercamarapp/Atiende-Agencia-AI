// Que imagen es, por sus BYTES (nunca por el nombre ni por lo que declare el navegador): tipo, medidas y si trae metadatos. Mismas reglas que los
// logos de sucursal (113): PNG, JPEG o WebP; el SVG no se admite porque puede llevar script. Puro: sin red ni base.

export const FOTO_MAX_BYTES = 400 * 1024;
export const FOTO_LADO_MIN = 200;
export const FOTO_LADO_MAX = 1280;

export type TipoFoto = "image/png" | "image/jpeg" | "image/webp";

export interface FotoLeida {
  readonly tipo: TipoFoto;
  readonly ancho: number;
  readonly alto: number;
  /** Trae EXIF o XMP: una foto de telefono puede llevar ahi donde se tomo. */
  readonly conMetadatos: boolean;
  readonly animada: boolean;
}

export type MotivoFoto = "vacia" | "pesada" | "tipo" | "medidas" | "no_cuadrada" | "metadatos" | "animada";

const texto = (b: Uint8Array, i: number, n: number): string => String.fromCharCode(...b.subarray(i, i + n));
const u16 = (b: Uint8Array, i: number): number => (b[i]! << 8) | b[i + 1]!;
const u32 = (b: Uint8Array, i: number): number => ((b[i]! << 24) >>> 0) + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;
const u24le = (b: Uint8Array, i: number): number => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
const u32le = (b: Uint8Array, i: number): number => u24le(b, i) + b[i + 3]! * 0x1000000;

function leerPng(b: Uint8Array): FotoLeida | null {
  if (b.length < 33 || texto(b, 12, 4) !== "IHDR") return null;
  let conMetadatos = false;
  let animada = false;
  for (let i = 8; i + 12 <= b.length; ) {
    const largo = u32(b, i);
    const clase = texto(b, i + 4, 4);
    if (clase === "eXIf" || clase === "iTXt" || clase === "tEXt" || clase === "zTXt") conMetadatos = true;
    if (clase === "acTL") animada = true;
    if (clase === "IEND") break;
    i += 12 + largo;
  }
  return { tipo: "image/png", ancho: u32(b, 16), alto: u32(b, 20), conMetadatos, animada };
}

function leerJpeg(b: Uint8Array): FotoLeida | null {
  let conMetadatos = false;
  for (let i = 2; i + 9 < b.length; ) {
    if (b[i] !== 0xff) return null;
    const marca = b[i + 1]!;
    if (marca === 0xff) {
      i += 1; // relleno permitido entre segmentos
      continue;
    }
    const largo = u16(b, i + 2);
    if (largo < 2) return null;
    if (marca === 0xe1 || marca === 0xed || marca === 0xfe) conMetadatos = true; // EXIF o XMP, IPTC, comentario
    // SOF0..SOF15 menos DHT (C4), JPG (C8) y DAC (CC): ahi vienen las medidas.
    if (marca >= 0xc0 && marca <= 0xcf && marca !== 0xc4 && marca !== 0xc8 && marca !== 0xcc) {
      return { tipo: "image/jpeg", alto: u16(b, i + 5), ancho: u16(b, i + 7), conMetadatos, animada: false };
    }
    if (marca === 0xda) return null; // empezo la imagen sin haber dicho cuanto mide
    i += 2 + largo;
  }
  return null;
}

function leerWebp(b: Uint8Array): FotoLeida | null {
  if (b.length < 30) return null;
  let medidas: { ancho: number; alto: number } | null = null;
  let conMetadatos = false;
  let animada = false;
  for (let i = 12; i + 8 <= b.length; ) {
    const clase = texto(b, i, 4);
    const largo = u32le(b, i + 4);
    const d = i + 8;
    if (clase === "EXIF" || clase === "XMP ") conMetadatos = true;
    if (clase === "ANIM" || clase === "ANMF") animada = true;
    if (clase === "VP8X" && d + 10 <= b.length) medidas = { ancho: u24le(b, d + 4) + 1, alto: u24le(b, d + 7) + 1 };
    if (clase === "VP8 " && d + 10 <= b.length) {
      if (b[d + 3] !== 0x9d || b[d + 4] !== 0x01 || b[d + 5] !== 0x2a) return null;
      medidas ??= { ancho: (b[d + 6]! | (b[d + 7]! << 8)) & 0x3fff, alto: (b[d + 8]! | (b[d + 9]! << 8)) & 0x3fff };
    }
    if (clase === "VP8L" && d + 5 <= b.length) {
      if (b[d] !== 0x2f) return null;
      const bits = u32le(b, d + 1);
      medidas ??= { ancho: (bits % 0x4000) + 1, alto: (Math.floor(bits / 0x4000) % 0x4000) + 1 };
    }
    i = d + largo + (largo % 2);
  }
  return medidas ? { tipo: "image/webp", ...medidas, conMetadatos, animada } : null;
}

/** Lee la imagen por sus bytes; `null` si no es PNG, JPEG ni WebP o esta danada. */
export function leerFoto(b: Uint8Array): FotoLeida | null {
  if (b.length >= 8 && u32(b, 0) === 0x89504e47 && u32(b, 4) === 0x0d0a1a0a) return leerPng(b);
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return leerJpeg(b);
  if (b.length >= 12 && texto(b, 0, 4) === "RIFF" && texto(b, 8, 4) === "WEBP") return leerWebp(b);
  return null;
}

/** Lo que se acepta guardar: cuadrada, de medida razonable, quieta y sin metadatos. El panel ya la manda asi; esto no se fia. */
export function validarFoto(b: Uint8Array): { readonly ok: true; readonly tipo: TipoFoto; readonly lado: number } | { readonly ok: false; readonly motivo: MotivoFoto } {
  if (b.length === 0) return { ok: false, motivo: "vacia" };
  if (b.length > FOTO_MAX_BYTES) return { ok: false, motivo: "pesada" };
  const f = leerFoto(b);
  if (!f) return { ok: false, motivo: "tipo" };
  if (f.animada) return { ok: false, motivo: "animada" };
  if (f.conMetadatos) return { ok: false, motivo: "metadatos" };
  if (f.ancho !== f.alto) return { ok: false, motivo: "no_cuadrada" };
  if (f.ancho < FOTO_LADO_MIN || f.ancho > FOTO_LADO_MAX) return { ok: false, motivo: "medidas" };
  return { ok: true, tipo: f.tipo, lado: f.ancho };
}
