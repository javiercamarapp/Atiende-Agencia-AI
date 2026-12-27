// Recorridos por calle del mapa (portados de Skipper): la red respeta el sentido de circulacion, el trazado nunca falla (sin teselas
// cae a la recta marcada `porCalle: false`) y las lineas del mapa distinguen tramo por calle de tramo recto.
import { describe, expect, it } from "vitest";
import { Red, cuantasTeselas, teselasDeCaja, trazarRuta, metrosEntre, type LngLat, type Segmento } from "../src/components/mapa/calles";
import { claveLinea, geoLineas } from "../src/components/mapa/MapaBase";

// Cuadricula de 3x3 calles de ~110 m en el centro de Merida.
const O: LngLat = [-89.624, 20.967];
const PASO = 0.001;
const p = (i: number, j: number): LngLat => [O[0] + i * PASO, O[1] + j * PASO];
function cuadricula(sentidoFila1: -1 | 0 | 1 = 0): Segmento[] {
  const segs: Segmento[] = [];
  for (let j = 0; j <= 2; j++) for (let i = 0; i < 2; i++) segs.push({ a: p(i, j), b: p(i + 1, j), sentido: j === 1 ? sentidoFila1 : 0, puente: false, kmh: 28 });
  for (let i = 0; i <= 2; i++) for (let j = 0; j < 2; j++) segs.push({ a: p(i, j), b: p(i, j + 1), sentido: 0, puente: false, kmh: 28 });
  return segs;
}

describe("Red de calles", () => {
  it("encuentra el camino por la cuadricula (mas largo que la recta, nunca la cruza en diagonal)", () => {
    const red = new Red(cuadricula(), O);
    const r = red.ruta(p(0, 0), p(2, 2));
    expect(r).not.toBeNull();
    const recta = metrosEntre(p(0, 0), p(2, 2));
    expect(r!.metros).toBeGreaterThan(recta * 1.3);
    expect(r!.coords.length).toBeGreaterThan(2);
  });

  it("respeta el sentido unico: no recorre la fila 1 en contra", () => {
    const red = new Red(cuadricula(1), O);
    // De (2,1) a (0,1) por la fila 1 seria en contra del sentido: debe rodear por otra fila.
    const r = red.ruta(p(2, 1), p(0, 1));
    expect(r).not.toBeNull();
    expect(r!.metros).toBeGreaterThan(metrosEntre(p(2, 1), p(0, 1)) * 1.5);
  });

  it("un punto lejos de la red no tiene camino", () => {
    const red = new Red(cuadricula(), O);
    expect(red.ruta(p(0, 0), [O[0] + 0.05, O[1] + 0.05])).toBeNull();
  });
});

describe("trazarRuta", () => {
  it("sin teselas cae a la recta marcada porCalle: false (nunca inventa calles)", async () => {
    const falla = () => Promise.reject(new Error("sin red"));
    const t = await trazarRuta([p(0, 0), p(1, 1.37)], { bajar: falla, bajarJson: falla });
    expect(t.porCalle).toBe(false);
    expect(t.tramos).toHaveLength(1);
    expect(t.coords).toEqual([p(0, 0), p(1, 1.37)]);
  });
});

describe("geoLineas", () => {
  const linea = { id: "ped-1", desde: { lat: 20.967, lng: -89.624 }, hasta: { lat: 20.969, lng: -89.622 } };

  it("sin trazo dibuja la recta como tramo no-calle", () => {
    const g = geoLineas([linea]);
    expect(g.features).toHaveLength(1);
    expect(g.features[0]!.properties).toEqual({ id: "ped-1", calle: false });
  });

  it("con trazo usa un tramo por parte y marca cuales siguen calles", () => {
    const trazo = {
      coords: [],
      metros: 400,
      porCalle: false,
      tramos: [
        { coords: [p(0, 0), p(1, 0), p(1, 1)], porCalle: true, metros: 220 },
        { coords: [p(1, 1), p(2, 2)], porCalle: false, metros: 180 },
      ],
    };
    const g = geoLineas([linea], new Map([[claveLinea(linea), trazo]]));
    expect(g.features.map((f) => f.properties.calle)).toEqual([true, false]);
    expect(g.features[0]!.geometry.coordinates).toHaveLength(3);
  });
});

describe("destinos lejanos", () => {
  it("cuantasTeselas cuenta lo mismo que la lista y no la arma para una caja enorme o invalida", () => {
    const caja: [number, number, number, number] = [-89.7, 20.9, -89.55, 21.05];
    expect(cuantasTeselas(caja, 14)).toBe(teselasDeCaja(caja, 14).length);
    expect(cuantasTeselas([-179, -84, 179, 84], 14)).toBeGreaterThan(100_000_000);
    expect(cuantasTeselas([0, 0, Number.NaN, 1], 14)).toBe(Infinity);
  });
  it("una ruta al otro lado del mundo cae a la recta sin bajar teselas", async () => {
    let bajadas = 0;
    const t = performance.now();
    const r = await trazarRuta([O, [139.7, 35.6]], { bajar: async () => ((bajadas += 1), null as never), bajarJson: async () => ((bajadas += 1), {}) });
    expect(r.porCalle).toBe(false);
    expect(bajadas).toBe(0);
    expect(performance.now() - t).toBeLessThan(500);
  });
});
