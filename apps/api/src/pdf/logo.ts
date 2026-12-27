// Logo del negocio para el encabezado de un PDF. La dirección la puede cambiar quien administra la cuenta, así que el servidor SOLO descarga del
// almacén público de logos de la plataforma (bucket `logos-sucursales`, migración 113): cualquier otra dirección se ignora y el documento sale con el
// nombre. Sin redirecciones, con tiempo y peso acotados, y se comprueba por sus bytes que sea PNG o JPG.
import type { PDFDocument, PDFImage } from "pdf-lib";

const RUTA_LOGOS = "/storage/v1/object/public/logos-sucursales/";
const PESO_MAXIMO = 1024 * 1024;
const ESPERA_MS = 2_500;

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

function tipoPorBytes(b: Uint8Array): LogoPdf["tipo"] | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "jpg" : null;
}

/** `null` ante cualquier duda: el documento nunca falla ni espera por un logo. */
export async function descargarLogo(url: string | null, fetchImpl: typeof fetch = fetch): Promise<LogoPdf | null> {
  if (!url || !esLogoDePlataforma(url)) return null;
  try {
    const res = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(ESPERA_MS) });
    if (!res.ok || Number(res.headers.get("content-length") ?? 0) > PESO_MAXIMO) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    const tipo = bytes.length <= PESO_MAXIMO ? tipoPorBytes(bytes) : null;
    return tipo ? { tipo, bytes } : null;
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
