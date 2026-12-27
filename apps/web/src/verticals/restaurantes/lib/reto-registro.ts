// Resuelve en el navegador el reto del registro (apps/api/src/reto-registro.ts). Se calcula por tandas cortas para no congelar la pantalla.
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const W = new Uint32Array(64);

/** SHA-256 de un texto ASCII, como 8 palabras de 32 bits. Síncrono: crypto.subtle es asíncrono y mucho más lento con entradas tan cortas. */
export function sha256Palabras(texto: string): Uint32Array {
  const largo = texto.length;
  const bloques = (largo + 9 + 63) >> 6;
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  for (let b = 0; b < bloques; b += 1) {
    for (let i = 0; i < 16; i += 1) {
      let palabra = 0;
      for (let j = 0; j < 4; j += 1) {
        const p = b * 64 + i * 4 + j;
        palabra = (palabra << 8) | (p < largo ? texto.charCodeAt(p) : p === largo ? 0x80 : 0);
      }
      W[i] = palabra;
    }
    if (b === bloques - 1) W[15] = largo * 8;
    for (let i = 16; i < 64; i += 1) {
      const x = W[i - 15]!;
      const y = W[i - 2]!;
      W[i] = (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)) + W[i - 7]! + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + W[i - 16]!;
    }
    let [a, bb, c, d, e, f, g, hh] = h as unknown as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i += 1) {
      const t1 = (hh + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K[i]! + W[i]!) | 0;
      const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = bb;
      bb = a;
      a = (t1 + t2) | 0;
    }
    h[0]! += a;
    h[1]! += bb;
    h[2]! += c;
    h[3]! += d;
    h[4]! += e;
    h[5]! += f;
    h[6]! += g;
    h[7]! += hh;
  }
  return h;
}

const hex = (h: Uint32Array): string => Array.from(h, (p) => p.toString(16).padStart(8, "0")).join("");

export interface RetoRegistro {
  readonly reto: string;
  readonly partes: number;
  readonly bits: number;
}
export interface RetoResuelto {
  readonly reto: string;
  readonly soluciones: readonly number[];
}

/** Milisegundos seguidos de cálculo antes de devolver el control a la pantalla. */
const TANDA_MS = 12;
const ceder = () => new Promise<void>((listo) => setTimeout(listo, 0));

export async function resolverReto(r: RetoRegistro): Promise<RetoResuelto> {
  const semilla = hex(sha256Palabras(r.reto)).slice(0, 32);
  const soluciones: number[] = [];
  let desde = Date.now();
  for (let i = 0; i < r.partes; i += 1) {
    let n = 0;
    while (Math.clz32(sha256Palabras(`${semilla}:${i}:${n}`)[0]!) < r.bits) {
      n += 1;
      if ((n & 255) === 0 && Date.now() - desde > TANDA_MS) {
        await ceder();
        desde = Date.now();
      }
    }
    soluciones.push(n);
  }
  return { reto: r.reto, soluciones };
}
