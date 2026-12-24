// Código QR (ISO/IEC 18004) dibujado aquí mismo: el secreto del segundo factor nunca sale a un servicio que genere la imagen.
// Solo lo que hace falta: modo bytes, corrección media (M) y versiones 1 a 20 (hasta 666 bytes).

/** Bytes de corrección por bloque y número de bloques, nivel M, versiones 1 a 20. */
const EC_POR_BLOQUE = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26];
const BLOQUES = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16];

/** Módulos libres para datos y corrección en una versión. */
function modulosDeDatos(v: number): number {
  let n = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const alineacion = Math.floor(v / 7) + 2;
    n -= (25 * alineacion - 10) * alineacion - 55;
    if (v >= 7) n -= 36;
  }
  return n;
}
const bytesTotales = (v: number) => Math.floor(modulosDeDatos(v) / 8);
const bytesDeDatos = (v: number) => bytesTotales(v) - EC_POR_BLOQUE[v - 1]! * BLOQUES[v - 1]!;

/** Producto en GF(2^8) con el polinomio 0x11D. */
function por(a: number, b: number): number {
  let r = 0;
  for (let i = 7; i >= 0; i--) {
    r = (r << 1) ^ ((r >>> 7) * 0x11d);
    r ^= ((b >>> i) & 1) * a;
  }
  return r;
}

function correccion(datos: readonly number[], grado: number): number[] {
  const divisor = Array.from({ length: grado }, (_, i) => (i === grado - 1 ? 1 : 0) as number);
  let raiz = 1;
  for (let i = 0; i < grado; i++) {
    for (let j = 0; j < grado; j++) divisor[j] = por(divisor[j]!, raiz) ^ (divisor[j + 1] ?? 0);
    raiz = por(raiz, 2);
  }
  const resto = new Array<number>(grado).fill(0);
  for (const d of datos) {
    const f = d ^ resto.shift()!;
    resto.push(0);
    divisor.forEach((c, i) => (resto[i] = resto[i]! ^ por(c, f)));
  }
  return resto;
}

/** Bytes de datos y corrección, ya intercalados por bloque. */
function codificar(bytes: Uint8Array, v: number): number[] {
  const capacidad = bytesDeDatos(v);
  const bits: number[] = [];
  const meter = (valor: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((valor >>> i) & 1);
  };
  meter(4, 4);
  meter(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) meter(b, 8);
  meter(0, Math.min(4, capacidad * 8 - bits.length));
  meter(0, (8 - (bits.length % 8)) % 8);
  const datos: number[] = [];
  for (let i = 0; i < bits.length; i += 8) datos.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  for (let relleno = 0xec; datos.length < capacidad; relleno ^= 0xec ^ 0x11) datos.push(relleno);

  const nBloques = BLOQUES[v - 1]!;
  const ec = EC_POR_BLOQUE[v - 1]!;
  const cortos = nBloques - (bytesTotales(v) % nBloques);
  const largoCorto = Math.floor(bytesTotales(v) / nBloques) - ec;
  const bloques: { readonly d: number[]; readonly e: number[] }[] = [];
  for (let i = 0, k = 0; i < nBloques; i++) {
    const d = datos.slice(k, (k += largoCorto + (i < cortos ? 0 : 1)));
    bloques.push({ d, e: correccion(d, ec) });
  }
  const salida: number[] = [];
  for (let i = 0; i <= largoCorto; i++) for (const b of bloques) if (i < b.d.length) salida.push(b.d[i]!);
  for (let i = 0; i < ec; i++) for (const b of bloques) salida.push(b.e[i]!);
  return salida;
}

const MASCARAS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Qué tan difícil de leer queda: rachas largas, cuadros del mismo color y desbalance entre claro y oscuro. */
function castigo(m: readonly (readonly boolean[])[]): number {
  const n = m.length;
  let total = 0;
  let oscuros = 0;
  for (let a = 0; a < n; a++) {
    for (const celda of [(b: number) => m[a]![b]!, (b: number) => m[b]![a]!]) {
      let racha = 1;
      for (let b = 1; b <= n; b++) {
        if (b < n && celda(b) === celda(b - 1)) racha++;
        else {
          if (racha >= 5) total += racha - 2;
          racha = 1;
        }
      }
    }
    for (let b = 0; b < n; b++) {
      if (m[a]![b]) oscuros++;
      if (a > 0 && b > 0 && m[a]![b] === m[a - 1]![b] && m[a]![b] === m[a]![b - 1] && m[a]![b] === m[a - 1]![b - 1]) total += 3;
    }
  }
  return total + Math.floor(Math.abs((oscuros * 20) / (n * n) - 10)) * 10;
}

/** Matriz del QR (true = módulo oscuro), sin el margen blanco. Lanza si el texto no cabe. */
export function matrizQr(texto: string): boolean[][] {
  const bytes = new TextEncoder().encode(texto);
  let v = 1;
  while (v <= 20 && 4 + (v < 10 ? 8 : 16) + bytes.length * 8 > bytesDeDatos(v) * 8) v++;
  if (v > 20) throw new Error("El texto no cabe en el código QR.");

  const n = v * 4 + 17;
  const m = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const fijo = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const poner = (x: number, y: number, oscuro: boolean) => {
    if (x < 0 || y < 0 || x >= n || y >= n) return;
    m[y]![x] = oscuro;
    fijo[y]![x] = true;
  };

  for (let i = 0; i < n; i++) {
    poner(6, i, i % 2 === 0);
    poner(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]] as const)
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        poner(cx + dx, cy + dy, d !== 2 && d !== 4);
      }
  if (v >= 2) {
    const cuantos = Math.floor(v / 7) + 2;
    const paso = Math.floor((v * 8 + cuantos * 3 + 5) / (cuantos * 4 - 4)) * 2;
    const centros = [6, ...Array.from({ length: cuantos - 1 }, (_, i) => n - 7 - (cuantos - 2 - i) * paso)];
    centros.forEach((cy, i) =>
      centros.forEach((cx, j) => {
        const ultimo = cuantos - 1;
        if ((i === 0 && j === 0) || (i === 0 && j === ultimo) || (i === ultimo && j === 0)) return;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) poner(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }),
    );
  }
  if (v >= 7) {
    let resto = v;
    for (let i = 0; i < 12; i++) resto = (resto << 1) ^ ((resto >>> 11) * 0x1f25);
    const bits = (v << 12) | resto;
    for (let i = 0; i < 18; i++) {
      const oscuro = ((bits >>> i) & 1) === 1;
      const a = n - 11 + (i % 3);
      const b = Math.floor(i / 3);
      poner(a, b, oscuro);
      poner(b, a, oscuro);
    }
  }
  const formato = (mascara: number) => {
    let resto = mascara; // nivel M = 00
    for (let i = 0; i < 10; i++) resto = (resto << 1) ^ ((resto >>> 9) * 0x537);
    const bits = ((mascara << 10) | resto) ^ 0x5412;
    const bit = (i: number) => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) poner(8, i, bit(i));
    poner(8, 7, bit(6));
    poner(8, 8, bit(7));
    poner(7, 8, bit(8));
    for (let i = 9; i < 15; i++) poner(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) poner(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) poner(8, n - 15 + i, bit(i));
    poner(8, n - 8, true);
  };
  formato(0);

  const datos = codificar(bytes, v);
  let k = 0;
  for (let derecha = n - 1; derecha >= 1; derecha -= 2) {
    if (derecha === 6) derecha = 5;
    for (let vert = 0; vert < n; vert++)
      for (let j = 0; j < 2; j++) {
        const x = derecha - j;
        const y = ((derecha + 1) & 2) === 0 ? n - 1 - vert : vert;
        if (fijo[y]![x] || k >= datos.length * 8) continue;
        m[y]![x] = ((datos[k >>> 3]! >>> (7 - (k & 7))) & 1) === 1;
        k++;
      }
  }

  const enmascarar = (i: number) => {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fijo[y]![x] && MASCARAS[i]!(x, y)) m[y]![x] = !m[y]![x];
  };
  let mejor = 0;
  let menor = Infinity;
  for (let i = 0; i < 8; i++) {
    enmascarar(i);
    formato(i);
    const c = castigo(m);
    if (c < menor) {
      menor = c;
      mejor = i;
    }
    enmascarar(i); // se deshace: aplicar dos veces la misma máscara deja todo igual
  }
  enmascarar(mejor);
  formato(mejor);
  return m;
}

/** Trazo SVG de los módulos oscuros, para un `viewBox` de `0 0 lado lado` con el margen blanco de 4 módulos que pide la norma. */
export function trazoQr(texto: string): { readonly lado: number; readonly d: string } {
  const m = matrizQr(texto);
  return { lado: m.length + 8, d: m.flatMap((fila, y) => fila.map((oscuro, x) => (oscuro ? `M${x + 4} ${y + 4}h1v1h-1z` : ""))).join("") };
}
