// @vitest-environment jsdom
//
// GPS, orden sugerido y pantalla encendida del repartidor: reglas puras y el control con un GPS y una red simulados.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompartirUbicacion } from "../src/verticals/restaurantes/components/chofer/CompartirUbicacion.tsx";
import { usePantallaEncendida } from "../src/verticals/restaurantes/components/chofer/usePantallaEncendida.ts";
import { ENVIO_MOVIMIENTO_MS, ENVIO_QUIETO_MS, esperaDeEnvio, guardar, senalDebil, vigentes } from "../src/verticals/restaurantes/lib/envio-ubicacion.ts";
import type { LecturaGps } from "../src/verticals/restaurantes/lib/envio-ubicacion.ts";
import { ordenarPorCercania } from "../src/verticals/restaurantes/lib/paradas-client.ts";
import type { Parada } from "../src/verticals/restaurantes/lib/paradas-client.ts";
import { click, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

const lectura = (extra: Partial<LecturaGps> = {}): LecturaGps => ({ lat: 20.97, lng: -89.62, precisionM: 10, rumbo: null, velocidadMps: null, atMs: 0, ...extra });

describe("cuándo se envía y qué se guarda", () => {
  it("en movimiento cada 20 s, quieto cada minuto, la primera de inmediato", () => {
    expect(esperaDeEnvio(null, lectura())).toBe(0);
    expect(esperaDeEnvio(lectura(), lectura({ lat: 20.97005 }))).toBe(ENVIO_QUIETO_MS);
    expect(esperaDeEnvio(lectura(), lectura({ lat: 20.971 }))).toBe(ENVIO_MOVIMIENTO_MS);
    expect(esperaDeEnvio(lectura(), lectura({ velocidadMps: 6 }))).toBe(ENVIO_MOVIMIENTO_MS);
    expect(senalDebil(lectura({ precisionM: 900 }))).toBe(true);
  });

  it("guarda un punto cada 30 s y suelta lo que la API rechazaría por viejo", () => {
    let cola: readonly LecturaGps[] = [];
    for (let s = 0; s <= 900; s += 10) cola = guardar(cola, lectura({ atMs: s * 1000 }), s * 1000);
    expect(cola.length).toBeLessThanOrEqual(20);
    expect(cola.every((l) => 900_000 - l.atMs < 10 * 60_000)).toBe(true);
    expect(vigentes(cola, 3_600_000)).toEqual([]);
  });
});

describe("orden sugerido por cercanía", () => {
  const S = { lat: 20.97, lng: -89.62 };
  const parada = (orderId: string, lat: number | null): Parada => ({ orderId, destino: lat === null ? null : { lat, lng: -89.62, fuente: "cliente_ubicacion" }, sucursal: S });
  const paradas = [parada("lejos", 20.99), parada("cerca", 20.975), parada("medio", 20.98), parada("sin", null)];

  it("desde el restaurante o desde donde va; sin punto en el mapa se queda al final", () => {
    expect(ordenarPorCercania(["lejos", "sin", "cerca", "medio"], paradas, null)).toEqual({ ids: ["cerca", "medio", "lejos", "sin"], sugerido: true });
    expect(ordenarPorCercania(["lejos", "cerca", "medio"], paradas, { lat: 21, lng: -89.62 }).ids).toEqual(["lejos", "medio", "cerca"]);
  });

  it("no presume una sugerencia que no hizo: con una sola parada con punto o sin origen, el orden de siempre", () => {
    expect(ordenarPorCercania(["sin", "cerca"], paradas, null)).toEqual({ ids: ["sin", "cerca"], sugerido: false });
    expect(ordenarPorCercania(["lejos", "cerca"], paradas.map((p) => ({ ...p, sucursal: null })), null).sugerido).toBe(false);
  });
});

describe("CompartirUbicacion", () => {
  let rendered: RenderedComponent | undefined;
  let alLeer: PositionCallback;
  let alFallar: PositionErrorCallback;
  let opciones: PositionOptions | undefined;
  const parar = vi.fn();
  const T0 = Date.parse("2026-12-27T20:00:00Z");

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(T0);
    parar.mockClear();
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: { watchPosition: (a: PositionCallback, b: PositionErrorCallback, o: PositionOptions) => ((alLeer = a), (alFallar = b), (opciones = o), 1), getCurrentPosition: vi.fn(), clearWatch: parar },
    });
  });
  afterEach(() => {
    rendered?.unmount();
    rendered = undefined;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const esperar = (ms = 0) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
      for (let i = 0; i < 12; i++) await Promise.resolve();
    });
  const gps = async (lat: number, accuracy = 8) => {
    act(() => alLeer({ timestamp: Date.now(), coords: { latitude: lat, longitude: -89.62, accuracy, heading: null, speed: null } } as GeolocationPosition));
    await esperar();
  };
  const estado = () => document.querySelector('[data-testid="compartir-ubicacion"]')!.getAttribute("data-estado");
  function montar(responder: () => Response) {
    const red = vi.fn(async (_url: string, _init?: RequestInit) => responder());
    vi.stubGlobal("fetch", red);
    const posiciones: (LecturaGps | null)[] = [];
    rendered = renderComponent(<CompartirUbicacion apiBaseUrl="https://api.test" token="t" propertyId="p" enEntrega onPosicion={(l) => posiciones.push(l)} />);
    click(document.querySelector("button")!);
    const enviados = () => red.mock.calls.map(([, i]) => JSON.parse(String(i!.body)) as { lat: number; recordedAt: string });
    return { red, posiciones, enviados };
  }
  const ok = () => new Response(JSON.stringify({ resultado: "registrada", siguienteEnS: 10 }), { status: 201 });

  it("nada se envía hasta tener señal; con ella manda y dice hace cuánto; con entrega pide precisión alta", async () => {
    const { red, posiciones } = montar(ok);
    expect(estado()).toBe("buscando");
    expect(opciones?.enableHighAccuracy).toBe(true);
    await gps(20.97, 3000);
    expect(estado()).toBe("debil");
    expect(red).not.toHaveBeenCalled();
    await gps(20.97);
    expect(red).toHaveBeenCalledTimes(1);
    expect(estado()).toBe("bien");
    expect(posiciones.at(-1)).toMatchObject({ lat: 20.97 });
    click(document.querySelector("button")!);
    expect(parar).toHaveBeenCalled();
    expect(posiciones.at(-1)).toBeNull();
  });

  it("sin red guarda en memoria con su hora real y, al volver, manda primero la posición de ahora y luego lo guardado", async () => {
    let hayRed = false;
    const { enviados } = montar(() => {
      if (!hayRed) throw new TypeError("Failed to fetch");
      return ok();
    });
    const local = vi.spyOn(Storage.prototype, "setItem");
    await gps(20.97);
    expect(estado()).toBe("sin_red");
    await esperar(60_000);
    await gps(20.975);
    await esperar(15_000);
    expect(document.body.textContent).toContain("2 posiciones por enviar");
    hayRed = true;
    const antes = enviados().length;
    await esperar(60_000);
    await gps(20.98);
    await esperar(45_000);
    const trasVolver = enviados().slice(antes);
    expect(trasVolver.slice(0, 2).map((e) => e.lat)).toEqual([20.975, 20.97]);
    expect(trasVolver[1]!.recordedAt).toBe(new Date(T0).toISOString());
    expect(trasVolver.at(-1)!.lat).toBe(20.98);
    expect(document.body.textContent).not.toContain("por enviar");
    expect(estado()).toBe("bien");
    expect(local).not.toHaveBeenCalled();
    local.mockRestore();
  });

  it("permiso negado y sin turno se dicen y se deja de enviar", async () => {
    montar(ok);
    act(() => alFallar({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError));
    expect(estado()).toBe("aviso");
    expect(document.body.textContent).toContain("El teléfono no dio permiso");
    rendered?.unmount();
    montar(() => new Response("{}", { status: 403 }));
    await gps(20.97);
    expect(estado()).toBe("aviso");
    expect(parar).toHaveBeenCalled();
  });
});

describe("usePantallaEncendida", () => {
  let rendered: RenderedComponent | undefined;
  afterEach(() => {
    rendered?.unmount();
    rendered = undefined;
    Reflect.deleteProperty(navigator, "wakeLock");
  });
  function Sonda({ activa }: { activa: boolean }) {
    return <p>{usePantallaEncendida(activa) ? "encendida" : "normal"}</p>;
  }

  it("solo con entrega en curso; se suelta al terminar, y sin soporte no lo promete", async () => {
    const release = vi.fn(async () => undefined);
    const request = vi.fn(async () => ({ released: false, release, addEventListener: () => undefined }));
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
    rendered = renderComponent(<Sonda activa={false} />);
    await act(async () => undefined);
    expect(request).not.toHaveBeenCalled();
    rendered.unmount();
    rendered = renderComponent(<Sonda activa />);
    await act(async () => undefined);
    expect(document.body.textContent).toContain("encendida");
    rendered.unmount();
    expect(release).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(navigator, "wakeLock");
    rendered = renderComponent(<Sonda activa />);
    await act(async () => undefined);
    expect(document.body.textContent).toContain("normal");
  });
});
