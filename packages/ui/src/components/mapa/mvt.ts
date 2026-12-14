// Lector minimo de teselas vectoriales (Mapbox Vector Tile, protobuf) sin dependencias, portado de Skipper (src/ui/mapa/mvt.ts).
// Solo lo que usa el trazado de rutas por calle: capas, atributos y lineas. Sigue MVT 2.1 (MoveTo/LineTo/ClosePath con deltas en
// zigzag). Puro: corre igual en el navegador y en las pruebas.

export interface LineaMvt {
  /** Atributos de la línea (class, oneway, brunnel, ...). */
  props: Record<string, string | number | boolean>;
  /** Partes de la línea en coordenadas de la tesela (0..extent). */
  partes: [number, number][][];
}
export interface CapaMvt { nombre: string; extent: number; lineas: LineaMvt[] }

class Lector {
  pos = 0;
  constructor(readonly buf: Uint8Array) {}
  get fin() { return this.pos >= this.buf.length; }
  varint(): number {
    let r = 0, s = 0, b: number;
    do {
      b = this.buf[this.pos++] as number;
      if (s < 28) r |= (b & 0x7f) << s; else r += (b & 0x7f) * 2 ** s;
      s += 7;
    } while (b >= 0x80 && this.pos < this.buf.length);
    return r < 0 ? r + 2 ** 32 : r;
  }
  saltar(tipo: number) {
    if (tipo === 0) this.varint();
    else if (tipo === 1) this.pos += 8;
    else if (tipo === 2) { const n = this.varint(); this.pos += n; }
    else if (tipo === 5) this.pos += 4;
    else throw new Error(`tipo protobuf desconocido ${tipo}`);
  }
  bloque(): Lector { const n = this.varint(); const l = new Lector(this.buf.subarray(this.pos, this.pos + n)); this.pos += n; return l; }
  texto(): string { const n = this.varint(); const t = new TextDecoder().decode(this.buf.subarray(this.pos, this.pos + n)); this.pos += n; return t; }
  empacados(): number[] { const l = this.bloque(); const r: number[] = []; while (!l.fin) r.push(l.varint()); return r; }
}

const zigzag = (n: number) => (n >>> 1) ^ -(n & 1);

function valor(l: Lector): string | number | boolean {
  let v: string | number | boolean = "";
  while (!l.fin) {
    const t = l.varint(), campo = t >>> 3, tipo = t & 7;
    if (campo === 1 && tipo === 2) v = l.texto();
    else if (campo === 2 && tipo === 5) { v = new DataView(l.buf.buffer, l.buf.byteOffset + l.pos, 4).getFloat32(0, true); l.pos += 4; }
    else if (campo === 3 && tipo === 1) { v = new DataView(l.buf.buffer, l.buf.byteOffset + l.pos, 8).getFloat64(0, true); l.pos += 8; }
    else if ((campo === 4 || campo === 5) && tipo === 0) v = l.varint();
    else if (campo === 6 && tipo === 0) v = zigzag(l.varint());
    else if (campo === 7 && tipo === 0) v = l.varint() !== 0;
    else l.saltar(tipo);
  }
  return v;
}

function geometria(cmds: number[]): [number, number][][] {
  const partes: [number, number][][] = [];
  let x = 0, y = 0, i = 0, actual: [number, number][] | null = null;
  while (i < cmds.length) {
    const c = cmds[i++] as number, id = c & 7, n = c >>> 3;
    if (id === 1 || id === 2) {
      for (let k = 0; k < n && i + 1 < cmds.length; k++) {
        x += zigzag(cmds[i++] as number); y += zigzag(cmds[i++] as number);
        if (id === 1) { actual = [[x, y]]; partes.push(actual); } else actual?.push([x, y]);
      }
    } else if (id === 7) { if (actual && actual.length) actual.push(actual[0] as [number, number]); }
    else break;
  }
  return partes.filter((p) => p.length >= 2);
}

/**
 * Lee las capas pedidas de una tesela. Solo devuelve geometrías de tipo línea (las calles); los puntos y polígonos se
 * ignoran porque el trazado no los usa.
 */
export function leerTesela(datos: ArrayBuffer | Uint8Array, capas: readonly string[]): CapaMvt[] {
  const t = new Lector(datos instanceof Uint8Array ? datos : new Uint8Array(datos));
  const salida: CapaMvt[] = [];
  while (!t.fin) {
    const tag = t.varint();
    if (tag >>> 3 !== 3 || (tag & 7) !== 2) { t.saltar(tag & 7); continue; }
    const l = t.bloque();
    let nombre = "", extent = 4096;
    const claves: string[] = [], valores: (string | number | boolean)[] = [], feats: Lector[] = [];
    while (!l.fin) {
      const g = l.varint(), campo = g >>> 3, tipo = g & 7;
      if (campo === 1 && tipo === 2) nombre = l.texto();
      else if (campo === 2 && tipo === 2) feats.push(l.bloque());
      else if (campo === 3 && tipo === 2) claves.push(l.texto());
      else if (campo === 4 && tipo === 2) valores.push(valor(l.bloque()));
      else if (campo === 5 && tipo === 0) extent = l.varint();
      else l.saltar(tipo);
    }
    if (!capas.includes(nombre)) continue;
    const lineas: LineaMvt[] = [];
    for (const f of feats) {
      let tags: number[] = [], tipoGeo = 0, cmds: number[] = [];
      while (!f.fin) {
        const g = f.varint(), campo = g >>> 3, tipo = g & 7;
        if (campo === 2 && tipo === 2) tags = f.empacados();
        else if (campo === 3 && tipo === 0) tipoGeo = f.varint();
        else if (campo === 4 && tipo === 2) cmds = f.empacados();
        else f.saltar(tipo);
      }
      if (tipoGeo !== 2) continue;
      const props: LineaMvt["props"] = {};
      for (let k = 0; k + 1 < tags.length; k += 2) {
        const c = claves[tags[k] as number], v = valores[tags[k + 1] as number];
        if (c !== undefined && v !== undefined) props[c] = v;
      }
      const partes = geometria(cmds);
      if (partes.length) lineas.push({ props, partes });
    }
    salida.push({ nombre, extent, lineas });
  }
  return salida;
}
