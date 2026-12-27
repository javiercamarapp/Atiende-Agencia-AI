// Cuentas del movimiento de los repartidores (puras, con prueba). Regla de honestidad: entre dos posiciones reales la moto recorre la
// calle durante el tiempo que pasó entre ellas y se detiene en la última conocida; nunca se adelanta a ella.
import { metrosEntre, type LngLat } from "./calles.ts";

export interface Trayecto { readonly coords: readonly LngLat[]; readonly acum: readonly number[]; readonly metros: number }

export function medir(coords: readonly LngLat[]): Trayecto {
  const limpias: LngLat[] = [];
  const acum: number[] = [];
  let total = 0;
  for (const c of coords) {
    const previa = limpias[limpias.length - 1];
    if (previa) {
      const d = metrosEntre(previa, c);
      if (d < 0.05) continue;
      total += d;
    }
    limpias.push(c);
    acum.push(total);
  }
  return { coords: limpias, acum, metros: total };
}

/** Índice del segmento donde cae una distancia (búsqueda binaria). */
function segmento(t: Trayecto, m: number): number {
  let a = 0, b = t.acum.length - 1;
  while (b - a > 1) {
    const c = (a + b) >> 1;
    if ((t.acum[c] as number) <= m) a = c;
    else b = c;
  }
  return a;
}

export function puntoEn(t: Trayecto, metros: number): LngLat {
  if (t.coords.length < 2) return t.coords[0] as LngLat;
  const m = Math.max(0, Math.min(t.metros, metros));
  const i = segmento(t, m);
  const a = t.coords[i] as LngLat, b = t.coords[i + 1] as LngLat, ma = t.acum[i] as number, mb = t.acum[i + 1] as number;
  const k = mb > ma ? (m - ma) / (mb - ma) : 0;
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}

/** Pedazo del trayecto entre dos distancias, con sus extremos exactos. */
export function rebanar(t: Trayecto, desde: number, hasta: number): LngLat[] {
  if (t.coords.length < 2) return [...t.coords];
  const a = Math.max(0, Math.min(t.metros, desde)), b = Math.max(a, Math.min(t.metros, hasta));
  const r: LngLat[] = [puntoEn(t, a)];
  for (let i = segmento(t, a) + 1; i < t.coords.length && (t.acum[i] as number) < b; i++) if ((t.acum[i] as number) > a) r.push(t.coords[i] as LngLat);
  r.push(puntoEn(t, b));
  return r;
}

/** Punto del trayecto más cercano: a cuántos metros del inicio cae y qué tan lejos queda. `desde` descarta lo ya recorrido. */
export function proyectar(t: Trayecto, p: LngLat, desde = 0): { readonly metros: number; readonly distancia: number } {
  if (t.coords.length < 2) return { metros: 0, distancia: t.coords[0] ? metrosEntre(t.coords[0], p) : Infinity };
  const kx = 111320 * Math.cos((p[1] * Math.PI) / 180), ky = 110540;
  let mejor = { metros: Math.max(0, desde), distancia: Infinity };
  for (let i = segmento(t, Math.max(0, desde)) + 1; i < t.coords.length; i++) {
    const a = t.coords[i - 1] as LngLat, b = t.coords[i] as LngLat;
    const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * ky, dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * ky;
    const l2 = dx * dx + dy * dy;
    const ma = t.acum[i - 1] as number, largo = (t.acum[i] as number) - ma;
    const minimo = Math.max(0, Math.min(1, (desde - ma) / (largo || 1)));
    const k = l2 > 0 ? Math.max(minimo, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    const distancia = Math.hypot(ax + k * dx, ay + k * dy);
    const metros = ma + k * largo;
    // Medio metro de ventaja al tramo anterior: una calle que se vuelve a pasar no adelanta el avance.
    if (distancia < mejor.distancia - 0.5) mejor = { metros, distancia };
  }
  return mejor;
}

/** Rumbo en grados, 0 = norte y en sentido horario. */
export function rumboEntre(a: LngLat, b: LngLat): number {
  const x = (b[0] - a[0]) * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180), y = b[1] - a[1];
  return normal((Math.atan2(x, y) * 180) / Math.PI);
}
export const normal = (g: number) => ((g % 360) + 360) % 360;
/** Giro más corto de `a` hacia `b`, de -180 a 180. */
export const giro = (a: number, b: number) => normal(b - a + 180) - 180;

/** Rumbo del trayecto: mira unos metros atrás y adelante, así la vuelta en la esquina se abre en vez de quebrarse. */
export function rumboEn(t: Trayecto, metros: number, atras = 4, adelante = 7): number | null {
  if (t.metros < 1) return null;
  const a = puntoEn(t, metros - atras), b = puntoEn(t, metros + adelante);
  return metrosEntre(a, b) < 0.5 ? null : rumboEntre(a, b);
}

/** Acercamiento suave que no depende de los cuadros por segundo. `tau` = tiempo en ms para cubrir 63 %. */
export const suavizar = (dt: number, tau: number) => 1 - Math.exp(-Math.max(0, dt) / tau);

/** Celda de la hoja de 36 rumbos y los grados que faltan por girar (de -5 a 5). */
export function celdaDeRumbo(rumbo: number, giroDelMapa: number): { readonly celda: number; readonly resto: number } {
  const g = normal(rumbo - giroDelMapa);
  const i = Math.round(g / 10);
  return { celda: i % 36, resto: g - i * 10 };
}

/** El GPS quieto baila unos metros: eso no es movimiento. Un avance lento sí se acumula, porque se compara con la última posición aceptada. */
export function esVibracion(antes: LngLat, despues: LngLat, precisionM: number | null | undefined, velocidadMps: number | null | undefined): boolean {
  if (typeof velocidadMps === "number" && velocidadMps >= 2) return false;
  return metrosEntre(antes, despues) < Math.max(12, Math.min(30, (precisionM ?? 0) * 0.7));
}

/** Tiempo del recorrido entre dos avisos: el que pasó entre ellos (un pelo más, para no llegar y esperar). null = hueco muy largo o salto imposible. */
export function duracionTramo(antesMs: number | null, despuesMs: number | null, metros: number): number | null {
  const paso = antesMs !== null && despuesMs !== null ? despuesMs - antesMs : 15_000;
  if (paso > 150_000 || metros > 4_000) return null;
  if (paso > 0 && metros / (paso / 1000) > 40) return null;
  return Math.max(1_000, Math.min(30_000, paso * 1.06));
}

export interface Muestra { readonly atMs: number; readonly metros: number }
/** Velocidad de los últimos minutos (con sus altos). null sin 30 s y 80 m de recorrido visto. */
export function velocidadReciente(muestras: readonly Muestra[], ventanaMs = 300_000): number | null {
  const fin = muestras[muestras.length - 1];
  if (!fin) return null;
  const inicio = muestras.find((m) => fin.atMs - m.atMs <= ventanaMs) as Muestra;
  const s = (fin.atMs - inicio.atMs) / 1000, d = fin.metros - inicio.metros;
  return s >= 30 && d >= 80 ? Math.min(25, d / s) : null;
}

/** Segundos para llegar, solo con distancia por calle y velocidad observada. null si falta cualquiera. */
export function segundosParaLlegar(metros: number, porCalle: boolean, velocidadMps: number | null): number | null {
  return porCalle && velocidadMps !== null && velocidadMps > 0.5 ? metros / velocidadMps : null;
}
