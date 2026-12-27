// Logo del negocio para el encabezado de un PDF. La dirección la puede cambiar quien administra la cuenta, así que el servidor SOLO descarga de un
// almacén de logos con la forma del nuestro (bucket `logos-sucursales`, migración 113): cualquier otra dirección se ignora y el documento sale con el
// nombre. Lo que llega NO se da por bueno: sin redirecciones, con tiempo y peso acotados mientras baja, y se comprueba por sus bytes que sea PNG o JPG,
// quieto y de medidas normales ANTES de abrirlo (un archivo chico puede declarar una imagen que no cabe en la memoria del servidor).
import { leerFoto } from "@atiende/domain-restaurantes";
import type { PDFDocument, PDFImage } from "pdf-lib";

const RUTA_LOGOS = "/storage/v1/object/public/logos-sucursales/";
const PESO_MAXIMO = 1024 * 1024;
const ESPERA_MS = 2_500;
/** Un logo se imprime a 18 puntos de alto; abrir uno de este lado ocupa a lo más 16 MB. */
export const LADO_MAXIMO = 2048;

export interface LogoPdf {
  readonly tipo: "png" | "jpg";
  readonly bytes: Uint8Array;
}

export function esLogoDePlataforma(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.port === "" && u.username === "" && u.password === "" && /^[a-z0-9]+\.supabase\.co$/.test(u.hostname) && u.pathname.startsWith(RUTA_LOGOS);
  } catch {
    return false;
  }
}

/** Un documento lleva logo solo si todas sus sucursales comparten el mismo: con varias marcas no se escoge una. */
export function logoComun(sucursales: readonly { readonly logoUrl?: string | null }[]): string | null {
  const distintos = new Set(sucursales.map((s) => s.logoUrl ?? null));
  return distintos.size === 1 ? [...distintos][0]! : null;
}

const TIPOS: Readonly<Record<string, LogoPdf["tipo"]>> = { "image/png": "png", "image/jpeg": "jpg" };

function tipoAceptado(b: Uint8Array): LogoPdf["tipo"] | null {
  const f = leerFoto(b);
  return f && !f.animada && f.ancho >= 1 && f.alto >= 1 && f.ancho <= LADO_MAXIMO && f.alto <= LADO_MAXIMO ? (TIPOS[f.tipo] ?? null) : null;
}

/** El cuerpo completo, o `null` en cuanto pasa del tope: el peso que anuncia el otro lado no se cree. */
async function leerAcotado(res: Response): Promise<Uint8Array | null> {
  if (!res.body) return null;
  const partes: Uint8Array[] = [];
  let total = 0;
  const lector = res.body.getReader();
  for (;;) {
    const { done, value } = await lector.read();
    if (done) return new Uint8Array(Buffer.concat(partes));
    total += value.length;
    if (total > PESO_MAXIMO) {
      await lector.cancel();
      return null;
    }
    partes.push(value);
  }
}

/** `null` ante cualquier duda: el documento nunca falla ni espera por un logo. */
export async function descargarLogo(url: string | null, fetchImpl: typeof fetch = fetch): Promise<LogoPdf | null> {
  if (!url || !esLogoDePlataforma(url)) return null;
  try {
    const res = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(ESPERA_MS) });
    if (!res.ok || Number(res.headers.get("content-length") ?? 0) > PESO_MAXIMO) return null;
    const bytes = await leerAcotado(res);
    const tipo = bytes ? tipoAceptado(bytes) : null;
    return bytes && tipo ? { tipo, bytes } : null;
  } catch {
    return null;
  }
}

export async function incrustarLogo(doc: PDFDocument, logo: LogoPdf | null | undefined): Promise<PDFImage | null> {
  if (!logo) return null;
  try {
    return await (logo.tipo === "png" ? doc.embedPng(logo.bytes) : doc.embedJpg(logo.bytes));
  } catch {
    return null;
  }
}
