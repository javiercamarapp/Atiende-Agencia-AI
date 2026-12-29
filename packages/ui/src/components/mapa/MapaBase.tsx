// Motor comun de mapas (rediseño estilo Skipper, 14-dic-2026; spec sistema-visual.md §f). maplibre-gl con teselas de OpenFreeMap
// (gratis, sin llave; datos de OpenStreetMap) retocadas con los tokens de Atiende, y satelite de EOX Sentinel-2 cloudless 2016
// (CC-BY 4.0, atribucion visible). Ofrece 2D / 3D (edificios extruidos y camara inclinada), estilos Mapa / Claro / Oscuro / Satelite,
// controles flotantes de cristal, filtros en una linea, leyenda plegable, ficha al tocar, mapa de calor y repartidores que se deslizan
// a su nueva posicion. Como Skipper (15-dic-2026): marcadores con glifo por tipo, pedidos y clientes agrupados en cumulos
// (clusterRadius 46; tocar un cumulo acerca), y recorridos trazados POR CALLE con flechas de sentido (calles.ts, sin proveedor de
// ruteo: red armada de las mismas teselas de OpenFreeMap; si no hay red, el tramo se dibuja recto y punteado, nunca inventado).
// Se crea UNA vez: los datos cambian con setData. Carga perezosa (import dinamico): no pesa en la primera carga.
// El worker se sirve del mismo origen (RUTA_MOTOR_MAPA; CSP worker-src 'self'). Colores: SIEMPRE de los tokens (getComputedStyle),
// nunca literales. El mapa nunca es la unica forma de llegar a un dato: cada pantalla que lo usa conserva su lista.
import "maplibre-gl/dist/maplibre-gl.css";
import * as React from "react";
import type { GeoJSONSource, LayerSpecification, LngLatBoundsLike, Map as MapaML, StyleSpecification } from "maplibre-gl";
import { Maximize2, Minimize2, Minus, Scan } from "lucide-react";
import { Box, Compass, Layers, Locate, LocateFixed, Plus, X } from "../../iconos.ts";
import { CargandoLogo } from "../CargandoLogo";
import { EstadoError } from "../EstadoError";
import { useT } from "../../i18n/proveedor";
import { shell } from "../../i18n/mensajes/shell.ts";
import { colorEdificio, estiloAtiende } from "./estilo.ts";
import { Flota, type PuntoMoto } from "./flota.ts";
import { LADO_LUGAR, registrarIconos, registrarLugares } from "./iconos.ts";
import { imagenesDeLugar, type ImagenLugar, type NombreLugar } from "./imagenes.ts";
import { rebanar } from "./movimiento.ts";
import { pingDe, useRutas, type LineaMapa, type RutaViva } from "./rutas.ts";
import { trazar } from "./trazador.ts";

export type { LineaMapa, RutaViva } from "./rutas.ts";

export const RUTA_MOTOR_MAPA = "/mapa/maplibre-gl-worker.mjs";
/** «Mapa» (con comercios) y la base del satélite; «Claro» y «Oscuro» son el estilo propio (estilo.ts). */
export const URL_ESTILO_DETALLE = "https://tiles.openfreemap.org/styles/liberty";
export const SATELITE = {
  teselas: "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg",
  atribucion: '<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless (2016)</a> de EOX IT Services GmbH (datos Copernicus Sentinel 2016), CC BY 4.0',
} as const;
/** Centro de Merida (sin puntos ni sucursal con coordenadas). */
export const CENTRO_PREDETERMINADO: [number, number] = [-89.6237, 20.9674];
const ESPERA_MAXIMA_MS = 20_000;

export type BaseMapa = "mapa" | "claro" | "oscuro" | "satelite";
export type TipoPuntoMapa = "sucursal" | "pedido" | "repartidor" | "cliente";

export interface PuntoMapa {
  readonly id: string;
  readonly tipo: TipoPuntoMapa;
  readonly lat: number;
  readonly lng: number;
  readonly titulo: string;
  readonly detalle?: string;
  /** Ubicacion aproximada (centro de zona): se pinta como anillo y la ficha lo dice. */
  readonly aproximado?: boolean;
  /** Repartidor con GPS viejo: punto atenuado. */
  readonly desactualizado?: boolean;
  /** Imagen del lugar; sin ella: el local para la sucursal y la casa para lo demás. */
  readonly imagen?: NombreLugar;
  /** Repartidor: texto corto junto al nombre (p. ej. «hace 22 min»). */
  readonly nota?: string;
  /** Repartidor: pedidos que lleva. */
  readonly pedidos?: number;
  /** Repartidor: hora (ms), rumbo, velocidad y precisión del último aviso del GPS. */
  readonly atMs?: number | null;
  readonly rumbo?: number | null;
  readonly velocidadMps?: number | null;
  readonly precisionM?: number | null;
}

export interface CeldaCalor {
  readonly lat: number;
  readonly lng: number;
  readonly peso: number;
}

export interface FiltroMapa {
  readonly id: string;
  readonly texto: string;
  readonly cuenta?: number;
}

export interface EntradaLeyenda {
  readonly id: string;
  readonly texto: string;
  /** Token de color (sin `hsl()`), p. ej. `--action`. */
  readonly token: string;
  readonly forma?: "punto" | "anillo" | "calor" | "linea";
}

export interface MapaBaseProps {
  /** Nombre del mapa para lectores de pantalla. */
  readonly etiqueta: string;
  readonly puntos?: readonly PuntoMapa[];
  readonly lineas?: readonly LineaMapa[];
  readonly calor?: readonly CeldaCalor[];
  readonly alto?: "m" | "l" | "xl";
  readonly filtros?: readonly FiltroMapa[];
  readonly filtro?: string;
  readonly onFiltro?: (id: string) => void;
  readonly leyenda?: readonly EntradaLeyenda[];
  /** Contenido de la ficha del punto tocado (sin el: titulo y detalle). */
  readonly ficha?: (punto: PuntoMapa) => React.ReactNode;
  readonly base?: BaseMapa;
  /** Encuadra a los repartidores cada vez que se mueven. */
  readonly seguirInicial?: boolean;
  /** Arranca inclinado, con edificios en 3D. */
  readonly tresInicial?: boolean;
  /** Rutas ya calculadas por quien llama (`useRutas`): el mapa y la lista dicen lo mismo. Sin ellas, el mapa las calcula. */
  readonly rutas?: ReadonlyMap<string, RutaViva>;
  /** Punto tocado y punto señalado, para llevar una lista a la par del mapa. */
  readonly seleccion?: string | null;
  readonly onSeleccion?: (id: string | null) => void;
  readonly senalado?: string | null;
  readonly onSenalar?: (id: string | null) => void;
  /** Repartidor que sigue la cámara. */
  readonly seguido?: string | null;
  readonly onSeguido?: (id: string | null) => void;
  /** Contenido al lado del mapa en pantalla completa (monitor de cocina). */
  readonly panel?: React.ReactNode;
  readonly centro?: { readonly lat: number; readonly lng: number } | null;
  /** Para ubicar algo: tocar el mapa entrega ese punto. Quien llama lo dibuja (en `puntos`) y ofrece también escribirlo. */
  readonly alElegirPunto?: (punto: { readonly lat: number; readonly lng: number }) => void;
}

/** `224 76% 48%` (token) -> `hsl(224, 76%, 48%)` (sintaxis que maplibre acepta siempre); con alfa, `hsla(...)`. */
export function colorDeToken(nombre: string, alfa?: number, raiz: Element | null = typeof document === "undefined" ? null : document.documentElement): string {
  const crudo = raiz ? getComputedStyle(raiz).getPropertyValue(nombre).trim() : "";
  const m = /^(-?[\d.]+)\s+([\d.]+)%\s+([\d.]+)%/.exec(crudo);
  if (!m) return alfa === undefined ? "hsl(224, 76%, 48%)" : `hsla(224, 76%, 48%, ${alfa})`;
  return alfa === undefined ? `hsl(${m[1]}, ${m[2]}%, ${m[3]}%)` : `hsla(${m[1]}, ${m[2]}%, ${m[3]}%, ${alfa})`;
}

/** Caja [[oeste, sur], [este, norte]] de unos puntos; null sin puntos. */
export function cajaDe(puntos: readonly { lat: number; lng: number }[]): [[number, number], [number, number]] | null {
  if (puntos.length === 0) return null;
  let o = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const p of puntos) {
    o = Math.min(o, p.lng);
    e = Math.max(e, p.lng);
    s = Math.min(s, p.lat);
    n = Math.max(n, p.lat);
  }
  return [[o, s], [e, n]];
}

const menosMovimiento = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

type Pintura = Record<string, unknown>;
function pintar(l: LayerSpecification, cambios: Pintura) {
  const capa = l as { paint?: Pintura };
  capa.paint = { ...(capa.paint ?? {}), ...cambios };
}

/** Quita avisos de consola de los estilos de OpenFreeMap (`ref_length` nulo en escudos de carretera). */
function sinAvisos(estilo: StyleSpecification): StyleSpecification {
  const texto = JSON.stringify(estilo).replaceAll('["get","ref_length"]', '["coalesce",["get","ref_length"],99]');
  return JSON.parse(texto) as StyleSpecification;
}

const cacheEstilos = new Map<string, string>();
async function estiloRemoto(url: string): Promise<StyleSpecification> {
  let crudo = cacheEstilos.get(url);
  if (!crudo) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`estilo ${r.status}`);
    crudo = JSON.stringify(sinAvisos((await r.json()) as StyleSpecification));
    cacheEstilos.set(url, crudo);
  }
  return JSON.parse(crudo) as StyleSpecification;
}

const esOscuro = (base: BaseMapa) => base === "oscuro" || base === "satelite";

/** Retoque con la paleta de Atiende: fondo, agua y edificios con tokens; cielo y niebla al inclinar. */
function retocar(estilo: StyleSpecification, base: BaseMapa): StyleSpecification {
  const oscuro = esOscuro(base);
  for (const l of estilo.layers) {
    if (l.type === "background") pintar(l, { "background-color": oscuro ? colorDeToken("--marino") : colorDeToken("--background") });
    else if (l.id === "water" && l.type === "fill") pintar(l, { "fill-color": oscuro ? colorDeToken("--primary-ink") : colorDeToken("--primary-soft-hover") });
    else if (l.id === "building" && l.type === "fill") pintar(l, { "fill-color": oscuro ? colorDeToken("--primary-ink") : colorDeToken("--hielo-3") });
    else if (l.id === "building-3d") (l as { layout?: Pintura }).layout = { ...((l as { layout?: Pintura }).layout ?? {}), visibility: "none" };
  }
  const cielo = oscuro ? colorDeToken("--marino") : colorDeToken("--primary-soft");
  const horizonte = oscuro ? colorDeToken("--primary-ink") : colorDeToken("--hielo-3");
  (estilo as { sky?: unknown }).sky = { "sky-color": cielo, "horizon-color": horizonte, "fog-color": cielo, "sky-horizon-blend": 0.6, "horizon-fog-blend": 0.5, "fog-ground-blend": 0.75, "atmosphere-blend": 0 };
  return estilo;
}

async function estiloBase(base: BaseMapa): Promise<StyleSpecification> {
  if (base === "claro" || base === "oscuro") return estiloAtiende(colorDeToken, base === "oscuro");
  const s = await estiloRemoto(URL_ESTILO_DETALLE);
  if (base === "mapa") return retocar(s, base);
  s.sources = { ...s.sources, at_satelite: { type: "raster", tiles: [SATELITE.teselas], tileSize: 256, maxzoom: 15, attribution: SATELITE.atribucion } };
  const capas: LayerSpecification[] = [{ id: "at-satelite", type: "raster", source: "at_satelite" }];
  for (const l0 of s.layers) {
    if (l0.type === "background" || l0.type === "raster" || l0.type === "fill" || l0.type === "fill-extrusion") continue;
    const l = JSON.parse(JSON.stringify(l0)) as LayerSpecification;
    if (l.type === "line") pintar(l, { "line-opacity": 0.5, "line-color": colorDeToken("--card") });
    if (l.type === "symbol") pintar(l, { "text-color": colorDeToken("--card"), "text-halo-color": colorDeToken("--marino", 0.85), "text-halo-width": 1.4 });
    capas.push(l);
  }
  s.layers = capas;
  return retocar(s, "satelite");
}

function geoPuntos(puntos: readonly PuntoMapa[]) {
  return {
    type: "FeatureCollection" as const,
    features: puntos.map((p) => ({
      type: "Feature" as const,
      id: p.id,
      geometry: { type: "Point" as const, coordinates: [p.lng, p.lat] },
      properties: { id: p.id, tipo: p.tipo, icono: `at-ico-${p.tipo}`, lugar: p.imagen ?? (p.tipo === "sucursal" ? "local" : "casa"), titulo: p.titulo, aprox: p.aproximado === true, viejo: p.desactualizado === true },
    })),
  };
}
type Rastreo = (puntoId: string) => { readonly rastro: readonly [number, number][]; readonly porCubrir: readonly [number, number][] } | null;
/**
 * Líneas del mapa: lo recorrido (apagado) y lo pendiente (azul). Lo recorrido es lo que se vio pasar al repartidor, nunca un tramo supuesto. Sin
 * ruta calculada todavía, la recta punteada; `calle` dice qué pedazos siguen calles. `foco` = la línea de quien se tocó; las demás se suavizan.
 */
export function geoRutas(lineas: readonly LineaMapa[], rutas: ReadonlyMap<string, RutaViva>, rastreo: Rastreo = () => null, foco: string | null = null) {
  const esDe = (l: LineaMapa) => l.sigueA === foco || l.id === foco || (foco !== null && l.toca?.includes(foco) === true);
  const suaves = foco !== null && lineas.some(esDe);
  const muchas = lineas.length > 8;
  return {
    type: "FeatureCollection" as const,
    features: lineas.flatMap((l) => {
      const linea = (coordinates: readonly (readonly number[])[], hecho: boolean, calle: boolean) => ({
        type: "Feature" as const,
        geometry: { type: "LineString" as const, coordinates: coordinates as [number, number][] },
        properties: { id: l.id, hecho, calle, suave: suaves ? !esDe(l) : muchas },
      });
      const r = rutas.get(l.id);
      const moto = l.sigueA ? rastreo(l.sigueA) : null;
      const partes = moto && moto.rastro.length > 1 ? [linea(moto.rastro, true, true)] : [];
      if (!r) return [...partes, linea([[l.desde.lng, l.desde.lat], [l.hasta.lng, l.hasta.lat]], false, false)];
      const alDia = r.ping === pingDe(l.desde, l.desdeMs);
      let pegado = alDia && moto ? moto.porCubrir : [];
      for (const p of r.partes) {
        if (p.hasta <= r.avance) continue;
        const pedazo = rebanar(r.trayecto, Math.max(p.desde, r.avance), p.hasta);
        partes.push(linea([...pegado, ...pedazo], false, p.porCalle));
        pegado = [];
      }
      if (pegado.length > 1) partes.push(linea(pegado, false, r.porCalle));
      return partes;
    }),
  };
}
/** Pedidos y clientes se agrupan en cumulos; sucursal y repartidores, nunca. */
const agrupable = (p: PuntoMapa) => p.tipo === "pedido" || p.tipo === "cliente";
function geoCalor(celdas: readonly CeldaCalor[]) {
  return {
    type: "FeatureCollection" as const,
    features: celdas.map((c) => ({ type: "Feature" as const, geometry: { type: "Point" as const, coordinates: [c.lng, c.lat] }, properties: { peso: c.peso } })),
  };
}

interface Datos {
  puntos: ReturnType<typeof geoPuntos>;
  pedidos: ReturnType<typeof geoPuntos>;
  lineas: ReturnType<typeof geoRutas>;
  resalte: ReturnType<typeof geoPuntos>;
  calor: ReturnType<typeof geoCalor>;
}

/** Fuentes y capas propias (al cargar y tras cada cambio de estilo). */
function montar(map: MapaML, tres: boolean, datos: Datos, base: BaseMapa, lugares: ReadonlyMap<NombreLugar, ImagenLugar>) {
  const primeraEtiqueta = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
  if (!map.getLayer("at-edificios") && map.getSource("openmaptiles")) {
    map.addLayer(
      {
        id: "at-edificios",
        type: "fill-extrusion",
        source: "openmaptiles",
        "source-layer": "building",
        minzoom: 13.5,
        layout: { visibility: tres ? "visible" : "none" },
        paint: {
          "fill-extrusion-color": colorEdificio(colorDeToken, esOscuro(base)),
          "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 13.5, 0, 14.5, ["coalesce", ["get", "render_height"], 6]],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": 0.86,
        },
      },
      primeraEtiqueta,
    );
  }
  const fuente = (id: string, data: unknown, extra: Record<string, unknown> = {}) => {
    if (!map.getSource(id)) map.addSource(id, { type: "geojson", data: data as never, ...extra });
  };
  registrarIconos(map, colorDeToken);
  registrarLugares(map, lugares);
  fuente("at-calor", datos.calor);
  fuente("at-lineas", datos.lineas);
  fuente("at-resalte", datos.resalte);
  fuente("at-pedidos", datos.pedidos, { cluster: true, clusterRadius: 46, clusterMaxZoom: 14 });
  fuente("at-puntos", datos.puntos);
  const capa = (l: Parameters<MapaML["addLayer"]>[0], antesDe?: string) => {
    if (!map.getLayer(l.id)) map.addLayer(l, antesDe);
  };
  capa({
    id: "at-calor",
    type: "heatmap",
    source: "at-calor",
    maxzoom: 17,
    paint: {
      "heatmap-weight": ["interpolate", ["linear"], ["get", "peso"], 0, 0, 20, 1],
      "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 10, 0.8, 15, 2],
      "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 10, 14, 15, 34],
      "heatmap-opacity": 0.8,
      "heatmap-color": [
        "interpolate",
        ["linear"],
        ["heatmap-density"],
        0,
        colorDeToken("--chart-seq-1", 0),
        0.25,
        colorDeToken("--chart-seq-2", 0.55),
        0.55,
        colorDeToken("--chart-seq-3", 0.75),
        0.8,
        colorDeToken("--chart-4", 0.85),
        1,
        colorDeToken("--chart-2", 0.95),
      ],
    } as never,
  });
  const ancho = (a: number, b: number) => ["interpolate", ["linear"], ["zoom"], 10, a, 16, b] as never;
  // Las rutas van debajo de los nombres de las calles: se leen los dos.
  const suave = (fuerte: number, tenue: number) => ["case", ["get", "suave"], tenue, fuerte] as never;
  const redonda = { "line-cap": "round", "line-join": "round" } as const;
  const dePedazo = (hecho: boolean, calle?: boolean) => ["all", ["==", ["get", "hecho"], hecho], ...(calle === undefined ? [] : [["==", ["get", "calle"], calle]])] as never;
  const oscuro = esOscuro(base);
  capa({ id: "at-ruta-hecha", type: "line", source: "at-lineas", filter: dePedazo(true), layout: redonda, paint: { "line-color": colorDeToken(oscuro ? "--chart-4" : "--input"), "line-width": ancho(2.5, 6), "line-opacity": suave(0.5, 0.25) } }, primeraEtiqueta);
  capa({ id: "at-ruta-luz", type: "line", source: "at-lineas", filter: dePedazo(false, true), layout: redonda, paint: { "line-color": colorDeToken("--card"), "line-width": ancho(6.5, 13), "line-opacity": suave(oscuro ? 0.35 : 0.9, 0.4) } }, primeraEtiqueta);
  capa({ id: "at-ruta-borde", type: "line", source: "at-lineas", filter: dePedazo(false, true), layout: redonda, paint: { "line-color": colorDeToken(oscuro ? "--card" : "--primary-ink"), "line-width": ancho(4.5, 9.5), "line-opacity": suave(1, 0.35) } }, primeraEtiqueta);
  capa({ id: "at-ruta", type: "line", source: "at-lineas", filter: dePedazo(false, true), layout: redonda, paint: { "line-color": colorDeToken(oscuro ? "--chart-5" : "--action"), "line-width": ancho(3, 6.5), "line-opacity": suave(1, 0.45) } }, primeraEtiqueta);
  capa({ id: "at-ruta-recta", type: "line", source: "at-lineas", filter: dePedazo(false, false), layout: { "line-cap": "butt", "line-join": "round" }, paint: { "line-color": colorDeToken(oscuro ? "--chart-2" : "--action"), "line-width": ancho(2.5, 4.5), "line-dasharray": [1.4, 1.2], "line-opacity": suave(1, 0.45) } }, primeraEtiqueta);
  capa({
    id: "at-ruta-flechas",
    type: "symbol",
    source: "at-lineas",
    minzoom: 13.5,
    filter: ["all", ["==", ["get", "hecho"], false], ["==", ["get", "calle"], true], ["!", ["get", "suave"]]] as never,
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": 90,
      "icon-image": "at-flecha",
      "icon-size": ["interpolate", ["linear"], ["zoom"], 13.5, 0.45, 17, 0.9] as never,
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
      "icon-rotation-alignment": "map",
      "icon-pitch-alignment": "map",
    },
  }, primeraEtiqueta);
  capa({
    id: "at-resalte",
    type: "circle",
    source: "at-resalte",
    paint: { "circle-radius": 26, "circle-color": colorDeToken("--action"), "circle-opacity": 0.14, "circle-stroke-color": colorDeToken("--action"), "circle-stroke-width": 2, "circle-stroke-opacity": 0.8 },
  });
  // Cumulos de pedidos/clientes (numero al centro; tocar uno acerca el mapa).
  capa({
    id: "at-cumulos",
    type: "circle",
    source: "at-pedidos",
    filter: ["has", "point_count"],
    paint: {
      // Blanco con aro: lleno de azul se confundía con la cuenta de pedidos de una moto.
      "circle-color": colorDeToken("--card"),
      "circle-opacity": 0.96,
      "circle-radius": ["step", ["get", "point_count"], 15, 10, 19, 50, 24, 200, 30] as never,
      "circle-stroke-color": colorDeToken("--action"),
      "circle-stroke-width": 3,
    },
  });
  capa({
    id: "at-cumulos-n",
    type: "symbol",
    source: "at-pedidos",
    filter: ["has", "point_count"],
    layout: { "text-field": ["get", "point_count_abbreviated"] as never, "text-font": ["Noto Sans Bold"], "text-size": 12, "text-allow-overlap": true },
    paint: { "text-color": colorDeToken("--primary-ink") },
  });
  // Punto con ubicacion aproximada: anillo (la ficha lo dice); el resto, marcador con glifo por tipo.
  const aprox = (id: string, fuenteId: string, extra: unknown[] = []) =>
    capa({
      id,
      type: "circle",
      source: fuenteId,
      filter: ["all", ["==", ["get", "aprox"], true], ...extra] as never,
      paint: {
        "circle-radius": 7,
        "circle-color": colorDeToken("--card"),
        "circle-stroke-color": colorDeToken("--warning-ink"),
        "circle-stroke-width": 2.5,
        "circle-opacity": ["case", ["get", "viejo"], 0.45, 1] as never,
      },
    });
  const conImagen = lugares.size === 3
    ? {
        "icon-image": ["concat", "at-lugar-", ["get", "lugar"]] as never,
        "icon-size": ["interpolate", ["linear"], ["zoom"], 9, ["match", ["get", "tipo"], "sucursal", 0.62, 0.46], 15, ["match", ["get", "tipo"], "sucursal", 0.95, 0.74], 18, ["match", ["get", "tipo"], "sucursal", 1.25, 1]] as never,
        // El punto que toca el piso cae en la coordenada, no el centro de la imagen.
        "icon-offset": ["match", ["get", "lugar"], ...[...lugares].flatMap(([n, l]) => [n, ["literal", [(0.5 - l.ancla[0]) * LADO_LUGAR, (0.5 - l.ancla[1]) * LADO_LUGAR]]]), ["literal", [0, 0]]] as never,
      }
    : {
        "icon-image": ["get", "icono"] as never,
        "icon-size": ["interpolate", ["linear"], ["zoom"], 9, ["match", ["get", "tipo"], "sucursal", 0.8, 0.62], 15, ["match", ["get", "tipo"], "sucursal", 1, 0.9]] as never,
      };
  const marcadores = (id: string, fuenteId: string, extra: unknown[] = []) =>
    capa({
      id,
      type: "symbol",
      source: fuenteId,
      filter: ["all", ["!=", ["get", "aprox"], true], ...extra] as never,
      layout: {
        ...conImagen,
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
        "symbol-sort-key": ["match", ["get", "tipo"], "sucursal", 0, "pedido", 1, "cliente", 1, 2] as never,
      },
      paint: { "icon-opacity": ["case", ["get", "viejo"], 0.45, 1] as never },
    });
  aprox("at-pedidos-aprox", "at-pedidos", [["!", ["has", "point_count"]]]);
  marcadores("at-pedidos", "at-pedidos", [["!", ["has", "point_count"]]]);
  aprox("at-puntos-aprox", "at-puntos");
  marcadores("at-puntos", "at-puntos");
}

/** Capas que se pueden tocar (ficha) y el cumulo (acerca). */
const TOCABLES = ["at-cumulos", "at-puntos", "at-puntos-aprox", "at-pedidos", "at-pedidos-aprox"];

/** Estado propio, o el de quien llama si lo lleva él. */
function useLlevado<T>(valor: T | undefined, avisar: ((v: T) => void) | undefined, inicial: T): [T, (v: T) => void] {
  const [propio, setPropio] = React.useState<T>(inicial);
  const ultimo = React.useRef(avisar);
  ultimo.current = avisar;
  const cambiar = React.useCallback((v: T) => {
    setPropio(v);
    ultimo.current?.(v);
  }, []);
  return [valor === undefined ? propio : valor, cambiar];
}

/** Con pocos núcleos o memoria, los edificios en 3D se dejan a un toque en vez de abrir con ellos. */
const equipoModesto = () => typeof navigator !== "undefined" && ((navigator.hardwareConcurrency || 8) <= 4 || ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 3);

const SIN_PUNTOS: readonly PuntoMapa[] = [];
const SIN_LINEAS: readonly LineaMapa[] = [];
const SIN_CELDAS: readonly CeldaCalor[] = [];
const TODOS = "*";
const PENDIENTE_3D = 45;

export function MapaBase({
  etiqueta,
  puntos = SIN_PUNTOS,
  lineas = SIN_LINEAS,
  calor = SIN_CELDAS,
  alto = "l",
  filtros,
  filtro,
  onFiltro,
  leyenda,
  ficha,
  base: baseInicial = "claro",
  seguirInicial = false,
  tresInicial = false,
  centro,
  alElegirPunto,
  rutas: rutasDadas,
  seleccion,
  onSeleccion,
  senalado,
  onSenalar,
  seguido,
  onSeguido,
  panel,
}: MapaBaseProps) {
  const t = useT(shell);
  const figura = React.useRef<HTMLElement | null>(null);
  const caja = React.useRef<HTMLDivElement | null>(null);
  const cajaFicha = React.useRef<HTMLDivElement | null>(null);
  const mapa = React.useRef<MapaML | null>(null);
  const flota = React.useRef<Flota | null>(null);
  const brujula = React.useRef<SVGSVGElement | null>(null);
  const elegirRef = React.useRef(alElegirPunto);
  elegirRef.current = alElegirPunto;
  const [intento, setIntento] = React.useState(0);
  const [estado, setEstado] = React.useState<"cargando" | "listo" | "error">("cargando");
  const [base, setBase] = React.useState<BaseMapa>(baseInicial);
  const [tres, setTres] = React.useState(() => tresInicial && !equipoModesto());
  const [menu, setMenu] = React.useState(false);
  const [completa, setCompleta] = React.useState<"no" | "nativa" | "propia">("no");
  const [tocado, setTocado] = useLlevado(seleccion, onSeleccion, null as string | null);
  const [bajoPuntero, setBajoPuntero] = useLlevado(senalado, onSenalar, null as string | null);
  const [siguiendo, setSiguiendo] = useLlevado(seguido, onSeguido, null as string | null);
  const [seguirTodos, setSeguirTodos] = React.useState(seguirInicial);
  /** A quién se seguía cuando la persona movió el mapa: se ofrece retomarlo. */
  const [suelto, setSuelto] = React.useState<string | null>(null);
  // Plegada: el mapa se entiende solo y abierta tapaba una esquina con rutas. Queda a un toque.
  const [leyendaAbierta, setLeyendaAbierta] = React.useState(false);

  const propias = useRutas(rutasDadas ? SIN_LINEAS : lineas);
  const rutas = rutasDadas ?? propias;
  const motos = React.useMemo(() => puntos.filter((p) => p.tipo === "repartidor").map((p): PuntoMoto => ({ ...p, ping: pingDe(p, p.atMs) })), [puntos]);
  const datosPuntos = React.useMemo(() => geoPuntos(puntos.filter((p) => !agrupable(p) && p.tipo !== "repartidor")), [puntos]);
  const datosPedidos = React.useMemo(() => geoPuntos(puntos.filter(agrupable)), [puntos]);
  const datosResalte = React.useMemo(() => geoPuntos(puntos.filter((p) => p.tipo !== "repartidor" && (p.id === tocado || p.id === bajoPuntero))), [puntos, tocado, bajoPuntero]);
  const datosCalor = React.useMemo(() => geoCalor(calor), [calor]);
  // El foco de las rutas: a quien se señala, se toca o se sigue. Un pedido señalado enciende la ruta que pasa por él.
  const foco = bajoPuntero ?? tocado ?? siguiendo;
  const trazarLineas = () => geoRutas(lineas, rutas, (id) => flota.current?.linea(id) ?? null, foco);
  const trazarRef = React.useRef(trazarLineas);
  trazarRef.current = trazarLineas;
  const pintarLineas = React.useCallback(() => {
    (mapa.current?.getSource("at-lineas") as GeoJSONSource | undefined)?.setData(trazarRef.current() as never);
  }, []);
  const lugares = React.useRef<ReadonlyMap<NombreLugar, ImagenLugar>>(new Map());
  const datos = React.useRef<() => Datos>(() => ({ puntos: geoPuntos([]), pedidos: geoPuntos([]), lineas: geoRutas([], new Map()), resalte: geoPuntos([]), calor: geoCalor([]) }));
  datos.current = () => ({ puntos: datosPuntos, pedidos: datosPedidos, lineas: trazarLineas(), resalte: datosResalte, calor: datosCalor });
  const ajustes = React.useRef({ base, tres, siguiendo, seguirTodos });
  ajustes.current = { base, tres, siguiendo, seguirTodos };
  const todos = React.useRef<readonly { lat: number; lng: number }[]>([]);
  todos.current = [...puntos, ...calor];

  const encuadrar = React.useCallback(
    (animar: boolean, soloRepartidores = false) => {
      const map = mapa.current;
      if (!map) return;
      const dur = animar && !menosMovimiento() ? 700 : 0;
      const vista = { bearing: 0, pitch: ajustes.current.tres ? PENDIENTE_3D : 0, duration: dur };
      const fuente = soloRepartidores ? puntos.filter((p) => p.tipo === "repartidor") : todos.current;
      const c = cajaDe(fuente);
      const sinMargen = { top: 0, bottom: 0, left: 0, right: 0 };
      if (!c) {
        const foco = centro ? [centro.lng, centro.lat] : CENTRO_PREDETERMINADO;
        map.easeTo({ center: foco as [number, number], zoom: centro ? 13.5 : 11, padding: sinMargen, ...vista });
        return;
      }
      if (c[0][0] === c[1][0] && c[0][1] === c[1][1]) {
        map.easeTo({ center: c[0], zoom: 15, padding: sinMargen, ...vista });
        return;
      }
      map.setPadding(sinMargen);
      const angosto = (figura.current?.clientWidth ?? 800) < 640;
      map.fitBounds(c as LngLatBoundsLike, { padding: angosto ? { top: 70, bottom: 60, left: 40, right: 92 } : { top: 84, bottom: 64, left: 60, right: 92 }, maxZoom: 15.5, ...vista });
    },
    [puntos, centro],
  );
  const encuadrarRef = React.useRef(encuadrar);
  encuadrarRef.current = encuadrar;

  const seguirA = (id: string | null) => {
    setSuelto(null);
    setSeguirTodos(id === TODOS);
    setSiguiendo(id === TODOS ? null : id);
  };
  const verTodo = () => {
    seguirA(null);
    encuadrar(true);
  };

  // Mapa: se crea una vez por intento.
  React.useEffect(() => {
    const nodo = caja.current;
    if (!nodo) return undefined;
    let vivo = true;
    let quitar: (() => void) | null = null;
    setEstado("cargando");
    void imagenesDeLugar().then((r) => {
      if (!vivo || r.size === 0) return;
      lugares.current = r;
      const map = mapa.current;
      // Si el mapa ya dibujó los marcadores de respaldo, se cambian por las imágenes.
      if (!map?.getLayer("at-puntos")) return;
      for (const id of ["at-puntos", "at-pedidos"]) if (map.getLayer(id)) map.removeLayer(id);
      montar(map, ajustes.current.tres, datos.current(), ajustes.current.base, r);
    });
    const espera = setTimeout(() => {
      if (vivo) setEstado((e) => (e === "cargando" ? "error" : e));
    }, ESPERA_MAXIMA_MS);
    Promise.all([import("maplibre-gl"), estiloBase(ajustes.current.base)])
      .then(([ml, estilo]) => {
        if (!vivo) return;
        ml.setWorkerUrl(RUTA_MOTOR_MAPA);
        const map = new ml.Map({
          container: nodo,
          style: estilo,
          center: centro ? [centro.lng, centro.lat] : CENTRO_PREDETERMINADO,
          zoom: centro ? 13.5 : 11,
          pitch: ajustes.current.tres ? PENDIENTE_3D : 0,
          maxZoom: 19,
          maxPitch: 70,
          attributionControl: { compact: true },
          cooperativeGestures: true,
          locale: {
            "CooperativeGesturesHandler.WindowsHelpText": t("shell.mapa.gestos.windows"),
            "CooperativeGesturesHandler.MacHelpText": t("shell.mapa.gestos.mac"),
            "CooperativeGesturesHandler.MobileHelpText": t("shell.mapa.gestos.movil"),
            "AttributionControl.ToggleAttribution": t("shell.mapa.atribucion"),
          },
          fadeDuration: 180,
        });
        mapa.current = map;
        const motosDelMapa = new Flota(map, {
          color: colorDeToken,
          trazar,
          alTocar: (id) => setTocado(id),
          alSenalar: (id) => setBajoPuntero(id),
          alAvanzar: pintarLineas,
          alSoltar: () => {
            setSuelto(ajustes.current.siguiendo);
            setSiguiendo(null);
          },
        });
        flota.current = motosDelMapa;
        quitar = () => {
          motosDelMapa.destruir();
          flota.current = null;
          map.remove();
          mapa.current = null;
        };
        // La atribucion compacta abierta tapaba la esquina y la ficha: en un mapa angosto arranca plegada; en los demas se pliega al primer
        // movimiento (lo hace maplibre). Sigue a un toque de distancia (su boton «i»).
        map.once("load", () => {
          if (nodo.clientWidth < 640) nodo.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
        });
        map.on("style.load", () => montar(map, ajustes.current.tres, datos.current(), ajustes.current.base, lugares.current));
        map.on("rotate", () => {
          if (brujula.current) brujula.current.style.transform = `rotate(${-map.getBearing()}deg)`;
        });
        map.on("pitchend", () => {
          const inclinado = map.getPitch() > 8;
          setTres(inclinado);
          if (map.getLayer("at-edificios")) map.setLayoutProperty("at-edificios", "visibility", inclinado ? "visible" : "none");
        });
        map.on("dragstart", () => {
          if (!ajustes.current.seguirTodos) return;
          setSeguirTodos(false);
          setSuelto(TODOS);
        });
        map.on("error", () => {
          if (vivo && !map.isStyleLoaded()) setEstado("error");
        });
        let senaladoEnMapa: string | null = null;
        map.on("mousemove", (e) => {
          const capas = TOCABLES.filter((c) => map.getLayer(c));
          const f = capas.length > 0 ? map.queryRenderedFeatures(e.point, { layers: capas })[0] : undefined;
          map.getCanvas().style.cursor = f ? "pointer" : elegirRef.current ? "crosshair" : "";
          const id = f && f.layer.id !== "at-cumulos" ? String((f.properties as { id?: string }).id ?? "") || null : null;
          if (id === senaladoEnMapa) return;
          senaladoEnMapa = id;
          setBajoPuntero(id);
        });
        map.on("click", (e) => {
          setMenu(false);
          if (elegirRef.current) {
            // Seis decimales: unos 10 cm, lo mismo que da Google Maps.
            elegirRef.current({ lat: Number(e.lngLat.lat.toFixed(6)), lng: Number(e.lngLat.lng.toFixed(6)) });
            return;
          }
          const capas = TOCABLES.filter((c) => map.getLayer(c));
          if (capas.length === 0) return;
          const f = map.queryRenderedFeatures(
            [
              [e.point.x - 6, e.point.y - 6],
              [e.point.x + 6, e.point.y + 6],
            ],
            { layers: capas },
          )[0];
          if (f && f.layer.id === "at-cumulos") {
            const pr = f.properties as { cluster_id?: number };
            const [lng, lat] = (f.geometry as unknown as { coordinates: [number, number] }).coordinates;
            (map.getSource("at-pedidos") as GeoJSONSource | undefined)
              ?.getClusterExpansionZoom(Number(pr.cluster_id))
              .then((z) => map.easeTo({ center: [lng, lat], zoom: z + 0.3, duration: menosMovimiento() ? 0 : 500 }))
              .catch(() => undefined);
            setTocado(null);
            return;
          }
          setTocado(f ? String((f.properties as { id?: string }).id ?? "") || null : null);
        });
        map.once("load", () => {
          if (!vivo) return;
          encuadrarRef.current(false);
          setEstado("listo");
        });
      })
      .catch(() => {
        if (vivo) setEstado("error");
      });
    return () => {
      vivo = false;
      clearTimeout(espera);
      quitar?.();
    };
    // El mapa se crea una vez por intento; los datos y el estilo cambian por efectos propios (por eso solo depende de `intento`).
  }, [intento]);

  // Datos -> fuentes. Los repartidores van aparte (flota.ts): recorren la calle hasta su nueva posición.
  React.useEffect(() => {
    const map = mapa.current;
    if (!map || estado !== "listo") return;
    (map.getSource("at-calor") as GeoJSONSource | undefined)?.setData(datosCalor as never);
    (map.getSource("at-pedidos") as GeoJSONSource | undefined)?.setData(datosPedidos as never);
    (map.getSource("at-puntos") as GeoJSONSource | undefined)?.setData(datosPuntos as never);
  }, [datosPuntos, datosPedidos, datosCalor, estado]);
  React.useEffect(() => {
    if (estado !== "listo") return;
    const porPunto = new Map<string, RutaViva>();
    for (const l of lineas) {
      const r = l.sigueA ? rutas.get(l.id) : undefined;
      if (r && l.sigueA) porPunto.set(l.sigueA, r);
    }
    flota.current?.actualizar(motos, (id) => porPunto.get(id));
    pintarLineas();
  }, [motos, lineas, rutas, estado, pintarLineas]);
  React.useEffect(() => {
    if (estado === "listo" && seguirTodos) encuadrarRef.current(true, true);
  }, [motos, estado, seguirTodos]);
  React.useEffect(() => {
    if (estado !== "listo") return;
    (mapa.current?.getSource("at-resalte") as GeoJSONSource | undefined)?.setData(datosResalte as never);
    flota.current?.resaltar(tocado, bajoPuntero);
    pintarLineas();
  }, [datosResalte, tocado, bajoPuntero, siguiendo, estado, pintarLineas]);

  // Seguir a uno. Si deja de estar en el mapa, se suelta solo.
  const siguiendoEsta = siguiendo !== null && motos.some((m) => m.id === siguiendo);
  React.useEffect(() => {
    if (estado !== "listo") return;
    flota.current?.seguir(siguiendoEsta ? siguiendo : null);
    if (siguiendoEsta) {
      setSuelto(null);
      setSeguirTodos(false);
    }
  }, [siguiendo, siguiendoEsta, estado]);

  // Lo que se elige en la lista se trae a la vista si estaba fuera.
  const puntosRef = React.useRef(puntos);
  puntosRef.current = puntos;
  React.useEffect(() => {
    const map = mapa.current;
    const p = tocado ? puntosRef.current.find((x) => x.id === tocado) : undefined;
    if (!map || estado !== "listo" || !p || ajustes.current.siguiendo) return;
    const donde = flota.current?.posicion(p.id) ?? ([p.lng, p.lat] as [number, number]);
    const xy = map.project(donde), w = map.getContainer().clientWidth, h = map.getContainer().clientHeight;
    const tapa = (cajaFicha.current?.offsetHeight ?? 0) + 24;
    if (xy.x > 40 && xy.x < w - 60 && xy.y > 60 && xy.y < h - tapa) return;
    map.easeTo({ center: donde, zoom: Math.max(map.getZoom(), 14), offset: [0, -tapa / 2], duration: menosMovimiento() ? 0 : 600 });
  }, [tocado, estado]);
  React.useLayoutEffect(() => {
    flota.current?.margenAbajo(cajaFicha.current?.offsetHeight ?? 0);
  });

  // Cambio de estilo base: se rehace el estilo y `style.load` vuelve a montar las capas propias.
  const primeraBase = React.useRef(true);
  React.useEffect(() => {
    if (primeraBase.current) {
      primeraBase.current = false;
      return;
    }
    const map = mapa.current;
    if (!map) return;
    let vivo = true;
    estiloBase(base)
      .then((estilo) => {
        if (vivo && mapa.current === map) map.setStyle(estilo, { diff: false });
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [base]);

  const alternar3d = () => {
    const map = mapa.current;
    if (!map) return;
    const nuevo = !tres;
    setTres(nuevo);
    if (map.getLayer("at-edificios")) map.setLayoutProperty("at-edificios", "visibility", nuevo ? "visible" : "none");
    setSiguiendo(null);
    map.easeTo({ pitch: nuevo ? PENDIENTE_3D + 10 : 0, bearing: nuevo ? -18 : 0, duration: menosMovimiento() ? 0 : 600 });
  };
  // Pantalla completa: la del navegador o, donde no existe (iPhone), una propia que cubre la ventana. La pantalla no se apaga sola.
  React.useEffect(() => {
    const cambio = () => setCompleta((c) => (document.fullscreenElement === figura.current && figura.current ? "nativa" : c === "nativa" ? "no" : c));
    document.addEventListener("fullscreenchange", cambio);
    return () => document.removeEventListener("fullscreenchange", cambio);
  }, []);
  const enCompleta = completa !== "no";
  React.useEffect(() => {
    if (!enCompleta) return undefined;
    const gestos = mapa.current?.cooperativeGestures;
    gestos?.disable();
    let candado: WakeLockSentinel | null = null;
    let vivo = true;
    const pedir = () => {
      if (document.visibilityState !== "visible") return;
      void navigator.wakeLock
        ?.request("screen")
        .then((c) => {
          if (vivo) candado = c;
          else void c.release();
        })
        .catch(() => undefined);
    };
    pedir();
    document.addEventListener("visibilitychange", pedir);
    const escape = (e: KeyboardEvent) => e.key === "Escape" && setCompleta((c) => (c === "propia" ? "no" : c));
    document.addEventListener("keydown", escape);
    return () => {
      vivo = false;
      gestos?.enable();
      void candado?.release().catch(() => undefined);
      document.removeEventListener("visibilitychange", pedir);
      document.removeEventListener("keydown", escape);
    };
  }, [enCompleta]);
  const pantallaCompleta = () => {
    const f = figura.current;
    if (!f) return;
    if (completa === "nativa") void document.exitFullscreen().catch(() => undefined);
    else if (completa === "propia") setCompleta("no");
    else if (f.requestFullscreen) f.requestFullscreen().catch(() => setCompleta("propia"));
    else setCompleta("propia");
  };

  const puntoTocado = tocado ? puntos.find((p) => p.id === tocado) ?? null : null;
  const nombreDe = (id: string) => motos.find((m) => m.id === id)?.titulo ?? "";
  // Seguir: a quien está tocado, al único que hay o a todos.
  const objetivo = motos.find((m) => m.id === tocado)?.id ?? (motos.length === 1 ? motos[0]!.id : TODOS);
  const siguiendoAlgo = siguiendoEsta || seguirTodos;
  const retomar = suelto !== null && (suelto === TODOS ? motos.length > 0 : motos.some((m) => m.id === suelto)) ? suelto : null;
  const bases: BaseMapa[] = ["claro", "oscuro", "mapa", "satelite"];
  const acercar = (pasos: 1 | -1) => {
    if (flota.current?.acercar(pasos * 0.8)) return;
    if (pasos > 0) mapa.current?.zoomIn();
    else mapa.current?.zoomOut();
  };

  return (
    <figure ref={figura} className="at-mapa" data-alto={alto} data-completa={enCompleta ? completa : undefined} data-panel={enCompleta && panel ? "" : undefined} role="region" aria-label={etiqueta} data-testid="mapa-base">
      <div className="at-mapa-caja">
        <div key={intento} ref={caja} className="at-mapa-lienzo" />
        {estado !== "listo" ? (
          <div className="at-mapa-estado">
            {estado === "cargando" ? (
              <CargandoLogo tamano="panel" etiqueta={t("shell.mapa.cargando")} />
            ) : (
              <EstadoError mensaje={t("shell.mapa.error")} onReintentar={() => setIntento((n) => n + 1)} compacto />
            )}
          </div>
        ) : null}
        {estado === "listo" && filtros && filtros.length > 0 ? (
          <div className="at-mapa-filtros">
            <div className="at-mapa-seg at-mapa-vidrio" role="group" aria-label={etiqueta}>
              {filtros.map((f) => (
                <button key={f.id} type="button" aria-pressed={filtro === f.id} onClick={() => onFiltro?.(f.id)}>
                  {f.texto}
                  {f.cuenta !== undefined ? <b>{f.cuenta}</b> : null}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {estado === "listo" ? (
          <div className="at-mapa-ctl">
            <div className="at-mapa-grupo at-mapa-vidrio">
              <button type="button" aria-label={t("shell.mapa.acercar")} onClick={() => acercar(1)}>
                <Plus aria-hidden="true" />
              </button>
              <button type="button" aria-label={t("shell.mapa.alejar")} onClick={() => acercar(-1)}>
                <Minus aria-hidden="true" />
              </button>
            </div>
            <div className="at-mapa-grupo at-mapa-vidrio">
              <button type="button" aria-label={t("shell.mapa.norte")} onClick={() => {
                  seguirA(null);
                  mapa.current?.easeTo({ bearing: 0, pitch: tres ? PENDIENTE_3D : 0, duration: menosMovimiento() ? 0 : 400 });
                }}>
                <Compass ref={brujula} aria-hidden="true" />
              </button>
              <button type="button" aria-pressed={tres} aria-label={t("shell.mapa.vista")} onClick={alternar3d}>
                {tres ? <span className="at-mapa-txt">{t("shell.mapa.tresD")}</span> : <Box aria-hidden="true" />}
              </button>
              <button type="button" aria-expanded={menu} aria-label={t("shell.mapa.estilo")} onClick={() => setMenu((m) => !m)}>
                <Layers aria-hidden="true" />
              </button>
              {menu ? (
                <div className="at-mapa-estilos at-mapa-vidrio" role="group" aria-label={t("shell.mapa.estilo")}>
                  {bases.map((b) => (
                    <button
                      key={b}
                      type="button"
                      aria-pressed={base === b}
                      onClick={() => {
                        setBase(b);
                        setMenu(false);
                      }}
                    >
                      {t(`shell.mapa.base.${b}`)}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="at-mapa-grupo at-mapa-vidrio">
              <button type="button" aria-label={t("shell.mapa.encuadrar")} onClick={verTodo}>
                <Scan aria-hidden="true" />
              </button>
              {motos.length > 0 ? (
                <button
                  type="button"
                  aria-pressed={siguiendoAlgo}
                  aria-label={objetivo === TODOS ? t("shell.mapa.seguir") : t("shell.mapa.seguirA", { nombre: nombreDe(objetivo) })}
                  onClick={() => seguirA(siguiendoAlgo ? null : objetivo)}
                >
                  {siguiendoAlgo ? <LocateFixed aria-hidden="true" /> : <Locate aria-hidden="true" />}
                </button>
              ) : null}
              <button type="button" aria-pressed={enCompleta} aria-label={t(enCompleta ? "shell.mapa.salirPantallaCompleta" : "shell.mapa.pantallaCompleta")} onClick={pantallaCompleta}>
                {enCompleta ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
              </button>
            </div>
          </div>
        ) : null}
        {estado === "listo" && leyenda && leyenda.length > 0 ? (
          <details
            className="at-mapa-ley at-mapa-vidrio"
            open={leyendaAbierta}
            onToggle={(e) => setLeyendaAbierta((e.currentTarget as HTMLDetailsElement).open)}
          >
            <summary>{t("shell.mapa.leyenda")}</summary>
            <ul>
              {leyenda.map((l) => (
                <li key={l.id}>
                  <span className="at-mapa-muestra" data-forma={l.forma ?? "punto"} style={{ ["--muestra" as string]: `var(${l.token})` }} aria-hidden="true" />
                  {l.texto}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {estado === "listo" && retomar ? (
          <button type="button" className="at-mapa-retomar at-mapa-vidrio" onClick={() => seguirA(retomar)}>
            <LocateFixed aria-hidden="true" />
            {retomar === TODOS ? t("shell.mapa.retomarTodos") : t("shell.mapa.retomar", { nombre: nombreDe(retomar) })}
          </button>
        ) : null}
        {enCompleta && panel ? <div className="at-mapa-panel at-mapa-vidrio">{panel}</div> : null}
        {puntoTocado ? (
          <div ref={cajaFicha} className="at-mapa-ficha at-mapa-vidrio" data-testid="mapa-ficha">
            <button type="button" className="at-mapa-ficha-cerrar" aria-label={t("shell.mapa.cerrarFicha")} onClick={() => setTocado(null)}>
              <X aria-hidden="true" className="size-4" />
            </button>
            {ficha ? (
              ficha(puntoTocado)
            ) : (
              <>
                <h4>{puntoTocado.titulo}</h4>
                {puntoTocado.detalle ? <p>{puntoTocado.detalle}</p> : null}
              </>
            )}
            {puntoTocado.aproximado ? <p>{t("shell.mapa.aproximada")}</p> : null}
          </div>
        ) : null}
      </div>
    </figure>
  );
}
