// Topes de lo que cuesta dinero o llega a otras personas: mediciones de ruta, llamadas de prueba de voz y avisos que nacen de un reporte anonimo del navegador.
import { describe, expect, it, vi } from "vitest";
import { conTopeDiario, topeDeRutasPorDia } from "../src/production/repo-restaurantes.ts";
import { rutaDeLaApp } from "../src/routes/errores-navegador.ts";

const A = { lat: 20.9, lng: -89.6 };

describe("mediciones de ruta", () => {
  it("al llegar al tope (o si no se puede contar) no se mide y se usa la estimacion", async () => {
    const medir = vi.fn(async () => 5);
    let quedan = 2;
    const conTope = conTopeDiario(medir, 2, async () => quedan-- > 0);
    expect([await conTope(A, A), await conTope(A, A), await conTope(A, A)]).toEqual([5, 5, null]);
    expect(medir).toHaveBeenCalledTimes(2);
    const roto = conTopeDiario(medir, 2, async () => Promise.reject(new Error("sin contador")));
    expect(await roto(A, A)).toBeNull();
    expect(medir).toHaveBeenCalledTimes(2);
  });
  it("el tope se puede ajustar y un valor invalido no lo quita", () => {
    expect(topeDeRutasPorDia({})).toBe(1_000);
    expect(topeDeRutasPorDia({ GOOGLE_ROUTES_MAX_DIA: "50" })).toBe(50);
    expect(topeDeRutasPorDia({ GOOGLE_ROUTES_MAX_DIA: "0" })).toBe(1_000);
  });
});

describe("ruta de un reporte anonimo en un aviso saliente", () => {
  it("solo rutas de la aplicacion, sin texto libre", () => {
    expect(rutaDeLaApp("/restaurantes/mi-taqueria/pedidos")).toBe("/restaurantes/:cuenta/pedidos");
    expect(rutaDeLaApp("/superadmin/operacion")).toBe("/superadmin/operacion");
    expect(rutaDeLaApp("/llame-ya/a-este-numero")).toBe("/:otra");
    expect(rutaDeLaApp("/restaurantes/x/Visite.ejemplo.com")).toBe("/restaurantes/:cuenta/:id");
  });
});
