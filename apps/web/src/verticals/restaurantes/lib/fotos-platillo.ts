// Fotos de platillos en el navegador: a qué platillo va cada archivo, el recorte cuadrado sin metadatos y las llamadas a la API (migración 223). El
// emparejado solo propone: quien sube las fotos confirma antes de guardar.
import { fetchJson, sendJson } from "./admin-client.ts";
import { aBase64 } from "./menu-importar-client.ts";

/** Lado con que se guarda: se ve nítida a 72 px en cualquier pantalla y en la ficha, sin pesar. */
export const FOTO_LADO = 640;
export const FOTO_LADO_MINIMO = 200;
const FOTO_MAX_BYTES = 400 * 1024;
/** Una foto de cámara pesa unos 12 MB; más que eso suele ser otra cosa. */
export const ARCHIVO_FOTO_MAX_BYTES = 25 * 1024 * 1024;
export const MAX_FOTOS_POR_TANDA = 60;

/** Las fotos que sirve la API llegan como ruta («/v1/…»): se completan con su dirección. Lo demás (https) va tal cual. */
export function urlDeFoto(apiBaseUrl: string, url: string | null | undefined): string | null {
  if (!url) return null;
  return url.startsWith("/v1/") ? `${apiBaseUrl}${url}` : url;
}

export interface FotosCatalogo {
  /** ¿Esta cuenta ya puede subir fotos? */
  readonly subida: boolean;
  readonly fotos: Readonly<Record<string, string>>;
}

/** Fotos vigentes por platillo. Un servidor anterior o un fallo aquí nunca tumba la pantalla: se ve sin fotos. */
export async function fetchFotosCatalogo(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string): Promise<FotosCatalogo> {
  try {
    const r = await fetchJson<Partial<FotosCatalogo>>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/products/fotos`, token);
    return { subida: r.subida === true, fotos: Object.fromEntries(Object.entries(r.fotos ?? {}).flatMap(([id, u]) => (urlDeFoto(apiBaseUrl, u) ? [[id, urlDeFoto(apiBaseUrl, u)!]] : []))) };
  } catch {
    return { subida: false, fotos: {} };
  }
}

export async function subirFotoPlatillo(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, productId: string, bytes: Uint8Array): Promise<void> {
  await sendJson(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/products/${productId}/foto`, token, "POST", { contenidoBase64: aBase64(bytes) });
}

export async function quitarFotoPlatillo(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, productId: string): Promise<void> {
  await sendJson(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/products/${productId}`, token, "PATCH", { imageUrl: null });
}

// ---- Emparejar por nombre ----

export interface PlatilloParaFoto {
  readonly id: string;
  readonly name: string;
  readonly searchKeywords: readonly string[];
}
/** `exacto`: el archivo se llama como el platillo. `parecido`: es el más cercano, hay que mirarlo. */
export interface Emparejado {
  readonly productId: string | null;
  readonly certeza: "exacto" | "parecido" | "ninguna";
}

const RELLENO = new Set(["de", "del", "la", "el", "los", "las", "con", "y", "a", "al", "en", "foto", "img", "image", "imagen", "dsc", "copia", "copy", "final", "web", "orden"]);

export function limpiarNombre(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
const sinExtension = (archivo: string): string => archivo.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/\(\d+\)\s*$/, "");
const palabras = (texto: string): ReadonlySet<string> =>
  new Set(
    limpiarNombre(texto)
      .split(" ")
      .filter((p) => p && !RELLENO.has(p) && !/^\d{3,}$/.test(p))
      .map((p) => (p.length > 3 ? p.replace(/(es|s)$/, "") : p)),
  );

function parecido(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  const comunes = [...a].filter((x) => b.has(x)).length;
  return comunes / (a.size + b.size - comunes);
}

/** Propone un platillo por archivo. Nunca da el mismo platillo a dos archivos, y ante un empate no adivina: lo deja para que la persona elija. */
export function emparejarFotos(archivos: readonly string[], productos: readonly PlatilloParaFoto[]): readonly Emparejado[] {
  const usados = new Set<string>();
  const salida: Emparejado[] = archivos.map(() => ({ productId: null, certeza: "ninguna" }));
  const nombres = productos.map((p) => ({ id: p.id, textos: [p.name, ...p.searchKeywords].map(limpiarNombre), bolsas: [p.name, ...p.searchKeywords].map(palabras) }));

  // Primero los exactos, para que un parecido no le gane el lugar a quien sí se llama igual.
  archivos.forEach((a, i) => {
    const limpio = limpiarNombre(sinExtension(a));
    const iguales = nombres.filter((n) => limpio !== "" && n.textos.includes(limpio));
    const unico = iguales.length === 1 ? iguales[0]! : (iguales.find((n) => n.textos[0] === limpio) ?? null);
    if (!unico || usados.has(unico.id)) return;
    usados.add(unico.id);
    salida[i] = { productId: unico.id, certeza: "exacto" };
  });
  archivos.forEach((a, i) => {
    if (salida[i]!.productId) return;
    const bolsa = palabras(sinExtension(a));
    const orden = nombres
      .filter((n) => !usados.has(n.id))
      .map((n) => ({ id: n.id, punto: Math.max(...n.bolsas.map((b) => parecido(bolsa, b))) }))
      .sort((x, y) => y.punto - x.punto);
    const [mejor, segundo] = orden;
    if (!mejor || mejor.punto < 0.5 || (segundo && mejor.punto - segundo.punto < 0.15)) return;
    usados.add(mejor.id);
    salida[i] = { productId: mejor.id, certeza: "parecido" };
  });
  return salida;
}

// ---- Recorte ----

export type ErrorFoto = "no_abre" | "chica" | "pesada";
export class FotoInvalidaError extends Error {
  constructor(readonly motivo: ErrorFoto) {
    super(motivo);
  }
}

/** Qué cuadro se toma de una imagen de `w` x `h` con el encuadre en `posicion` (0 a 100 por el lado largo). Es la cuenta de `object-position`. */
export function cuadroDe(w: number, h: number, posicion: number): { readonly x: number; readonly y: number; readonly lado: number } {
  const lado = Math.min(w, h);
  const p = Math.min(100, Math.max(0, posicion)) / 100;
  return { x: Math.round((w - lado) * p), y: Math.round((h - lado) * p), lado };
}

/** Safari le pone EXIF a los JPEG que genera: se quitan EXIF, XMP, IPTC y comentarios sin volver a comprimir. */
export function sinMetadatosJpeg(b: Uint8Array): Uint8Array {
  if (b[0] !== 0xff || b[1] !== 0xd8) return b;
  const trozos: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff && b[i + 1] !== 0xda) {
    const fin = i + 2 + ((b[i + 2]! << 8) | b[i + 3]!);
    if (![0xe1, 0xed, 0xfe].includes(b[i + 1]!)) trozos.push(b.subarray(i, fin));
    i = fin;
  }
  trozos.push(b.subarray(i));
  const total = new Uint8Array(trozos.reduce((s, t) => s + t.length, 0));
  let d = 0;
  for (const t of trozos) {
    total.set(t, d);
    d += t.length;
  }
  return total;
}

const aBlob = (c: HTMLCanvasElement, tipo: string, calidad: number) => new Promise<Blob | null>((ok) => c.toBlob(ok, tipo, calidad));

/** Recorta al cuadro elegido y devuelve los bytes listos para subir: 640 px, sin nada de lo que el teléfono guarda dentro de la foto. */
export async function recortarFoto(archivo: Blob, posicion: number): Promise<Uint8Array> {
  if (archivo.size > ARCHIVO_FOTO_MAX_BYTES) throw new FotoInvalidaError("pesada");
  let imagen: ImageBitmap;
  try {
    imagen = await createImageBitmap(archivo, { imageOrientation: "from-image" });
  } catch {
    throw new FotoInvalidaError("no_abre");
  }
  try {
    const { x, y, lado } = cuadroDe(imagen.width, imagen.height, posicion);
    if (lado < FOTO_LADO_MINIMO) throw new FotoInvalidaError("chica");
    const salida = Math.min(FOTO_LADO, lado);
    const lienzo = document.createElement("canvas");
    lienzo.width = salida;
    lienzo.height = salida;
    const ctx = lienzo.getContext("2d");
    if (!ctx) throw new FotoInvalidaError("no_abre");
    // Una foto recortada con fondo transparente quedaría negra en JPEG.
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, salida, salida);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(imagen, x, y, lado, lado, 0, 0, salida, salida);
    for (const calidad of [0.84, 0.7, 0.55]) {
      const webp = await aBlob(lienzo, "image/webp", calidad);
      const blob = webp?.type === "image/webp" ? webp : await aBlob(lienzo, "image/jpeg", calidad);
      if (!blob) break;
      const bytes = sinMetadatosJpeg(new Uint8Array(await blob.arrayBuffer()));
      if (bytes.length <= FOTO_MAX_BYTES) return bytes;
    }
    throw new FotoInvalidaError("pesada");
  } finally {
    imagen.close();
  }
}
