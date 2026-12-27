// Reto del registro abierto: el servidor firma una semilla con vencimiento y el navegador encuentra 8 números cuyo SHA-256 empieza con cierto número de ceros
// (cerca de un segundo en un celular modesto, hecho mientras la persona llena el formulario). No sustituye a los topes por conexión y por correo: hace que
// una solicitud cueste algo antes de contar contra el cupo común, y cada reto sirve una vez.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const RETO_REGISTRO = { partes: 8, bits: 14, ttlMs: 30 * 60_000 } as const;

export interface RetoRegistro {
  readonly reto: string;
  readonly partes: number;
  readonly bits: number;
}

const RETO_RE = /^([A-Za-z0-9_-]{22})\.(\d{13})\.(\d{1,2})\.([0-9a-f]{64})$/;

const firmar = (secreto: string, cuerpo: string): string => createHmac("sha256", secreto).update(`atiende:reto-registro:v1:${cuerpo}`).digest("hex");

export function crearReto(secreto: string, ahora = Date.now(), bits: number = RETO_REGISTRO.bits): RetoRegistro {
  const cuerpo = `${randomBytes(16).toString("base64url")}.${ahora + RETO_REGISTRO.ttlMs}.${bits}`;
  return { reto: `${cuerpo}.${firmar(secreto, cuerpo)}`, partes: RETO_REGISTRO.partes, bits };
}

const cerosIniciales = (h: Buffer): number => {
  const alto = h.readUInt32BE(0);
  return alto === 0 ? 32 : Math.clz32(alto);
};

/** Lo que se calcula para la parte `i` con el número `n` (igual en el navegador: apps/web/src/verticals/restaurantes/lib/reto-registro.ts). */
const huellaDeParte = (semilla: string, i: number, n: number): Buffer => createHash("sha256").update(`${semilla}:${i}:${n}`).digest();
const semillaDe = (reto: string): string => createHash("sha256").update(reto).digest("hex").slice(0, 32);

/** Huella del reto si está firmado por este servidor, vigente y bien resuelto; null en cualquier otro caso. */
export function verificarReto(secreto: string, entrada: unknown, ahora = Date.now()): string | null {
  if (entrada === null || typeof entrada !== "object") return null;
  const { reto, soluciones } = entrada as { reto?: unknown; soluciones?: unknown };
  if (typeof reto !== "string" || !Array.isArray(soluciones) || soluciones.length !== RETO_REGISTRO.partes) return null;
  const m = RETO_RE.exec(reto);
  if (!m) return null;
  const [, id, vence, bits, mac] = m as unknown as [string, string, string, string, string];
  if (!timingSafeEqual(Buffer.from(firmar(secreto, `${id}.${vence}.${bits}`)), Buffer.from(mac)) || Number(vence) <= ahora) return null;
  const semilla = semillaDe(reto);
  const bien = soluciones.every((n: unknown, i) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && cerosIniciales(huellaDeParte(semilla, i, n)) >= Number(bits));
  return bien ? createHash("sha256").update(reto).digest("hex") : null;
}

/** Resolver en Node (pruebas). El navegador usa su propia versión. */
export function resolverReto(r: RetoRegistro): { readonly reto: string; readonly soluciones: readonly number[] } {
  const semilla = semillaDe(r.reto);
  return {
    reto: r.reto,
    soluciones: Array.from({ length: r.partes }, (_, i) => {
      let n = 0;
      while (cerosIniciales(huellaDeParte(semilla, i, n)) < r.bits) n += 1;
      return n;
    }),
  };
}
