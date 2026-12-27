// Seguimiento del cliente: reglas puras de la página (pasos, llegada que se puede sostener y puntos del mapa) y su cliente HTTP.
import { describe, expect, it, vi } from "vitest";
import { fetchSeguimiento, llegadaDe, pasosSeguimiento, urlSeguimiento } from "../src/verticals/restaurantes/lib/seguimiento-client.ts";
import type { Seguimiento } from "../src/verticals/restaurantes/lib/seguimiento-client.ts";
import { geometriaSeguimiento } from "../src/verticals/restaurantes/pages/Seguimiento.tsx";

const AHORA = Date.parse("2026-12-27T20:00:00Z");
const S: Seguimiento = {
  restaurante: "Prueba", sucursalNombre: null, paso: "en_camino", conProblema: false, recibidoAt: "2026-12-27T19:20:00Z", salioAt: "2026-12-27T19:50:00Z", llegadaEstimadaAt: null, venceAt: "2026-12-28T01:00:00Z",
  sucursal: { lat: 20.97, lng: -89.62 }, destino: { lat: 20.98, lng: -89.61, aproximado: true }, viajeDirecto: true,
  repartidor: { nombre: "Ramiro", ubicacion: { lat: 20.975, lng: -89.615, rumbo: 40, recordedAt: "2026-12-27T19:59:50Z", antiguedadS: 10 } }, demostracion: false,
};

describe("llegada", () => {
  it("por la ruta solo con viaje directo y posición reciente", () => {
    expect(llegadaDe(S, 290, AHORA)).toEqual({ tipo: "minutos", minutos: 5 });
    expect(llegadaDe({ ...S, viajeDirecto: false }, 290, AHORA)).toEqual({ tipo: "sin_dato" });
    const vieja = { ...S, repartidor: { nombre: "R", ubicacion: { ...S.repartidor!.ubicacion!, antiguedadS: 400 } } };
    expect(llegadaDe(vieja, 290, AHORA)).toEqual({ tipo: "sin_dato" });
  });

  it("si no, la hora del restaurante; pasada, es retraso; sin ninguna, se dice", () => {
    expect(llegadaDe({ ...S, llegadaEstimadaAt: "2026-12-27T20:10:00Z" }, null, AHORA).tipo).toBe("hora");
    expect(llegadaDe({ ...S, llegadaEstimadaAt: "2026-12-27T19:55:00Z" }, null, AHORA).tipo).toBe("retraso");
    expect(llegadaDe(S, null, AHORA).tipo).toBe("sin_dato");
  });
});

it("cuatro pasos: «Entregado» nunca sale hecho", () => {
  expect(pasosSeguimiento("en_camino").map((p) => p.estado)).toEqual(["hecho", "hecho", "actual", "falta"]);
  expect(pasosSeguimiento("recibido").map((p) => p.estado)).toEqual(["actual", "falta", "falta", "falta"]);
});

it("el mapa solo pinta lo que mandó el servidor", () => {
  const textos = { domicilio: "Casa", repartidor: "Repartidor" };
  const con = geometriaSeguimiento(S, textos);
  expect(con.puntos.map((p) => [p.id, p.aproximado ?? false])).toEqual([["restaurante", false], ["domicilio", true], ["repartidor", false]]);
  expect(con.lineas).toHaveLength(1);
  const sin = geometriaSeguimiento({ ...S, repartidor: { nombre: "Ramiro", ubicacion: null }, sucursal: null, destino: null }, textos);
  expect(sin).toEqual({ puntos: [], lineas: [] });
});

it("el código viaja en el cuerpo, nunca en la ruta de la API; 404 es «terminó» y lo demás, error", async () => {
  const f = vi.fn(async (_u: string, _i?: RequestInit) => new Response("{}", { status: 404 }));
  expect(await fetchSeguimiento(f as unknown as typeof fetch, "https://api.test", "secreto")).toEqual({ estado: "ok", datos: { fin: true } });
  const [url, init] = f.mock.calls[0]!;
  expect(url).toBe("https://api.test/v1/seguimiento");
  expect(init).toMatchObject({ method: "POST", credentials: "omit", body: JSON.stringify({ codigo: "secreto" }) });
  await expect(fetchSeguimiento((async () => new Response("{}", { status: 503 })) as unknown as typeof fetch, "https://api.test", "x")).rejects.toThrow();
  expect(urlSeguimiento("https://sitio.test", "abc")).toBe("https://sitio.test/seguir/abc");
});
