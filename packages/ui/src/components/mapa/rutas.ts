// Recorridos vivos, aparte del mapa: la lista y la tarjeta muestran la misma distancia por calle aunque el mapa no cargue. Cada aviso del
// GPS avanza sobre la ruta ya trazada; solo si el repartidor se sale de ella se busca otra. No importa maplibre.
import * as React from "react";
import { metrosEntre, type LngLat, type Trazo } from "./calles.ts";
import { medir, proyectar, velocidadReciente, type Muestra, type Trayecto } from "./movimiento.ts";
import { anticipar, trazar } from "./trazador.ts";

export { segundosParaLlegar } from "./movimiento.ts";

export interface Coordenadas { readonly lat: number; readonly lng: number }
export interface LineaMapa {
  readonly id: string;
  readonly desde: Coordenadas;
  readonly hasta: Coordenadas;
  /** Paradas intermedias, en orden. */
  readonly via?: readonly Coordenadas[];
  /** Punto (repartidor) que recorre la línea: lo que va dejando atrás se apaga. */
  readonly sigueA?: string;
  /** Otros puntos del mapa que son de esta línea (sus pedidos): señalar uno la enciende. */
  readonly toca?: readonly string[];
  /** Hora (ms) de la posición `desde`. */
  readonly desdeMs?: number | null;
}

export interface RutaViva {
  readonly id: string;
  readonly trayecto: Trayecto;
  /** Pedazos por calle o rectos (sin red), en metros del trayecto. */
  readonly partes: readonly { readonly desde: number; readonly hasta: number; readonly porCalle: boolean }[];
  /** Metros del trayecto donde cae cada parada. */
  readonly paradas: readonly number[];
  readonly porCalle: boolean;
  /** Avance de la última posición real. */
  readonly avance: number;
  /** Aviso del GPS al que corresponde `avance`. */
  readonly ping: string;
  /** Velocidad vista en los últimos minutos; null si no alcanza el dato. */
  readonly velocidadMps: number | null;
}

/** Más lejos que esto de la ruta, el repartidor tomó otro camino. */
export const DESVIO_M = 45;
/** Hasta aquí la posición del GPS se dibuja sobre la calle y no en la banqueta. */
export const PEGAR_A_CALLE_M = 30;

export const pingDe = (p: Coordenadas, ms?: number | null) => `${typeof ms === "number" && Number.isFinite(ms) ? ms : ""}|${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
const par = (c: Coordenadas): LngLat => [c.lng, c.lat];
const metaDe = (l: LineaMapa) => [...(l.via ?? []), l.hasta].map((c) => `${c.lat.toFixed(5)},${c.lng.toFixed(5)}`).join(";");

/** Metros que faltan desde la última posición real hasta cada parada. */
export function metrosRestantes(r: RutaViva): number[] {
  return r.paradas.map((m) => Math.max(0, m - r.avance));
}

/** Trazo de calles -> ruta. La salida se pega a la calle si el GPS cayó a unos metros de ella. */
export function rutaDeTrazo(id: string, trazo: Trazo, ping: string, velocidadMps: number | null = null): RutaViva {
  const coords: LngLat[] = [];
  const partes: { desde: number; hasta: number; porCalle: boolean }[] = [];
  const paradas: number[] = [];
  let total = 0;
  trazo.tramos.forEach((tr, i) => {
    let c = tr.coords;
    if (i === 0 && tr.porCalle && c.length > 2 && metrosEntre(c[0] as LngLat, c[1] as LngLat) <= PEGAR_A_CALLE_M) c = c.slice(1);
    const largo = medir(c).metros;
    coords.push(...c);
    partes.push({ desde: total, hasta: total + largo, porCalle: tr.porCalle });
    total += largo;
    paradas.push(total);
  });
  return { id, trayecto: medir(coords), partes, paradas, porCalle: trazo.porCalle, avance: 0, ping, velocidadMps };
}

interface Estado {
  meta: string;
  ruta: RutaViva | null;
  muestras: Muestra[];
  recorrido: number;
  ultimo: LngLat;
  ping: string;
  pidiendo: string | null;
}

/** Pasa un aviso nuevo por la ruta que ya se tenía. `falta` = hay que buscar otro camino. */
export function avanzar(e: Estado | undefined, l: LineaMapa): { readonly estado: Estado; readonly falta: boolean } {
  const meta = metaDe(l), ping = pingDe(l.desde, l.desdeMs), p = par(l.desde);
  const ms = typeof l.desdeMs === "number" && Number.isFinite(l.desdeMs) ? l.desdeMs : null;
  if (!e) return { estado: { meta, ruta: null, muestras: ms === null ? [] : [{ atMs: ms, metros: 0 }], recorrido: 0, ultimo: p, ping, pidiendo: null }, falta: true };
  if (e.ping === ping && e.meta === meta) return { estado: e, falta: e.ruta === null };
  const enRuta = e.ruta && e.meta === meta ? proyectar(e.ruta.trayecto, p, Math.max(0, e.ruta.avance - 60)) : null;
  const sigue = enRuta !== null && enRuta.distancia <= DESVIO_M;
  // Lo recorrido para la velocidad: sobre la ruta si va en ella; si no, la recta (nunca exagera).
  const paso = e.ping === ping ? 0 : sigue && e.ruta ? Math.max(0, enRuta.metros - e.ruta.avance) : metrosEntre(e.ultimo, p);
  const recorrido = e.recorrido + paso;
  const muestras = ms === null || (e.muestras.at(-1)?.atMs ?? -Infinity) >= ms ? e.muestras : [...e.muestras.slice(-40), { atMs: ms, metros: recorrido }];
  const velocidadMps = velocidadReciente(muestras);
  const estado: Estado = { ...e, meta, muestras, recorrido, ultimo: p, ping };
  if (sigue && e.ruta) return { estado: { ...estado, ruta: { ...e.ruta, avance: Math.max(e.ruta.avance, enRuta.metros), ping, velocidadMps } }, falta: !e.ruta.porCalle };
  // Con otra meta la ruta vieja ya no sirve; con la misma se conserva mientras llega la nueva.
  return { estado: { ...estado, ruta: e.meta === meta ? e.ruta : null }, falta: true };
}

const SIN_RUTAS: ReadonlyMap<string, RutaViva> = new Map();

/** Rutas de unas líneas, por id. Mientras una se busca, no está en el mapa (o sigue la anterior). */
export function useRutas(lineas: readonly LineaMapa[], pedir: (puntos: readonly LngLat[]) => Promise<Trazo> = trazar): ReadonlyMap<string, RutaViva> {
  const libro = React.useRef(new Map<string, Estado>());
  const [version, setVersion] = React.useState(0);
  const montado = React.useRef(true);
  React.useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);

  const { rutas, faltan } = React.useMemo(() => {
    const vistos = new Set<string>();
    const rutas = new Map<string, RutaViva>();
    const faltan: LineaMapa[] = [];
    for (const l of lineas) {
      vistos.add(l.id);
      const { estado, falta } = avanzar(libro.current.get(l.id), l);
      libro.current.set(l.id, estado);
      if (estado.ruta) rutas.set(l.id, estado.ruta);
      if (falta) faltan.push(l);
    }
    for (const id of libro.current.keys()) if (!vistos.has(id)) libro.current.delete(id);
    return { rutas: rutas.size > 0 ? rutas : SIN_RUTAS, faltan };
    // `version` avisa que llegó un trazo al libro.
  }, [lineas, version]);

  React.useEffect(() => {
    if (faltan.length > 1 && pedir === trazar) anticipar(faltan.flatMap((l) => [l.desde, ...(l.via ?? []), l.hasta].map(par)));
    for (const l of faltan) {
      const e = libro.current.get(l.id);
      const clave = `${pingDe(l.desde, l.desdeMs)}>${metaDe(l)}`;
      if (!e || e.pidiendo === clave) continue;
      e.pidiendo = clave;
      void pedir([par(l.desde), ...(l.via ?? []).map(par), par(l.hasta)]).then((trazo) => {
        const hoy = libro.current.get(l.id);
        // Solo vale para la misma meta; si entre tanto llegó otro aviso, `avanzar` lo ubica sobre este trazo.
        if (!montado.current || !hoy || hoy.meta !== metaDe(l) || trazo.tramos.length === 0) return;
        const ruta = rutaDeTrazo(l.id, trazo, pingDe(l.desde, l.desdeMs), velocidadReciente(hoy.muestras));
        const lugar = proyectar(ruta.trayecto, hoy.ultimo);
        const alDia = hoy.ping === ruta.ping || lugar.distancia <= DESVIO_M;
        libro.current.set(l.id, { ...hoy, ruta: alDia ? { ...ruta, avance: hoy.ping === ruta.ping ? 0 : lugar.metros, ping: hoy.ping } : hoy.ruta });
        setVersion((n) => n + 1);
      });
    }
  }, [faltan, pedir]);

  return rutas;
}
