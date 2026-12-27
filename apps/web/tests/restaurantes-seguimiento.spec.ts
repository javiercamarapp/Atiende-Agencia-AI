// Seguimiento del cliente: reglas puras de la página (pasos, llegada que se puede sostener y puntos del mapa) y su cliente HTTP.
import { describe, expect, it, vi } from "vitest";
import { fetchSeguimiento, llegadaDe, pasosSeguimiento, urlSeguimiento } from "../src/verticals/restaurantes/lib/seguimiento-client.ts";
import type { Seguimiento } from "../src/verticals/restaurantes/lib/seguimiento-client.ts";
import { geometriaSeguimiento } from "../src/verticals/restaurantes/pages/Seguimiento.tsx";

import { restaurantesSeguimiento } from "@atiende/ui/i18n/restaurantes/seguimiento";
import { textoGps } from "../src/verticals/restaurantes/components/envivo/TarjetaRepartidor.tsx";
import { fetchEnVivo } from "../src/verticals/restaurantes/mapas-client.ts";
import type { EnVivo, RepartidorVivo } from "../src/verticals/restaurantes/mapas-client.ts";
import { geometria } from "../src/verticals/restaurantes/pages/EnVivo.tsx";

const AHORA = Date.parse("2026-12-27T20:00:00Z");
const S: Seguimiento = {
  restaurante: "Prueba", sucursalNombre: null, paso: "en_camino", conProblema: false, recibidoAt: "2026-12-27T19:20:00Z", salioAt: "2026-12-27T19:50:00Z", llegadaEstimadaAt: null, venceAt: "2026-12-28T01:00:00Z",
  sucursal: { lat: 20.97, lng: -89.62 }, destino: { lat: 20.98, lng: -89.61, aproximado: true }, otraEntrega: false,
  repartidor: { nombre: "Ramiro", ubicacion: { lat: 20.975, lng: -89.615, rumbo: 40, recordedAt: "2026-12-27T19:59:50Z", antiguedadS: 10 } }, demostracion: false,
};

describe("llegada", () => {
  it("por la ruta solo con posición reciente", () => {
    const exacto = { ...S, destino: { lat: 20.98, lng: -89.61, aproximado: false } };
    expect(llegadaDe(exacto, 290, AHORA)).toEqual({ tipo: "minutos", minutos: 5 });
    // Los segundos se cuentan desde el aviso del GPS, no desde que se abre la página.
    expect(llegadaDe(exacto, 290, AHORA, 60)).toEqual({ tipo: "minutos", minutos: 4 });
    // Sin conexión un rato: la posición ya no sostiene los minutos y la moto se atenúa.
    expect(llegadaDe(exacto, 290, AHORA, 130)).toEqual({ tipo: "sin_dato" });
    expect(geometriaSeguimiento(exacto, { domicilio: "", repartidor: "" }, true).puntos.at(-1)).toMatchObject({ id: "repartidor", desactualizado: true });
    // El centro de la colonia no es su puerta.
    expect(llegadaDe(S, 290, AHORA)).toEqual({ tipo: "sin_dato" });
    // Mientras hace otra entrega no llega posición: queda la hora prometida.
    const otra = { ...exacto, otraEntrega: true, llegadaEstimadaAt: "2026-12-27T20:10:00Z", repartidor: { nombre: "R", ubicacion: null } };
    expect(llegadaDe(otra, 290, AHORA).tipo).toBe("hora");
    expect(geometriaSeguimiento(otra, { domicilio: "", repartidor: "" })).toMatchObject({ puntos: [{ id: "restaurante" }, { id: "domicilio" }], lineas: [] });
    const vieja = { ...exacto, repartidor: { nombre: "R", ubicacion: { ...S.repartidor!.ubicacion!, antiguedadS: 400 } } };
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

describe("recorrido de demostración en el panel", () => {
  const t = (clave: string) => (restaurantesSeguimiento as Record<string, unknown>)[clave] as string ?? clave;
  const r: RepartidorVivo = { userId: "u", nombre: "Ficticio", pedidosAbiertos: 1, estadoUbicacion: "reciente", ubicacion: { lat: 20.97, lng: -89.62, precisionM: null, rumbo: 90, velocidadMps: 7, orderId: null, recordedAt: "2026-12-27T20:00:00Z", antiguedadS: 0 } as RepartidorVivo["ubicacion"] };
  const vivo = (x: RepartidorVivo): EnVivo => ({ propertyId: "p", generadoAt: "", sucursal: null, pedidos: [], repartidores: [x] });

  it("se dice en el texto del repartidor (nunca «GPS hace…») y junto a su moto; uno real no lleva la etiqueta", () => {
    expect(textoGps(t, { ...r, demostracion: true })).toBe("Recorrido de demostración");
    expect(geometria(t, vivo({ ...r, demostracion: true }), "todos", undefined).puntos[0]!.nota).toBe("demostración");
    expect(textoGps(t, r)).not.toContain("demostración");
    expect(geometria(t, vivo(r), "todos", undefined).puntos[0]!.nota).toBeUndefined();
  });

  it("solo se piden desde la pantalla que lo dice", async () => {
    const f = vi.fn(async (_u: string) => new Response(JSON.stringify({ disponible: true })));
    await fetchEnVivo(f as unknown as typeof fetch, "https://api.test", "t", "p");
    await fetchEnVivo(f as unknown as typeof fetch, "https://api.test", "t", "p", undefined, true);
    expect(f.mock.calls.map(([u]) => String(u).split("/en-vivo")[1])).toEqual(["", "?demostracion=1"]);
  });
});
