// Motor comun de mapas (rediseño estilo Skipper, 14-dic-2026; spec sistema-visual.md §f). maplibre-gl con teselas de OpenFreeMap
// (gratis, sin llave; datos de OpenStreetMap) retocadas con los tokens de Atiende, y satelite de EOX Sentinel-2 cloudless 2016
// (CC-BY 4.0, atribucion visible). Ofrece 2D / 3D (edificios extruidos y camara inclinada), estilos Mapa / Claro / Oscuro / Satelite,
// controles flotantes de cristal, filtros en una linea, leyenda plegable, ficha al tocar, mapa de calor y repartidores que se deslizan
// a su nueva posicion. Se crea UNA vez: los datos cambian con setData. Carga perezosa (import dinamico): no pesa en la primera carga.
// El worker se sirve del mismo origen (RUTA_MOTOR_MAPA; CSP worker-src 'self'). Colores: SIEMPRE de los tokens (getComputedStyle),
// nunca literales. El mapa nunca es la unica forma de llegar a un dato: cada pantalla que lo usa conserva su lista.
import "maplibre-gl/dist/maplibre-gl.css";
import * as React from "react";
import type { GeoJSONSource, LayerSpecification, LngLatBoundsLike, Map as MapaML, StyleSpecification } from "maplibre-gl";
import { Box, Compass, Layers, Locate, Maximize2, Minus, Plus, Scan, X } from "lucide-react";
import { CargandoLogo } from "../CargandoLogo";
import { EstadoError } from "../EstadoError";
import { useT } from "../../i18n/proveedor";
import { shell } from "../../i18n/mensajes/shell.ts";

export const RUTA_MOTOR_MAPA = "/mapa/maplibre-gl-worker.mjs";
export const URL_ESTILOS = {
  mapa: "https://tiles.openfreemap.org/styles/liberty",
  claro: "https://tiles.openfreemap.org/styles/positron",
  oscuro: "https://tiles.openfreemap.org/styles/dark",
} as const;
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
}

export interface LineaMapa {
  readonly id: string;
  readonly desde: { readonly lat: number; readonly lng: number };
  readonly hasta: { readonly lat: number; readonly lng: number };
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
  readonly forma?: "punto" | "anillo" | "calor";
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
  readonly centro?: { readonly lat: number; readonly lng: number } | null;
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

/** Retoque con la paleta de Atiende: fondo, agua y edificios con tokens; cielo y niebla al inclinar. */
function retocar(estilo: StyleSpecification, base: BaseMapa): StyleSpecification {
  const oscuro = base === "oscuro" || base === "satelite";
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
  if (base !== "satelite") return retocar(await estiloRemoto(URL_ESTILOS[base]), base);
  const s = await estiloRemoto(URL_ESTILOS.mapa);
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

const vacio = { type: "FeatureCollection" as const, features: [] as unknown[] };

function geoPuntos(puntos: readonly PuntoMapa[]) {
  return {
    type: "FeatureCollection" as const,
    features: puntos.map((p) => ({
      type: "Feature" as const,
      id: p.id,
      geometry: { type: "Point" as const, coordinates: [p.lng, p.lat] },
      properties: { id: p.id, tipo: p.tipo, titulo: p.titulo, aprox: p.aproximado === true, viejo: p.desactualizado === true },
    })),
  };
}
function geoLineas(lineas: readonly LineaMapa[]) {
  return {
    type: "FeatureCollection" as const,
    features: lineas.map((l) => ({
      type: "Feature" as const,
      geometry: { type: "LineString" as const, coordinates: [[l.desde.lng, l.desde.lat], [l.hasta.lng, l.hasta.lat]] },
      properties: { id: l.id },
    })),
  };
}
function geoCalor(celdas: readonly CeldaCalor[]) {
  return {
    type: "FeatureCollection" as const,
    features: celdas.map((c) => ({ type: "Feature" as const, geometry: { type: "Point" as const, coordinates: [c.lng, c.lat] }, properties: { peso: c.peso } })),
  };
}

interface Datos {
  puntos: ReturnType<typeof geoPuntos>;
  lineas: ReturnType<typeof geoLineas>;
  calor: ReturnType<typeof geoCalor>;
}

/** Fuentes y capas propias (al cargar y tras cada cambio de estilo). */
function montar(map: MapaML, tres: boolean, datos: Datos, base: BaseMapa) {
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
          "fill-extrusion-color": base === "oscuro" || base === "satelite" ? colorDeToken("--primary-ink") : colorDeToken("--hielo-3"),
          "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 13.5, 0, 14.5, ["coalesce", ["get", "render_height"], 6]],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": 0.92,
        },
      },
      primeraEtiqueta,
    );
  }
  const fuente = (id: string, data: unknown) => {
    if (!map.getSource(id)) map.addSource(id, { type: "geojson", data: data as never });
  };
  fuente("at-calor", datos.calor);
  fuente("at-lineas", datos.lineas);
  fuente("at-puntos", datos.puntos);
  const capa = (l: Parameters<MapaML["addLayer"]>[0]) => {
    if (!map.getLayer(l.id)) map.addLayer(l);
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
  capa({
    id: "at-lineas",
    type: "line",
    source: "at-lineas",
    layout: { "line-cap": "round" },
    paint: { "line-color": colorDeToken("--primary-ink"), "line-width": 2.5, "line-opacity": 0.7, "line-dasharray": [1.2, 1.4] },
  });
  const colorTipo = [
    "match",
    ["get", "tipo"],
    "sucursal",
    colorDeToken("--marino"),
    "repartidor",
    colorDeToken("--primary-ink"),
    "cliente",
    colorDeToken("--chart-3"),
    colorDeToken("--action"),
  ] as never;
  capa({
    id: "at-halo-repartidor",
    type: "circle",
    source: "at-puntos",
    filter: ["all", ["==", ["get", "tipo"], "repartidor"], ["!", ["get", "viejo"]]],
    paint: { "circle-radius": 16, "circle-color": colorDeToken("--primary-ink"), "circle-opacity": 0.16 },
  });
  capa({
    id: "at-puntos",
    type: "circle",
    source: "at-puntos",
    paint: {
      "circle-radius": ["match", ["get", "tipo"], "sucursal", 9, "repartidor", 8, 6.5] as never,
      "circle-color": ["case", ["get", "aprox"], colorDeToken("--card"), colorTipo] as never,
      "circle-stroke-color": ["case", ["get", "aprox"], colorDeToken("--warning-ink"), colorDeToken("--card")] as never,
      "circle-stroke-width": ["case", ["get", "aprox"], 2.5, 2.5] as never,
      "circle-opacity": ["case", ["get", "viejo"], 0.45, 1] as never,
      "circle-stroke-opacity": ["case", ["get", "viejo"], 0.6, 1] as never,
    },
  });
}

export function MapaBase({
  etiqueta,
  puntos = [],
  lineas = [],
  calor = [],
  alto = "l",
  filtros,
  filtro,
  onFiltro,
  leyenda,
  ficha,
  base: baseInicial = "claro",
  seguirInicial = false,
  centro,
}: MapaBaseProps) {
  const t = useT(shell);
  const figura = React.useRef<HTMLElement | null>(null);
  const caja = React.useRef<HTMLDivElement | null>(null);
  const mapa = React.useRef<MapaML | null>(null);
  const brujula = React.useRef<SVGSVGElement | null>(null);
  const [intento, setIntento] = React.useState(0);
  const [estado, setEstado] = React.useState<"cargando" | "listo" | "error">("cargando");
  const [base, setBase] = React.useState<BaseMapa>(baseInicial);
  const [tres, setTres] = React.useState(false);
  const [menu, setMenu] = React.useState(false);
  const [tocado, setTocado] = React.useState<string | null>(null);
  const [seguir, setSeguir] = React.useState(seguirInicial);

  const datosPuntos = React.useMemo(() => geoPuntos(puntos), [puntos]);
  const datosLineas = React.useMemo(() => geoLineas(lineas), [lineas]);
  const datosCalor = React.useMemo(() => geoCalor(calor), [calor]);
  const ultimos = React.useRef(new Map<string, [number, number]>());
  const datos = React.useRef<Datos>({ puntos: geoPuntos([]), lineas: geoLineas([]), calor: geoCalor([]) });
  datos.current = { puntos: datosPuntos, lineas: datosLineas, calor: datosCalor };
  const ajustes = React.useRef({ base, tres });
  ajustes.current = { base, tres };
  const todos = React.useRef<readonly { lat: number; lng: number }[]>([]);
  todos.current = [...puntos, ...calor];

  const encuadrar = React.useCallback(
    (animar: boolean, soloRepartidores = false) => {
      const map = mapa.current;
      if (!map) return;
      const dur = animar && !menosMovimiento() ? 600 : 0;
      const fuente = soloRepartidores ? puntos.filter((p) => p.tipo === "repartidor") : todos.current;
      const c = cajaDe(fuente);
      if (!c) {
        const foco = centro ? [centro.lng, centro.lat] : CENTRO_PREDETERMINADO;
        map.easeTo({ center: foco as [number, number], zoom: centro ? 13.5 : 11, duration: dur });
        return;
      }
      if (c[0][0] === c[1][0] && c[0][1] === c[1][1]) {
        map.easeTo({ center: c[0], zoom: 15, duration: dur });
        return;
      }
      const angosto = (figura.current?.clientWidth ?? 800) < 640;
      map.fitBounds(c as LngLatBoundsLike, { padding: angosto ? { top: 60, bottom: 60, left: 24, right: 64 } : { top: 64, bottom: 64, left: 56, right: 72 }, maxZoom: 15.5, duration: dur });
    },
    [puntos, centro],
  );
  const encuadrarRef = React.useRef(encuadrar);
  encuadrarRef.current = encuadrar;

  // Mapa: se crea una vez por intento.
  React.useEffect(() => {
    const nodo = caja.current;
    if (!nodo) return undefined;
    let vivo = true;
    let quitar: (() => void) | null = null;
    setEstado("cargando");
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
        quitar = () => {
          map.remove();
          mapa.current = null;
        };
        map.on("style.load", () => montar(map, ajustes.current.tres, datos.current, ajustes.current.base));
        map.on("rotate", () => {
          if (brujula.current) brujula.current.style.transform = `rotate(${-map.getBearing()}deg)`;
        });
        map.on("pitchend", () => {
          const inclinado = map.getPitch() > 8;
          setTres(inclinado);
          if (map.getLayer("at-edificios")) map.setLayoutProperty("at-edificios", "visibility", inclinado ? "visible" : "none");
        });
        map.on("dragstart", () => setSeguir(false));
        map.on("error", () => {
          if (vivo && !map.isStyleLoaded()) setEstado("error");
        });
        map.on("mousemove", (e) => {
          const hay = map.getLayer("at-puntos") ? map.queryRenderedFeatures(e.point, { layers: ["at-puntos"] }).length > 0 : false;
          map.getCanvas().style.cursor = hay ? "pointer" : "";
        });
        map.on("click", (e) => {
          setMenu(false);
          if (!map.getLayer("at-puntos")) return;
          const f = map.queryRenderedFeatures(
            [
              [e.point.x - 6, e.point.y - 6],
              [e.point.x + 6, e.point.y + 6],
            ],
            { layers: ["at-puntos"] },
          )[0];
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
    // El mapa se crea una vez por intento; los datos y el estilo cambian por efectos propios.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intento]);

  // Datos -> fuentes (los repartidores se deslizan a su nueva posicion en 800 ms; sin movimiento, salto directo).
  React.useEffect(() => {
    const map = mapa.current;
    if (!map || estado !== "listo") return undefined;
    (map.getSource("at-calor") as GeoJSONSource | undefined)?.setData(datosCalor as never);
    (map.getSource("at-lineas") as GeoJSONSource | undefined)?.setData(datosLineas as never);
    const fuente = map.getSource("at-puntos") as GeoJSONSource | undefined;
    if (!fuente) return undefined;
    const previos = ultimos.current;
    ultimos.current = new Map(datosPuntos.features.map((f) => [String(f.properties.id), f.geometry.coordinates as [number, number]]));
    const mover = datosPuntos.features.some((f) => {
      const p = previos.get(String(f.properties.id));
      return f.properties.tipo === "repartidor" && p && (p[0] !== f.geometry.coordinates[0] || p[1] !== f.geometry.coordinates[1]);
    });
    if (!mover || menosMovimiento()) {
      fuente.setData(datosPuntos as never);
    } else {
      const inicio = performance.now();
      let cuadro = 0;
      const paso = (ahora: number) => {
        const k = Math.min(1, (ahora - inicio) / 800);
        const suave = 1 - Math.pow(1 - k, 3);
        fuente.setData({
          ...datosPuntos,
          features: datosPuntos.features.map((f) => {
            const p = f.properties.tipo === "repartidor" ? previos.get(String(f.properties.id)) : undefined;
            if (!p) return f;
            const [x, y] = f.geometry.coordinates as [number, number];
            return { ...f, geometry: { ...f.geometry, coordinates: [p[0] + (x - p[0]) * suave, p[1] + (y - p[1]) * suave] } };
          }),
        } as never);
        if (k < 1) cuadro = requestAnimationFrame(paso);
      };
      cuadro = requestAnimationFrame(paso);
      return () => cancelAnimationFrame(cuadro);
    }
    if (seguir) encuadrarRef.current(true, true);
    return undefined;
  }, [datosPuntos, datosLineas, datosCalor, estado, seguir]);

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
        if (vivo && mapa.current === map) map.setStyle(estilo);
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
    map.easeTo({ pitch: nuevo ? 60 : 0, bearing: nuevo ? -18 : 0, duration: menosMovimiento() ? 0 : 600 });
  };
  const pantallaCompleta = () => {
    const f = figura.current;
    if (!f) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void f.requestFullscreen?.();
  };

  const puntoTocado = tocado ? puntos.find((p) => p.id === tocado) ?? null : null;
  const hayRepartidores = puntos.some((p) => p.tipo === "repartidor");
  const bases: BaseMapa[] = ["mapa", "claro", "oscuro", "satelite"];

  return (
    <figure ref={figura} className="ds3-mapa" data-alto={alto} role="region" aria-label={etiqueta} data-testid="mapa-base">
      <div className="ds3-mapa-caja">
        <div key={intento} ref={caja} className="ds3-mapa-lienzo" />
        {estado !== "listo" ? (
          <div className="ds3-mapa-estado">
            {estado === "cargando" ? (
              <CargandoLogo tamano="panel" etiqueta={t("shell.mapa.cargando")} />
            ) : (
              <EstadoError mensaje={t("shell.mapa.error")} onReintentar={() => setIntento((n) => n + 1)} compacto />
            )}
          </div>
        ) : null}
        {estado === "listo" && filtros && filtros.length > 0 ? (
          <div className="ds3-mapa-filtros">
            <div className="ds3-mapa-seg ds3-mapa-vidrio" role="group" aria-label={etiqueta}>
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
          <div className="ds3-mapa-ctl">
            <div className="ds3-mapa-grupo ds3-mapa-vidrio">
              <button type="button" aria-label={t("shell.mapa.acercar")} onClick={() => mapa.current?.zoomIn()}>
                <Plus aria-hidden="true" />
              </button>
              <button type="button" aria-label={t("shell.mapa.alejar")} onClick={() => mapa.current?.zoomOut()}>
                <Minus aria-hidden="true" />
              </button>
            </div>
            <div className="ds3-mapa-grupo ds3-mapa-vidrio">
              <button type="button" aria-label={t("shell.mapa.norte")} onClick={() => mapa.current?.easeTo({ bearing: 0, pitch: tres ? 60 : 0, duration: menosMovimiento() ? 0 : 400 })}>
                <Compass ref={brujula} aria-hidden="true" />
              </button>
              <button type="button" aria-pressed={tres} aria-label={t("shell.mapa.vista")} onClick={alternar3d}>
                {tres ? <span className="ds3-mapa-txt">{t("shell.mapa.tresD")}</span> : <Box aria-hidden="true" />}
              </button>
              <button type="button" aria-expanded={menu} aria-label={t("shell.mapa.estilo")} onClick={() => setMenu((m) => !m)}>
                <Layers aria-hidden="true" />
              </button>
              {menu ? (
                <div className="ds3-mapa-estilos ds3-mapa-vidrio" role="group" aria-label={t("shell.mapa.estilo")}>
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
            <div className="ds3-mapa-grupo ds3-mapa-vidrio">
              <button type="button" aria-label={t("shell.mapa.encuadrar")} onClick={() => encuadrar(true)}>
                <Scan aria-hidden="true" />
              </button>
              {hayRepartidores ? (
                <button type="button" aria-pressed={seguir} aria-label={t("shell.mapa.seguir")} onClick={() => setSeguir((s) => !s)}>
                  <Locate aria-hidden="true" />
                </button>
              ) : null}
              <button type="button" aria-label={t("shell.mapa.pantallaCompleta")} onClick={pantallaCompleta}>
                <Maximize2 aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}
        {estado === "listo" && leyenda && leyenda.length > 0 ? (
          <details className="ds3-mapa-ley ds3-mapa-vidrio" open>
            <summary>{t("shell.mapa.leyenda")}</summary>
            <ul>
              {leyenda.map((l) => (
                <li key={l.id}>
                  <span className="ds3-mapa-muestra" data-forma={l.forma ?? "punto"} style={{ ["--muestra" as string]: `var(${l.token})` }} aria-hidden="true" />
                  {l.texto}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {puntoTocado ? (
          <div className="ds3-mapa-ficha ds3-mapa-vidrio" data-testid="mapa-ficha">
            <button type="button" className="ds3-mapa-ficha-cerrar" aria-label={t("shell.mapa.cerrarFicha")} onClick={() => setTocado(null)}>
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
