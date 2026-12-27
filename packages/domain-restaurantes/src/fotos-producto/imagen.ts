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
  /** Trae algo que no hace falta para pintarla (EXIF, XMP, comentarios, bytes de mas): una foto de telefono puede llevar ahi donde se tomo. */
  readonly conMetadatos: boolean;
  readonly animada: boolean;
}

export type MotivoFoto = "vacia" | "pesada" | "tipo" | "medidas" | "no_cuadrada" | "metadatos" | "animada";

const texto = (b: Uint8Array, i: number, n: number): string => String.fromCharCode(...b.subarray(i, i + n));
const u16 = (b: Uint8Array, i: number): number => (b[i]! << 8) | b[i + 1]!;
const u32 = (b: Uint8Array, i: number): number => ((b[i]! << 24) >>> 0) + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;
const u24le = (b: Uint8Array, i: number): number => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
const u32le = (b: Uint8Array, i: number): number => u24le(b, i) + b[i + 3]! * 0x1000000;

/** Lo que hace falta para pintar un PNG. Cualquier otro bloque (texto, fecha, EXIF, uno privado) cuenta como dato oculto. */
const BLOQUES_PNG: ReadonlySet<string> = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "bKGD", "pHYs", "cICP"]);
const ANIMACION_PNG: ReadonlySet<string> = new Set(["acTL", "fcTL", "fdAT"]);

function leerPng(b: Uint8Array): FotoLeida | null {
  if (b.length < 33 || texto(b, 12, 4) !== "IHDR") return null;
  let conMetadatos = false;
  let animada = false;
  for (let i = 8; i + 12 <= b.length; ) {
    const clase = texto(b, i + 4, 4);
    // Unas segundas medidas engañarian a quien abre la imagen con las primeras.
    if (clase === "IHDR" && i !== 8) return null;
    if (ANIMACION_PNG.has(clase)) animada = true;
    else if (!BLOQUES_PNG.has(clase)) conMetadatos = true;
    i += 12 + u32(b, i);
    if (i > b.length) return null;
    // Lo que sobre despues del final no es parte de la imagen.
    if (clase === "IEND") return { tipo: "image/png", ancho: u32(b, 16), alto: u32(b, 20), conMetadatos: conMetadatos || i < b.length, animada };
  }
  return null;
}

const ICC = "ICC_PROFILE";

function leerJpeg(b: Uint8Array): FotoLeida | null {
  let conMetadatos = false;
  let medidas: { ancho: number; alto: number } | null = null;
  let i = 2;
  // Hasta el final: despues de las medidas, y aun entre los barridos de la imagen, tambien puede venir un bloque con datos.
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) return null;
    const marca = b[i + 1]!;
    if (marca === 0xff) {
      i += 1; // relleno permitido entre segmentos
      continue;
    }
    if (marca === 0xd9) {
      if (i + 2 < b.length) conMetadatos = true;
      break;
    }
    if (i + 4 > b.length) return null;
    const largo = u16(b, i + 2);
    if (largo < 2 || i + 2 + largo > b.length) return null;
    const perfilDeColor = marca === 0xe2 && largo >= 2 + ICC.length && texto(b, i + 4, ICC.length) === ICC;
    // De los bloques de aplicacion solo sirven para pintarla JFIF (E0), el perfil de color y Adobe (EE); los demas y los comentarios son datos ocultos.
    if (marca === 0xfe || (marca > 0xe0 && marca <= 0xef && marca !== 0xee && !perfilDeColor)) conMetadatos = true;
    // SOF0..SOF15 menos DHT (C4), JPG (C8) y DAC (CC): ahi vienen las medidas, una sola vez.
    if (marca >= 0xc0 && marca <= 0xcf && marca !== 0xc4 && marca !== 0xc8 && marca !== 0xcc) {
      if (medidas || largo < 8) return null;
      medidas = { alto: u16(b, i + 5), ancho: u16(b, i + 7) };
    }
    i += 2 + largo;
    if (marca === 0xda) {
      if (!medidas) return null; // empezo la imagen sin haber dicho cuanto mide
      // Datos de la imagen: terminan en la siguiente marca que no sea relleno (00) ni reinicio (D0..D7).
      while (i + 1 < b.length && !(b[i] === 0xff && b[i + 1] !== 0 && !(b[i + 1]! >= 0xd0 && b[i + 1]! <= 0xd7))) i += 1;
    }
  }
  return medidas ? { tipo: "image/jpeg", ...medidas, conMetadatos, animada: false } : null;
}

const BLOQUES_WEBP: ReadonlySet<string> = new Set(["VP8X", "VP8 ", "VP8L", "ALPH", "ICCP", "ANIM", "ANMF"]);

function leerWebp(b: Uint8Array): FotoLeida | null {
  if (b.length < 30) return null;
  const medidas: { ancho: number; alto: number }[] = [];
  let conMetadatos = false;
  let animada = false;
  let i = 12;
  while (i + 8 <= b.length) {
    const clase = texto(b, i, 4);
    const largo = u32le(b, i + 4);
    const d = i + 8;
    if (d + largo > b.length) return null;
    if (!BLOQUES_WEBP.has(clase)) conMetadatos = true;
    if (clase === "ANIM" || clase === "ANMF") animada = true;
    if (clase === "VP8X" && largo >= 10) medidas.push({ ancho: u24le(b, d + 4) + 1, alto: u24le(b, d + 7) + 1 });
    if (clase === "VP8 " && largo >= 10) {
      if (b[d + 3] !== 0x9d || b[d + 4] !== 0x01 || b[d + 5] !== 0x2a) return null;
      medidas.push({ ancho: (b[d + 6]! | (b[d + 7]! << 8)) & 0x3fff, alto: (b[d + 8]! | (b[d + 9]! << 8)) & 0x3fff });
    }
    if (clase === "VP8L" && largo >= 5) {
      if (b[d] !== 0x2f) return null;
      const bits = u32le(b, d + 1);
      medidas.push({ ancho: (bits % 0x4000) + 1, alto: (Math.floor(bits / 0x4000) % 0x4000) + 1 });
    }
    i = d + largo + (largo % 2);
  }
  const [primera] = medidas;
  // El lienzo y la imagen de adentro tienen que medir lo mismo: si no, lo que se declara no es lo que se abre.
  if (!primera || medidas.some((m) => m.ancho !== primera.ancho || m.alto !== primera.alto)) return null;
  return { tipo: "image/webp", ...primera, conMetadatos: conMetadatos || i < b.length, animada };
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
