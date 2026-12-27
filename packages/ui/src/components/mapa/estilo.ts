// Estilo propio del mapa: calles blancas sobre un piso azul muy claro, agua y parques apagados, nombres de calles legibles y sin
// comercios que compitan con los pedidos. Datos de OpenStreetMap (teselas de OpenFreeMap, esquema OpenMapTiles). Todos los colores salen de
// los tokens de Atiende: `mezcla` combina dos de ellos.
import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";
import { TESELAS_OFM } from "./calles.ts";

type RGB = [number, number, number];

function aRgb(hsl: string): RGB {
  const m = /(-?[\d.]+),?\s+([\d.]+)%,?\s+([\d.]+)%/.exec(hsl);
  if (!m) return [0, 0, 0];
  const h = Number(m[1]), s = Number(m[2]) / 100, l = Number(m[3]) / 100;
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

/** Mezcla de dos tokens: k = 0 es el primero, k = 1 el segundo. */
export function mezcla(token: (n: string) => string, a: string, b: string, k: number): string {
  const x = aRgb(token(a)), y = aRgb(token(b));
  return `rgb(${x.map((v, i) => Math.round(v + ((y[i] as number) - v) * k)).join(", ")})`;
}

const FUENTE = "openmaptiles";
const ancho = (...pares: number[]): ExpressionSpecification => ["interpolate", ["exponential", 1.5], ["zoom"], ...pares] as unknown as ExpressionSpecification;
const clase = (...c: string[]): ExpressionSpecification => ["match", ["get", "class"], c, true, false] as unknown as ExpressionSpecification;
const NOMBRE: ExpressionSpecification = ["coalesce", ["get", "name:es"], ["get", "name:latin"], ["get", "name"]] as unknown as ExpressionSpecification;

export function estiloAtiende(token: (n: string) => string, oscuro: boolean): StyleSpecification {
  const m = (a: string, b: string, k: number) => mezcla(token, a, b, k);
  const c = oscuro
    ? {
        piso: m("--foreground", "--marino", 0.12), zona: m("--foreground", "--marino", 0.3), parque: m("--foreground", "--success", 0.3), agua: m("--foreground", "--primary-ink", 0.6),
        edificio: m("--foreground", "--input", 0.14), calle: m("--foreground", "--input", 0.36), calleBorde: m("--foreground", "--marino", 0.05), avenida: m("--foreground", "--input", 0.52),
        via: m("--foreground", "--chart-5", 0.55), viaBorde: m("--foreground", "--marino", 0.1), texto: m("--card", "--input", 0.3), textoFuerte: token("--card"), halo: m("--foreground", "--marino", 0.12), limite: m("--foreground", "--input", 0.6),
      }
    : {
        piso: m("--muted", "--input", 0.05), zona: m("--muted", "--input", 0.1), parque: m("--success-tint", "--success", 0.1), agua: m("--chart-4", "--chart-2", 0.15),
        edificio: m("--muted", "--input", 0.17), calle: token("--card"), calleBorde: m("--border-strong", "--input", 0.12), avenida: token("--card"),
        via: m("--chart-6", "--chart-4", 0.4), viaBorde: m("--chart-4", "--input", 0.4), texto: token("--foreground-2"), textoFuerte: token("--foreground"), halo: token("--card"), limite: token("--input"),
      };
  const calles: { id: string; clases: string[]; min: number; color: string; borde: string; w: number[] }[] = [
    { id: "servicio", clases: ["service", "track"], min: 15, color: c.calle, borde: c.calleBorde, w: [15, 1, 18, 7, 20, 18] },
    { id: "calle", clases: ["minor", "tertiary"], min: 12.5, color: c.calle, borde: c.calleBorde, w: [12.5, 0.4, 13.5, 1.2, 14.5, 3.4, 16, 9, 18, 22, 20, 54] },
    { id: "avenida", clases: ["secondary", "primary"], min: 9, color: c.avenida, borde: c.calleBorde, w: [9, 0.8, 12, 2.4, 14, 5.5, 16, 14, 18, 30, 20, 72] },
    { id: "via", clases: ["trunk", "motorway"], min: 6, color: c.via, borde: c.viaBorde, w: [6, 0.8, 10, 2.2, 14, 6.5, 16, 16, 18, 34, 20, 80] },
  ];
  const mas = (w: number[], extra: number) => w.map((v, i) => (i % 2 === 0 ? v : v + extra));
  const linea = (id: string, k: (typeof calles)[number], borde: boolean): LayerSpecification => ({
    id,
    type: "line",
    source: FUENTE,
    "source-layer": "transportation",
    minzoom: k.min,
    filter: ["all", ["match", ["geometry-type"], ["LineString", "MultiLineString"], true, false], clase(...k.clases)] as never,
    layout: { "line-cap": borde ? "butt" : "round", "line-join": "round" },
    paint: { "line-color": borde ? k.borde : k.color, "line-width": ancho(...(borde ? mas(k.w, 1.6) : k.w)), ...(k.id === "calle" ? { "line-opacity": ["interpolate", ["linear"], ["zoom"], 12.5, 0, 14, 1] as never } : {}) },
  });
  const relleno = (id: string, capa: string, color: string, filtro?: ExpressionSpecification, opacidad = 1): LayerSpecification => ({
    id, type: "fill", source: FUENTE, "source-layer": capa, ...(filtro ? { filter: filtro as never } : {}), paint: { "fill-color": color, "fill-opacity": opacidad },
  });
  const texto = (color = c.texto, halo = 1.6) => ({ "text-color": color, "text-halo-color": c.halo, "text-halo-width": halo });
  return {
    version: 8,
    name: oscuro ? "Atiende oscuro" : "Atiende claro",
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: { [FUENTE]: { type: "vector", url: TESELAS_OFM } },
    sky: { "sky-color": c.agua, "horizon-color": c.piso, "fog-color": c.piso, "sky-horizon-blend": 0.6, "horizon-fog-blend": 0.6, "fog-ground-blend": 0.8, "atmosphere-blend": 0 },
    light: { anchor: "viewport", position: [1.4, 200, 35], intensity: oscuro ? 0.25 : 0.32 },
    layers: [
      { id: "piso", type: "background", paint: { "background-color": c.piso } },
      relleno("zona", "landuse", c.zona, clase("school", "university", "college", "hospital", "industrial", "commercial", "retail", "stadium"), 0.55),
      relleno("verde", "landcover", c.parque, clase("grass", "wood", "farmland", "wetland"), 0.75),
      relleno("parque", "park", c.parque, undefined, 0.75),
      relleno("agua", "water", c.agua),
      { id: "rio", type: "line", source: FUENTE, "source-layer": "waterway", paint: { "line-color": c.agua, "line-width": ancho(10, 0.6, 16, 4) } },
      { id: "andador", type: "line", source: FUENTE, "source-layer": "transportation", minzoom: 15, filter: clase("path", "pedestrian") as never, paint: { "line-color": c.calleBorde, "line-width": 1.2, "line-dasharray": [2, 1.6] } },
      ...calles.map((k) => linea(`${k.id}-borde`, k, true)),
      ...calles.map((k) => linea(k.id, k, false)),
      { id: "edificio", type: "fill", source: FUENTE, "source-layer": "building", minzoom: 14.5, paint: { "fill-color": c.edificio, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 14.5, 0, 15.2, 0.9] as never } },
      { id: "limite", type: "line", source: FUENTE, "source-layer": "boundary", filter: ["<=", ["get", "admin_level"], 4] as never, paint: { "line-color": c.limite, "line-width": 1, "line-dasharray": [3, 2], "line-opacity": 0.5 } },
      {
        id: "nombre-calle", type: "symbol", source: FUENTE, "source-layer": "transportation_name", minzoom: 14, filter: clase("minor", "service", "tertiary") as never,
        layout: { "symbol-placement": "line", "symbol-spacing": 260, "text-field": NOMBRE, "text-font": ["Noto Sans Regular"], "text-size": ["interpolate", ["linear"], ["zoom"], 14, 12, 17, 13.5, 19, 16] as never, "text-padding": 8, "text-max-angle": 30 },
        paint: texto(),
      },
      {
        id: "nombre-avenida", type: "symbol", source: FUENTE, "source-layer": "transportation_name", minzoom: 12, filter: clase("primary", "secondary", "trunk", "motorway") as never,
        layout: { "symbol-placement": "line", "symbol-spacing": 320, "text-field": NOMBRE, "text-font": ["Noto Sans Bold"], "text-size": ["interpolate", ["linear"], ["zoom"], 12, 12, 16, 13.5, 19, 17] as never, "text-padding": 10, "text-max-angle": 30 },
        paint: texto(),
      },
      {
        id: "parque-nombre", type: "symbol", source: FUENTE, "source-layer": "poi", minzoom: 15.5, filter: ["all", clase("park", "hospital", "college", "stadium"), ["<=", ["get", "rank"], 12]] as never,
        layout: { "text-field": NOMBRE, "text-font": ["Noto Sans Italic"], "text-size": 12, "text-max-width": 8, "text-padding": 12 },
        paint: { ...texto(), "text-opacity": 0.85 },
      },
      {
        id: "colonia", type: "symbol", source: FUENTE, "source-layer": "place", minzoom: 12, maxzoom: 16, filter: clase("suburb", "neighbourhood", "quarter", "hamlet", "village") as never,
        layout: { "text-field": NOMBRE, "text-font": ["Noto Sans Regular"], "text-size": ["interpolate", ["linear"], ["zoom"], 12, 12, 15, 13.5] as never, "text-max-width": 7, "text-letter-spacing": 0.04, "text-padding": 14 },
        paint: { ...texto(oscuro ? c.texto : token("--muted-foreground")), "text-opacity": ["interpolate", ["linear"], ["zoom"], 15, 1, 16, 0.4] as never },
      },
      {
        id: "ciudad", type: "symbol", source: FUENTE, "source-layer": "place", maxzoom: 12, filter: clase("city", "town") as never,
        layout: { "text-field": NOMBRE, "text-font": ["Noto Sans Bold"], "text-size": ["interpolate", ["linear"], ["zoom"], 6, 12, 12, 17] as never, "text-max-width": 8 },
        paint: texto(c.textoFuerte),
      },
    ],
  };
}

/** Color de los edificios en 3D, a juego con el piso. */
export const colorEdificio = (token: (n: string) => string, oscuro: boolean) => (oscuro ? mezcla(token, "--foreground", "--input", 0.24) : mezcla(token, "--card", "--input", 0.12));
