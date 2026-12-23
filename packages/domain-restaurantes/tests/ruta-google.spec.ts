// Km reales del envio con Google Routes: se cobra la ruta de menos km y, si Google falla, la estimacion por calles. Sin red: `fetch` falso.
import { describe, expect, it, vi } from "vitest";
import { cotizarEnvio } from "../src/envio-pedido.ts";
import { crearMedidorRutaGoogle, type MedirRutaKm } from "../src/ruta-google.ts";
import type { RestaurantesRepository } from "../src/repository.ts";
import type { Branch } from "../src/types.ts";
import { buildRestaurantFixture } from "./fixtures.ts";

const A = { lat: 21.04831, lng: -89.63939 };
const B = { lat: 21.00818, lng: -89.62672 };
const responde = (cuerpo: unknown, status = 200) => vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(JSON.stringify(cuerpo), { status }));

describe("medidor de Google Routes", () => {
  it("elige la ruta de menos km entre las alternas y no manda mas que dos puntos", async () => {
    const f = responde({ routes: [{ distanceMeters: 7900 }, { distanceMeters: 6150 }, { distanceMeters: 8300 }] });
    expect(await crearMedidorRutaGoogle({ apiKey: "k", fetchImpl: f as never })(A, B)).toBe(6.15);
    const init = f.mock.calls[0]![1]!;
    const cuerpo = JSON.parse(String(init.body));
    expect(cuerpo).toMatchObject({ travelMode: "DRIVE", routingPreference: "TRAFFIC_UNAWARE", computeAlternativeRoutes: true, routeModifiers: { avoidTolls: true } });
    expect(cuerpo.destination).toEqual({ location: { latLng: { latitude: B.lat, longitude: B.lng } } });
    expect((init.headers as Record<string, string>)["X-Goog-FieldMask"]).toBe("routes.distanceMeters");
  });

  it("devuelve null (nunca lanza) con error HTTP, sin rutas, datos invalidos, red caida o tardanza", async () => {
    const motivos: string[] = [];
    const medir = (fetchImpl: unknown, timeoutMs?: number) => crearMedidorRutaGoogle({ apiKey: "k", fetchImpl: fetchImpl as never, alFallar: (m) => motivos.push(m), ...(timeoutMs ? { timeoutMs } : {}) })(A, B);
    expect(await medir(responde({}, 403))).toBeNull();
    expect(await medir(responde({}))).toBeNull();
    expect(await medir(responde({ routes: [{ distanceMeters: "6150" }, { distanceMeters: 0 }] }))).toBeNull();
    expect(await medir(vi.fn(async () => { throw new TypeError("fetch failed"); }))).toBeNull();
    expect(await medir((_u: unknown, i: RequestInit) => new Promise((_r, no) => i.signal!.addEventListener("abort", () => no(i.signal!.reason))), 5)).toBeNull();
    expect(motivos).toEqual(["http_403", "sin_ruta", "sin_ruta", "red", "timeout"]);
  });
});

describe("cobro del envio con la ruta real", () => {
  const TARIFA = { base: 40, kmIncluidos: 4, precioKmAdicional: 7, recargoLluvia: 10, kmMaximo: null };
  async function cotizar(medirRutaKm: MedirRutaKm | undefined, extra: Record<string, unknown> = { ubicacion: B }) {
    const fx = buildRestaurantFixture();
    await fx.repo.guardarTarifaEnvio(fx.organizationId, fx.propertyId, TARIFA);
    const branch = { ...(await fx.repo.findBranch(fx.organizationId, { slug: "fco-montejo" }))!, ...A } as Branch;
    const repo = Object.assign(fx.repo, medirRutaKm ? { medirRutaKm } : {}) as RestaurantesRepository;
    return cotizarEnvio(repo, { organizationId: fx.organizationId, branch, canal: "domicilio", ...extra });
  }

  it("cobra los km de Google y guarda la estimacion propia, no la distancia de Google", async () => {
    const medir = vi.fn(async () => 7.2);
    const envio = await cotizar(medir);
    expect(medir).toHaveBeenCalledWith(A, B);
    expect(envio).toMatchObject({ estado: "cobrado", monto: 68, kmCobrados: 8, fuenteDistancia: "ruta_google" });
    expect(envio).toHaveProperty("distanciaKm", 6.05);
  });

  it("si Google no contesta, o no hay llave, cobra la estimacion", async () => {
    for (const medir of [async () => null, undefined]) {
      expect(await cotizar(medir)).toMatchObject({ estado: "cobrado", monto: 61, kmCobrados: 7, fuenteDistancia: "pin_cliente" });
    }
  });

  it("no consulta a Google sin un punto de entrega", async () => {
    const medir = vi.fn(async () => 5);
    expect(await cotizar(medir, { colonia: "Sin registrar" })).toEqual({ estado: "por_confirmar", concepto: "Envío" });
    expect(medir).not.toHaveBeenCalled();
  });
});
