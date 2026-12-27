// @vitest-environment jsdom
//
// Movimiento de los repartidores y rutas vivas: la moto va por el trayecto y nunca se adelanta a la última posición conocida; el temblor del GPS no la
// mueve; un hueco largo no inventa camino; la distancia baja sobre la misma ruta y solo un desvío pide otra; la llegada exige calle y velocidad vista.
import { describe, expect, it } from "vitest";
import type { LngLat, Trazo } from "../src/components/mapa/calles";
import { anclaDe } from "../src/components/mapa/imagenes";
import { geoRutas } from "../src/components/mapa/MapaBase";
import { estiloAtiende } from "../src/components/mapa/estilo";
import { celdaDeRumbo, duracionTramo, esVibracion, giro, medir, proyectar, puntoEn, rebanar, rumboEn, rumboEntre, segundosParaLlegar, velocidadReciente } from "../src/components/mapa/movimiento";
import { avanzar, metrosRestantes, pingDe, rutaDeTrazo, type LineaMapa } from "../src/components/mapa/rutas";

const O: LngLat = [-89.62, 20.97];
// Unos metros al este y al norte del origen.
const p = (este: number, norte: number): LngLat => [O[0] + este / (111320 * Math.cos((O[1] * Math.PI) / 180)), O[1] + norte / 110540];
const c = (x: LngLat) => ({ lng: x[0], lat: x[1] });
/** 200 m al norte y 300 m al este, con una esquina. */
const ELE = [p(0, 0), p(0, 200), p(300, 200)];

describe("trayecto", () => {
  const t = medir(ELE);
  it("mide, ubica y rebana con sus extremos", () => {
    expect(t.metros).toBeGreaterThan(495);
    expect(t.metros).toBeLessThan(505);
    expect(puntoEn(t, -50)).toEqual(ELE[0]);
    expect(puntoEn(t, 9999)).toEqual(ELE[2]);
    const r = rebanar(t, 100, 300);
    expect(r).toHaveLength(3);
    expect(medir(r).metros).toBeCloseTo(200, 0);
  });
  it("el rumbo es norte, luego este, y en la esquina va entre los dos", () => {
    expect(rumboEn(t, 100)).toBeCloseTo(0, 0);
    expect(rumboEn(t, 400)).toBeCloseTo(90, 0);
    const esquina = rumboEn(t, t.acum[1] as number)!;
    expect(esquina).toBeGreaterThan(20);
    expect(esquina).toBeLessThan(80);
    expect(rumboEntre(p(0, 0), p(-10, 0))).toBeCloseTo(270, 0);
  });
  it("proyecta sobre el tramo más cercano sin regresar a lo recorrido", () => {
    const x = proyectar(t, p(12, 120));
    expect(x.metros).toBeCloseTo(120, -1);
    expect(x.distancia).toBeCloseTo(12, -1);
    expect(proyectar(t, p(2, 120), 300).metros).toBeGreaterThanOrEqual(299);
  });
});

describe("giro y celda", () => {
  it("gira por el lado corto y elige la celda según el giro del mapa", () => {
    expect(giro(350, 10)).toBe(20);
    expect(giro(10, 350)).toBe(-20);
    expect(celdaDeRumbo(90, 0)).toEqual({ celda: 9, resto: 0 });
    expect(celdaDeRumbo(90, 90).celda).toBe(0);
    expect(celdaDeRumbo(357, 0).celda).toBe(0);
    expect(celdaDeRumbo(357, 0).resto).toBeCloseTo(-3);
    expect(celdaDeRumbo(14, 0).resto).toBeCloseTo(4);
  });
});

describe("avisos del GPS", () => {
  it("el temblor no mueve; un avance real o una velocidad real, sí", () => {
    expect(esVibracion(p(0, 0), p(6, 5), 12, 0)).toBe(true);
    expect(esVibracion(p(0, 0), p(18, 0), 40, null)).toBe(true);
    expect(esVibracion(p(0, 0), p(18, 0), 8, null)).toBe(false);
    expect(esVibracion(p(0, 0), p(8, 0), 12, 6)).toBe(false);
  });
  it("el tramo dura lo que pasó entre avisos; un hueco largo o un salto imposible no se recorre", () => {
    expect(duracionTramo(0, 20_000, 150)).toBeCloseTo(21_200);
    expect(duracionTramo(0, 600_000, 900)).toBeNull();
    expect(duracionTramo(0, 20_000, 3_000)).toBeNull();
    expect(duracionTramo(null, null, 100)).toBeGreaterThan(10_000);
  });
});

describe("velocidad y llegada", () => {
  it("exige 30 s y 80 m vistos, y solo mira los últimos minutos", () => {
    expect(velocidadReciente([{ atMs: 0, metros: 0 }])).toBeNull();
    expect(velocidadReciente([{ atMs: 0, metros: 0 }, { atMs: 20_000, metros: 150 }])).toBeNull();
    expect(velocidadReciente([{ atMs: 0, metros: 0 }, { atMs: 60_000, metros: 20 }])).toBeNull();
    expect(velocidadReciente([{ atMs: 0, metros: 0 }, { atMs: 600_000, metros: 100 }, { atMs: 660_000, metros: 580 }])).toBeCloseTo(8);
  });
  it("sin calle o sin velocidad no hay hora", () => {
    expect(segundosParaLlegar(800, true, 8)).toBe(100);
    expect(segundosParaLlegar(800, false, 8)).toBeNull();
    expect(segundosParaLlegar(800, true, null)).toBeNull();
  });
});

const trazo: Trazo = { coords: ELE, metros: 500, porCalle: true, tramos: [{ coords: [p(-8, 0), ...ELE], porCalle: true, metros: 508 }] };
const linea = (en: LngLat, desdeMs: number): LineaMapa => ({ id: "rep:1", sigueA: "rep:1", desde: c(en), hasta: c(ELE[2]!), desdeMs });

describe("ruta viva", () => {
  const inicio = linea(p(-8, 0), 0);
  const con = () => {
    const { estado, falta } = avanzar(undefined, inicio);
    expect(falta).toBe(true);
    return { ...estado, ruta: rutaDeTrazo("rep:1", trazo, pingDe(inicio.desde, 0)) };
  };
  it("sale desde la calle, no desde la banqueta", () => {
    expect(con().ruta!.trayecto.coords[0]).toEqual(ELE[0]);
  });
  it("cada aviso baja la distancia sobre la misma ruta, sin pedir otra, y no retrocede", () => {
    const a = avanzar(con(), linea(p(4, 100), 20_000));
    expect(a.falta).toBe(false);
    expect(metrosRestantes(a.estado.ruta!)[0]).toBeCloseTo(400, -1);
    const b = avanzar(a.estado, linea(p(50, 203), 40_000));
    expect(b.estado.ruta!.velocidadMps).toBeCloseTo(6.25, 0);
    expect(avanzar(b.estado, linea(p(45, 200), 50_000)).estado.ruta!.avance).toBe(b.estado.ruta!.avance);
  });
  it("fuera de la ruta pide otra y conserva la que tenía; con otro destino la suelta", () => {
    const d = avanzar(con(), linea(p(-200, 100), 20_000));
    expect(d.falta).toBe(true);
    expect(d.estado.ruta).not.toBeNull();
    expect(avanzar(con(), { ...inicio, hasta: c(p(0, 900)) }).estado.ruta).toBeNull();
  });
  it("con varias paradas da los metros de cada una", () => {
    const r = rutaDeTrazo("x", { coords: ELE, metros: 500, porCalle: true, tramos: [{ coords: ELE.slice(0, 2), porCalle: true, metros: 200 }, { coords: ELE.slice(1), porCalle: true, metros: 300 }] }, "x");
    expect(metrosRestantes(r).map((m) => Math.round(m / 10) * 10)).toEqual([200, 500]);
  });
});

describe("geoRutas", () => {
  const l = linea(ELE[0]!, 0);
  it("sin ruta calculada, la recta marcada como no-calle", () => {
    const g = geoRutas([l], new Map());
    expect(g.features.map((f) => [f.properties.hecho, f.properties.calle])).toEqual([[false, false]]);
  });
  it("lo recorrido sale de lo que se vio pasar; lo pendiente arranca en la moto y pasa por la última posición", () => {
    const r = { ...rutaDeTrazo("rep:1", { ...trazo, tramos: [{ coords: ELE, porCalle: true, metros: 500 }] }, pingDe(l.desde, 0)), avance: 100 };
    const g = geoRutas([l], new Map([["rep:1", r]]), () => ({ rastro: [p(0, 0), p(0, 40)], porCubrir: [p(0, 40), p(0, 100)] }));
    expect(g.features.map((f) => f.properties.hecho)).toEqual([true, false]);
    expect(g.features[1]!.geometry.coordinates[0]).toEqual(p(0, 40));
    expect(g.features[1]!.geometry.coordinates.at(-1)).toEqual(ELE[2]);
  });
  it("con uno tocado, los demás se suavizan; un pedido enciende la ruta que pasa por él", () => {
    const otra = { ...l, id: "rep:2", sigueA: "rep:2", toca: ["pedido:9"] };
    const suaves = (foco: string | null) => geoRutas([l, otra], new Map(), undefined, foco).features.map((f) => f.properties.suave);
    expect(suaves(null)).toEqual([false, false]);
    expect(suaves("rep:1")).toEqual([false, true]);
    expect(suaves("pedido:9")).toEqual([true, false]);
    expect(suaves("pedido:sin-ruta")).toEqual([false, false]);
  });
});

describe("imágenes y estilo", () => {
  it("lee el ancla en píxeles o fracciones y cae al centro", () => {
    expect(anclaDe({ lugares: { casa: { ancla: { x: 160, y: 240 } } } }, "casa", 320)).toEqual([0.5, 0.75]);
    expect(anclaDe({ "local.webp": { ancla: [0.5, 0.8] } }, "local", 320)).toEqual([0.5, 0.8]);
    expect(anclaDe({}, "bolsa", 320)).toEqual([0.5, 0.5]);
  });
  it("el estilo propio usa solo las teselas que ya se usaban y letras de 12 o más", () => {
    for (const oscuro of [false, true]) {
      const e = estiloAtiende(() => "hsl(224, 76%, 48%)", oscuro);
      expect(new Set(e.layers.map((x) => x.id)).size).toBe(e.layers.length);
      expect(JSON.stringify(e.sources)).toContain("tiles.openfreemap.org");
      for (const x of e.layers) {
        if (x.type !== "symbol") continue;
        const t = x.layout?.["text-size"] as number | unknown[];
        const medidas = Array.isArray(t) ? t.slice(3).filter((_, i) => i % 2 === 1) : [t];
        expect(Math.min(...(medidas as number[]))).toBeGreaterThanOrEqual(12);
      }
    }
  });
});
