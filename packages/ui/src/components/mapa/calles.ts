// Rutas por calle sin proveedor de ruteo, portado de Skipper (src/ui/mapa/calles.ts). Las calles salen de las mismas teselas
// vectoriales de OpenFreeMap que ya dibuja el mapa (datos de OpenStreetMap, ODbL, con su atribucion): se arma una red con las lineas
// de la capa «transportation» (cruces calculados, sentido de circulacion respetado, puentes sin cruce a nivel) y se busca el camino mas
// rapido con A*. Ninguna llamada a OSRM ni a otro servicio nuevo. Si una tesela no baja o un tramo no tiene camino, ese tramo se
// dibuja recto y se marca porCalle: false (nunca se inventa un camino).
import { leerTesela, type CapaMvt } from "./mvt.ts";

export type LngLat = [number, number];
export interface Tramo { coords: LngLat[]; porCalle: boolean; metros: number }
export interface Trazo { coords: LngLat[]; tramos: Tramo[]; metros: number; porCalle: boolean }

export const TESELAS_OFM = "https://tiles.openfreemap.org/planet";
const ZOOM_CALLES = 14;
const MAX_TESELAS = 90;

// Velocidad típica por clase de vía (km/h) para elegir el camino más rápido. Las que no se manejan no entran.
const VELOCIDAD: Record<string, number> = {
  motorway: 80, trunk: 70, primary: 50, secondary: 45, tertiary: 40, minor: 28, service: 15, busway: 0, raceway: 0,
};
const VMAX = 80 / 3.6;

/* ---------------- Teselas ---------------- */

export function teselaDe(lng: number, lat: number, z: number): [number, number] {
  const n = 2 ** z, r = (lat * Math.PI) / 180;
  return [Math.floor(((lng + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)];
}

/** Coordenada de un punto de la tesela (px, py en 0..extent) a longitud y latitud. */
export function aLngLat(z: number, x: number, y: number, px: number, py: number, extent: number): LngLat {
  const n = 2 ** z, gx = (x + px / extent) / n, gy = (y + py / extent) / n;
  return [gx * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * gy))) * 180) / Math.PI];
}

/** Cuantas teselas cubren la caja, SIN armar la lista: con un punto muy lejano son millones. `Infinity` si la caja no es valida. */
export function cuantasTeselas(caja: [number, number, number, number], z: number): number {
  const [x0, y0] = teselaDe(caja[0], caja[3], z), [x1, y1] = teselaDe(caja[2], caja[1], z);
  const n = (x1 - x0 + 1) * (y1 - y0 + 1);
  return Number.isFinite(n) && n >= 1 ? n : Infinity;
}

/** Teselas de un zoom que cubren una caja [oeste, sur, este, norte]. */
export function teselasDeCaja(caja: [number, number, number, number], z: number): [number, number][] {
  const [x0, y0] = teselaDe(caja[0], caja[3], z), [x1, y1] = teselaDe(caja[2], caja[1], z);
  const r: [number, number][] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) r.push([x, y]);
  return r;
}

/** Caja que envuelve los puntos, ampliada `margen` metros por lado. */
export function cajaConMargen(puntos: readonly LngLat[], margen: number): [number, number, number, number] {
  let o = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [lng, lat] of puntos) { o = Math.min(o, lng); e = Math.max(e, lng); s = Math.min(s, lat); n = Math.max(n, lat); }
  const dLat = margen / 110540, dLng = margen / (111320 * Math.cos(((s + n) / 2) * Math.PI / 180));
  return [o - dLng, s - dLat, e + dLng, n + dLat];
}

/* ---------------- Segmentos ---------------- */

export interface Segmento { a: LngLat; b: LngLat; sentido: -1 | 0 | 1; puente: boolean; kmh: number }

/** Recorta el segmento al cuadro [0, ext] (Liang-Barsky). null si queda fuera. */
function recortar(p: [number, number], q: [number, number], ext: number): [[number, number], [number, number]] | null {
  let t0 = 0, t1 = 1;
  const dx = q[0] - p[0], dy = q[1] - p[1];
  const prueba = (pp: number, qq: number) => {
    if (pp === 0) return qq >= 0;
    const r = qq / pp;
    if (pp < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
    return true;
  };
  if (!prueba(-dx, p[0]) || !prueba(dx, ext - p[0]) || !prueba(-dy, p[1]) || !prueba(dy, ext - p[1])) return null;
  return [[p[0] + t0 * dx, p[1] + t0 * dy], [p[0] + t1 * dx, p[1] + t1 * dy]];
}

/** Segmentos manejables de la capa de calles de una tesela, recortados a su cuadro exacto (sin el margen de la tesela). */
export function segmentosDeCapa(capa: CapaMvt, z: number, x: number, y: number): Segmento[] {
  const r: Segmento[] = [];
  for (const l of capa.lineas) {
    const clase = String(l.props.class ?? "");
    const kmh = VELOCIDAD[clase] ?? 0;
    if (!kmh) continue;
    if (l.props.access === "no" || l.props.access === "private") continue;
    const ow = Number(l.props.oneway ?? 0);
    const sentido: -1 | 0 | 1 = ow === 1 ? 1 : ow === -1 ? -1 : 0;
    const puente = l.props.brunnel === "bridge" || l.props.brunnel === "tunnel";
    for (const parte of l.partes) {
      for (let i = 1; i < parte.length; i++) {
        const c = recortar(parte[i - 1] as [number, number], parte[i] as [number, number], capa.extent);
        if (!c) continue;
        const a = aLngLat(z, x, y, c[0][0], c[0][1], capa.extent), b = aLngLat(z, x, y, c[1][0], c[1][1], capa.extent);
        if (a[0] === b[0] && a[1] === b[1]) continue;
        r.push({ a, b, sentido, puente, kmh });
      }
    }
  }
  return r;
}

/* ---------------- Red ---------------- */

const TOL = 1.6; // m: dos puntos más cerca que esto son el mismo nodo
const CELDA = 45; // m: rejilla para buscar cruces

/** Celda de una rejilla como número: con textos de llave, armar la red tardaba el triple. */
const llave = (x: number, y: number) => (x + 1_000_000) * 4_194_304 + (y + 1_000_000);

class Monticulo {
  private c: number[] = []; private p: number[] = [];
  get vacio() { return this.c.length === 0; }
  meter(v: number, prio: number) {
    const c = this.c, p = this.p; c.push(v); p.push(prio);
    let i = c.length - 1;
    while (i > 0) { const j = (i - 1) >> 1; if ((p[j] as number) <= prio) break; c[i] = c[j] as number; p[i] = p[j] as number; i = j; }
    c[i] = v; p[i] = prio;
  }
  sacar(): number {
    const c = this.c, p = this.p, top = c[0] as number, v = c.pop() as number, pr = p.pop() as number;
    if (c.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, pm = pr;
        if (l < c.length && (p[l] as number) < pm) { m = l; pm = p[l] as number; }
        if (r < c.length && (p[r] as number) < pm) m = r;
        if (m === i) break;
        c[i] = c[m] as number; p[i] = p[m] as number; i = m;
      }
      c[i] = v; p[i] = pr;
    }
    return top;
  }
}

export class Red {
  /** Nodos en metros locales. */
  private nx: number[] = []; private ny: number[] = [];
  private ady: { a: number; s: number }[][] = [];
  /** Aristas no dirigidas para ubicar paradas: [u, v, sentido] (sentido 1 = solo u→v). */
  private aristas: [number, number, -1 | 0 | 1, number][] = [];
  private hash = new Map<number, number[]>();
  private rejA = new Map<number, number[]>();
  private readonly lng0: number; private readonly lat0: number; private readonly kx: number; private readonly ky = 110540;

  constructor(segmentos: readonly Segmento[], origen: LngLat) {
    this.lng0 = origen[0]; this.lat0 = origen[1]; this.kx = 111320 * Math.cos((origen[1] * Math.PI) / 180);
    this.armar(segmentos);
  }

  get nodos() { return this.nx.length; }

  private m(p: LngLat): [number, number] { return [(p[0] - this.lng0) * this.kx, (p[1] - this.lat0) * this.ky]; }
  private g(x: number, y: number): LngLat { return [this.lng0 + x / this.kx, this.lat0 + y / this.ky]; }

  private nodo(x: number, y: number): number {
    const cx = Math.floor(x / TOL), cy = Math.floor(y / TOL);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const l = this.hash.get(llave(cx + i, cy + j));
      if (l) for (const n of l) if (Math.hypot((this.nx[n] as number) - x, (this.ny[n] as number) - y) <= TOL) return n;
    }
    const id = this.nx.length; this.nx.push(x); this.ny.push(y); this.ady.push([]);
    const k = llave(cx, cy); const l = this.hash.get(k); if (l) l.push(id); else this.hash.set(k, [id]);
    return id;
  }

  private armar(segs: readonly Segmento[]) {
    const N = segs.length;
    const ax = new Float64Array(N), ay = new Float64Array(N), bx = new Float64Array(N), by = new Float64Array(N);
    for (let i = 0; i < N; i++) { const s = segs[i] as Segmento; const a = this.m(s.a), b = this.m(s.b); ax[i] = a[0]; ay[i] = a[1]; bx[i] = b[0]; by[i] = b[1]; }
    // Rejilla de segmentos para encontrar cruces y uniones en T.
    const rej = new Map<number, number[]>();
    for (let i = 0; i < N; i++) {
      const x0 = Math.floor((Math.min(ax[i] as number, bx[i] as number) - TOL) / CELDA), x1 = Math.floor((Math.max(ax[i] as number, bx[i] as number) + TOL) / CELDA);
      const y0 = Math.floor((Math.min(ay[i] as number, by[i] as number) - TOL) / CELDA), y1 = Math.floor((Math.max(ay[i] as number, by[i] as number) + TOL) / CELDA);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const k = llave(x, y); const l = rej.get(k); if (l) l.push(i); else rej.set(k, [i]); }
    }
    const cortes: number[][] = Array.from({ length: N }, () => [0, 1]);
    const visto = new Int32Array(N).fill(-1);
    for (const lista of rej.values()) {
      for (let p = 0; p < lista.length; p++) {
        const i = lista[p] as number;
        for (let q = p + 1; q < lista.length; q++) {
          const j = lista[q] as number;
          if (visto[j] === i) continue; // el par ya se revisó en otra celda
          visto[j] = i;
          const si = segs[i] as Segmento, sj = segs[j] as Segmento;
          const rx = (bx[i] as number) - (ax[i] as number), ry = (by[i] as number) - (ay[i] as number);
          const sx = (bx[j] as number) - (ax[j] as number), sy = (by[j] as number) - (ay[j] as number);
          const den = rx * sy - ry * sx;
          const li = Math.hypot(rx, ry) || 1, lj = Math.hypot(sx, sy) || 1;
          if (Math.abs(den) > 1e-9 && si.puente === sj.puente) {
            const qx = (ax[j] as number) - (ax[i] as number), qy = (ay[j] as number) - (ay[i] as number);
            const t = (qx * sy - qy * sx) / den, u = (qx * ry - qy * rx) / den;
            const ei = TOL / li, ej = TOL / lj;
            if (t > -ei && t < 1 + ei && u > -ej && u < 1 + ej) {
              (cortes[i] as number[]).push(Math.min(1, Math.max(0, t)));
              (cortes[j] as number[]).push(Math.min(1, Math.max(0, u)));
              continue;
            }
          }
          // Unión en T casi tocando (extremo de uno a menos de TOL del otro), también entre puente y calle.
          const t1 = proy(ax[j] as number, ay[j] as number, ax[i] as number, ay[i] as number, rx, ry), t2 = proy(bx[j] as number, by[j] as number, ax[i] as number, ay[i] as number, rx, ry);
          if (t1 !== null) (cortes[i] as number[]).push(t1);
          if (t2 !== null) (cortes[i] as number[]).push(t2);
          const u1 = proy(ax[i] as number, ay[i] as number, ax[j] as number, ay[j] as number, sx, sy), u2 = proy(bx[i] as number, by[i] as number, ax[j] as number, ay[j] as number, sx, sy);
          if (u1 !== null) (cortes[j] as number[]).push(u1);
          if (u2 !== null) (cortes[j] as number[]).push(u2);
        }
      }
    }
    for (let i = 0; i < N; i++) {
      const s = segs[i] as Segmento;
      const ts = [...new Set((cortes[i] as number[]).map((t) => Math.round(t * 1e6) / 1e6))].sort((a, b) => a - b);
      let prev = -1;
      for (const t of ts) {
        const x = (ax[i] as number) + t * ((bx[i] as number) - (ax[i] as number)), y = (ay[i] as number) + t * ((by[i] as number) - (ay[i] as number));
        const n = this.nodo(x, y);
        if (prev >= 0 && n !== prev) this.unir(prev, n, s.sentido, s.kmh);
        prev = n;
      }
    }
  }

  private unir(u: number, v: number, sentido: -1 | 0 | 1, kmh: number) {
    const metros = Math.hypot((this.nx[u] as number) - (this.nx[v] as number), (this.ny[u] as number) - (this.ny[v] as number));
    const seg = metros / (kmh / 3.6);
    if (sentido >= 0) (this.ady[u] as { a: number; s: number }[]).push({ a: v, s: seg });
    if (sentido <= 0) (this.ady[v] as { a: number; s: number }[]).push({ a: u, s: seg });
    const k = this.aristas.length;
    this.aristas.push([u, v, sentido, kmh]);
    const x0 = Math.floor(Math.min(this.nx[u] as number, this.nx[v] as number) / CELDA), x1 = Math.floor(Math.max(this.nx[u] as number, this.nx[v] as number) / CELDA);
    const y0 = Math.floor(Math.min(this.ny[u] as number, this.ny[v] as number) / CELDA), y1 = Math.floor(Math.max(this.ny[u] as number, this.ny[v] as number) / CELDA);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const c = llave(x, y); const l = this.rejA.get(c); if (l) l.push(k); else this.rejA.set(c, [k]); }
  }

  /** Arista más cercana a un punto (hasta `radio` m) y la proyección sobre ella. */
  private cercana(x: number, y: number, radio = 350): { k: number; t: number; d: number } | null {
    let mejor = null as { k: number; t: number; d: number } | null;
    const cx = Math.floor(x / CELDA), cy = Math.floor(y / CELDA), r = Math.ceil(radio / CELDA);
    for (let anillo = 0; anillo <= r; anillo++) {
      for (let i = -anillo; i <= anillo; i++) for (let j = -anillo; j <= anillo; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== anillo) continue;
        const l = this.rejA.get(llave(cx + i, cy + j));
        if (!l) continue;
        for (const k of l) {
          const [u, v] = this.aristas[k] as [number, number, number, number];
          const ux = this.nx[u] as number, uy = this.ny[u] as number, vx = (this.nx[v] as number) - ux, vy = (this.ny[v] as number) - uy;
          const L2 = vx * vx + vy * vy || 1;
          const t = Math.max(0, Math.min(1, ((x - ux) * vx + (y - uy) * vy) / L2));
          const d = Math.hypot(ux + t * vx - x, uy + t * vy - y);
          if (!mejor || d < mejor.d) mejor = { k, t, d };
        }
      }
      if (mejor && mejor.d < anillo * CELDA) break;
    }
    return mejor && mejor.d <= radio ? mejor : null;
  }

  /** Camino más rápido entre dos puntos. null si alguno queda lejos de la red o no hay camino. */
  ruta(desde: LngLat, hasta: LngLat): { coords: LngLat[]; metros: number } | null {
    const [x0, y0] = this.m(desde), [x1, y1] = this.m(hasta);
    const a = this.cercana(x0, y0), b = this.cercana(x1, y1);
    if (!a || !b) return null;
    // Nodos virtuales sobre las aristas donde caen las paradas.
    const extra = new Map<number, { a: number; s: number }[]>();
    const base = this.nx.length;
    const px: number[] = [], py: number[] = [];
    const virtual = (h: { k: number; t: number }, idx: number, salida: boolean) => {
      const [u, v, sentido, kmh] = this.aristas[h.k] as [number, number, -1 | 0 | 1, number];
      const ux = this.nx[u] as number, uy = this.ny[u] as number, vx = this.nx[v] as number, vy = this.ny[v] as number;
      const x = ux + h.t * (vx - ux), y = uy + h.t * (vy - uy); px[idx] = x; py[idx] = y;
      const w = base + idx, vel = kmh / 3.6;
      const su = Math.hypot(x - ux, y - uy) / vel, sv = Math.hypot(x - vx, y - vy) / vel;
      const add = (de: number, a2: number, s: number) => { const l = extra.get(de); if (l) l.push({ a: a2, s }); else extra.set(de, [{ a: a2, s }]); };
      if (salida) { if (sentido >= 0) add(w, v, sv); if (sentido <= 0) add(w, u, su); }
      else { if (sentido >= 0) add(u, w, su); if (sentido <= 0) add(v, w, sv); }
    };
    virtual(a, 0, true); virtual(b, 1, false);
    const ini = base, fin = base + 1;
    if (a.k === b.k) {
      // Misma calle: directo si el sentido lo permite.
      const [, , sentido] = this.aristas[a.k] as [number, number, -1 | 0 | 1, number];
      if (sentido === 0 || (sentido === 1 && b.t >= a.t) || (sentido === -1 && b.t <= a.t)) {
        const [u, v, , kmh] = this.aristas[a.k] as [number, number, number, number];
        const largo = Math.hypot((this.nx[u] as number) - (this.nx[v] as number), (this.ny[u] as number) - (this.ny[v] as number));
        const s = (Math.abs(b.t - a.t) * largo) / (kmh / 3.6);
        const l = extra.get(ini); if (l) l.push({ a: fin, s }); else extra.set(ini, [{ a: fin, s }]);
      }
    }
    const X = (n: number) => (n >= base ? px[n - base] as number : this.nx[n] as number);
    const Y = (n: number) => (n >= base ? py[n - base] as number : this.ny[n] as number);
    const dist = new Map<number, number>(), prev = new Map<number, number>();
    const h = (n: number) => Math.hypot(X(n) - x1, Y(n) - y1) / VMAX;
    const cola = new Monticulo();
    dist.set(ini, 0); cola.meter(ini, h(ini));
    const cerrado = new Set<number>();
    let pasos = 0;
    while (!cola.vacio) {
      const n = cola.sacar();
      if (n === fin) break;
      if (cerrado.has(n)) continue;
      cerrado.add(n);
      if (++pasos > 400000) return null;
      const dn = dist.get(n) as number;
      const vecinos = n < base ? (this.ady[n] as { a: number; s: number }[]) : [];
      const mas = extra.get(n);
      for (const lista of mas ? [vecinos, mas] : [vecinos]) {
        for (const e of lista) {
          const nd = dn + e.s;
          if (nd < (dist.get(e.a) ?? Infinity)) { dist.set(e.a, nd); prev.set(e.a, n); cola.meter(e.a, nd + h(e.a)); }
        }
      }
    }
    if (!dist.has(fin)) return null;
    const camino: LngLat[] = [];
    let metros = 0;
    for (let n: number | undefined = fin; n !== undefined; n = prev.get(n)) {
      const p = prev.get(n);
      if (p !== undefined) metros += Math.hypot(X(n) - X(p), Y(n) - Y(p));
      camino.push(this.g(X(n), Y(n)));
    }
    camino.reverse();
    return { coords: [desde, ...camino, hasta], metros: metros + a.d + b.d };
  }
}

function proy(px: number, py: number, ax: number, ay: number, rx: number, ry: number): number | null {
  const L2 = rx * rx + ry * ry;
  if (L2 === 0) return null;
  const t = ((px - ax) * rx + (py - ay) * ry) / L2;
  if (t <= 0 || t >= 1) return null;
  const d = Math.hypot(ax + t * rx - px, ay + t * ry - py);
  return d <= TOL ? t : null;
}

/* ---------------- Trazado ---------------- */

export function metrosEntre(a: LngLat, b: LngLat): number {
  const R = 6371000, t = Math.PI / 180, dl = (b[1] - a[1]) * t, dg = (b[0] - a[0]) * t;
  const x = Math.sin(dl / 2) ** 2 + Math.cos(a[1] * t) * Math.cos(b[1] * t) * Math.sin(dg / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** Trazo de puras rectas (respaldo cuando no hay red). */
export function trazoRecto(puntos: readonly LngLat[]): Trazo {
  const tramos: Tramo[] = [];
  for (let i = 1; i < puntos.length; i++) {
    const a = puntos[i - 1] as LngLat, b = puntos[i] as LngLat;
    tramos.push({ coords: [a, b], porCalle: false, metros: metrosEntre(a, b) });
  }
  return unir(tramos);
}

function unir(tramos: Tramo[]): Trazo {
  const coords: LngLat[] = [];
  for (const t of tramos) coords.push(...(coords.length ? t.coords.slice(1) : t.coords));
  return { coords, tramos, metros: tramos.reduce((s, t) => s + t.metros, 0), porCalle: tramos.length > 0 && tramos.every((t) => t.porCalle) };
}

type Bajar = (url: string) => Promise<ArrayBuffer>;
const bajarWeb: Bajar = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); });

let plantilla: Promise<string> | null = null;
function plantillaTeselas(bajar: (u: string) => Promise<unknown>): Promise<string> {
  plantilla ??= (bajar(TESELAS_OFM) as Promise<{ tiles?: string[] }>).then((j) => {
    const t = j.tiles?.[0];
    if (!t) throw new Error("sin teselas");
    return t;
  }).catch((e: unknown) => { plantilla = null; throw e; });
  return plantilla;
}

const memoria = new Map<string, Promise<Trazo>>();
/** Con repartidores moviéndose cada aviso del GPS es una clave nueva: sin tope, la memoria crecería todo el turno. */
const MAX_MEMORIA = 400;
const teselas = new Map<string, Promise<Segmento[]>>();

export interface OpcionesTrazo {
  bajar?: Bajar;
  bajarJson?: (u: string) => Promise<unknown>;
  /** Cede el hilo entre teselas para no trabar la animación del mapa. */
  ceder?: () => Promise<void>;
}

/**
 * Ruta por calle que pasa por los puntos en orden. Nunca falla: si la red no alcanza, regresa rectas marcadas
 * `porCalle: false`. El resultado se guarda en memoria por la secuencia de puntos.
 */
export function trazarRuta(puntos: readonly LngLat[], o: OpcionesTrazo = {}): Promise<Trazo> {
  if (puntos.length < 2) return Promise.resolve(unir([]));
  const clave = puntos.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(";");
  const ya = memoria.get(clave);
  if (ya) return ya;
  const p = calcular(puntos, o).catch(() => trazoRecto(puntos));
  memoria.set(clave, p);
  if (memoria.size > MAX_MEMORIA) memoria.delete(memoria.keys().next().value as string);
  // Sin calles (red caída) no se guarda: el siguiente intento puede salir bien.
  void p.then((t) => { if (!t.porCalle) memoria.delete(clave); });
  return p;
}

/* ---------------- Redes ya armadas ---------------- */

interface Zona { z: number; x0: number; x1: number; y0: number; y1: number; red: Red }
/** Armar la red es lo caro (cruces de miles de calles); buscar un camino en ella es barato. Se guardan las últimas zonas. */
const zonas: Zona[] = [];
const MAX_ZONAS = 3;
/** Hasta este tamaño la zona nueva se une con la anterior, para que toda la ciudad termine en una sola red. */
const TESELAS_UNION = 30;
/** Una red a la vez: treinta recorridos pedidos juntos no arman treinta veces la misma. */
let turno: Promise<unknown> = Promise.resolve();

async function redDeCaja(caja: [number, number, number, number], z: number, bajar: Bajar, bajarJson: (u: string) => Promise<unknown>, ceder?: () => Promise<void>): Promise<Red | null> {
  let [x0, y0] = teselaDe(caja[0], caja[3], z), [x1, y1] = teselaDe(caja[2], caja[1], z);
  const dentro = zonas.find((r) => r.z === z && r.x0 <= x0 && r.x1 >= x1 && r.y0 <= y0 && r.y1 >= y1);
  if (dentro) return dentro.red;
  const vecina = zonas.find((r) => r.z === z && (Math.max(r.x1, x1) - Math.min(r.x0, x0) + 1) * (Math.max(r.y1, y1) - Math.min(r.y0, y0) + 1) <= TESELAS_UNION);
  if (vecina) { x0 = Math.min(x0, vecina.x0); x1 = Math.max(x1, vecina.x1); y0 = Math.min(y0, vecina.y0); y1 = Math.max(y1, vecina.y1); }
  const url = await plantillaTeselas(bajarJson);
  let completa = true;
  const pedidas: Promise<Segmento[]>[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
    const k = `${z}/${x}/${y}`;
    let pr = teselas.get(k);
    if (!pr) {
      pr = bajar(url.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)))
        .then((buf) => { const c = leerTesela(buf, ["transportation"])[0]; return c ? segmentosDeCapa(c, z, x, y) : []; });
      teselas.set(k, pr);
      pr.catch(() => teselas.delete(k));
    }
    pedidas.push(pr.catch(() => { completa = false; return []; }));
  }
  const segs: Segmento[] = [];
  for (const p of pedidas) { for (const s of await p) segs.push(s); if (ceder) await ceder(); }
  if (!segs.length) return null;
  const red = new Red(segs, [(caja[0] + caja[2]) / 2, (caja[1] + caja[3]) / 2]);
  // Con teselas faltantes la red sirve para este camino, pero no se guarda: el siguiente las vuelve a pedir.
  if (completa) {
    if (vecina) zonas.splice(zonas.indexOf(vecina), 1);
    zonas.unshift({ z, x0, x1, y0, y1, red });
    zonas.length = Math.min(zonas.length, MAX_ZONAS);
  }
  return red;
}

/** Arma de una vez la red que cubre todos los puntos, para que los recorridos que siguen salgan al momento. No falla. */
export function prepararZona(puntos: readonly LngLat[]): void {
  if (puntos.length === 0) return;
  const caja = cajaConMargen(puntos, 900);
  if (cuantasTeselas(caja, ZOOM_CALLES) > TESELAS_UNION) return;
  turno = turno.then(() => redDeCaja(caja, ZOOM_CALLES, bajarWeb, (u) => fetch(u).then((r) => r.json() as Promise<unknown>))).catch(() => undefined);
}

async function calcular(puntos: readonly LngLat[], o: OpcionesTrazo): Promise<Trazo> {
  const bajar = o.bajar ?? bajarWeb;
  const bajarJson = o.bajarJson ?? ((u: string) => fetch(u).then((r) => r.json() as Promise<unknown>));
  const caja = cajaConMargen(puntos, 900);
  // Zoom 14 tiene todas las calles; en rutas largas se baja a 13 o 12 (sin calles de servicio) para no bajar de más.
  const z = [ZOOM_CALLES, ZOOM_CALLES - 1, ZOOM_CALLES - 2].find((n) => cuantasTeselas(caja, n) <= MAX_TESELAS);
  if (z === undefined) return trazoRecto(puntos);
  const pedida = turno.then(() => redDeCaja(caja, z, bajar, bajarJson, o.ceder));
  turno = pedida.catch(() => undefined);
  const red = await pedida;
  if (!red) return trazoRecto(puntos);
  if (o.ceder) await o.ceder();
  const tramos: Tramo[] = [];
  for (let i = 1; i < puntos.length; i++) {
    const a = puntos[i - 1] as LngLat, b = puntos[i] as LngLat;
    const r = red.ruta(a, b);
    // Si el camino por calle es absurdo (más de 4 veces la recta y más de 3 km extra), se prefiere la recta marcada.
    const recta = metrosEntre(a, b);
    tramos.push(r && !(r.metros > recta * 4 && r.metros - recta > 3000) ? { coords: r.coords, porCalle: true, metros: r.metros } : { coords: [a, b], porCalle: false, metros: recta });
    if (o.ceder && i % 4 === 0) await o.ceder();
  }
  return unir(tramos);
}
