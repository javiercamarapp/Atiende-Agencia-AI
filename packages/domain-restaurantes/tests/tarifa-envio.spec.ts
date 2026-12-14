// Costo de envio por distancia (migracion 115): la cuenta pura que comparten la cotizacion, el pedido y la vista previa del panel.
// Tabulador del grupo Sandrito's / Dirty Chicken / Salamanca Express (14-dic-2026): hasta 4 km $40; +$7 por km adicional; +$10 si llueve.
import { describe, expect, it } from "vitest";
import { calcularCargoEnvio, kmCobrables, tabuladorEnvio, tarifaEnvioValida, type TarifaEnvio } from "../src/tarifa-envio.ts";

const GRUPO: TarifaEnvio = { base: 40, kmIncluidos: 4, precioKmAdicional: 7, recargoLluvia: 10, kmMaximo: null };

describe("tabulador completo del grupo (sin lluvia y con lluvia)", () => {
  it.each([
    [1, 40, 50],
    [2, 40, 50],
    [3, 40, 50],
    [4, 40, 50],
    [5, 47, 57],
    [6, 54, 64],
    [7, 61, 71],
    [8, 68, 78],
    [9, 75, 85],
    [10, 82, 92],
  ])("%i km: $%i sin lluvia, $%i con lluvia", (km, seco, mojado) => {
    expect(calcularCargoEnvio(GRUPO, km, false)).toEqual({ tipo: "cobrar", monto: seco, kmCobrados: km, conLluvia: false });
    expect(calcularCargoEnvio(GRUPO, km, true)).toEqual({ tipo: "cobrar", monto: mojado, kmCobrados: km, conLluvia: true });
  });

  it("la vista previa del panel (4 a 10 km) da los mismos montos", () => {
    expect(tabuladorEnvio(GRUPO)).toEqual([
      { km: 4, monto: 40, montoConLluvia: 50 },
      { km: 5, monto: 47, montoConLluvia: 57 },
      { km: 6, monto: 54, montoConLluvia: 64 },
      { km: 7, monto: 61, montoConLluvia: 71 },
      { km: 8, monto: 68, montoConLluvia: 78 },
      { km: 9, monto: 75, montoConLluvia: 85 },
      { km: 10, monto: 82, montoConLluvia: 92 },
    ]);
  });
});

describe("redondeo de la distancia hacia arriba", () => {
  it.each([
    [0, 0],
    [0.3, 1],
    [3.99, 4],
    [4, 4],
    [4.004, 4],
    [4.01, 5],
    [4.6, 5],
    [9.2, 10],
  ])("%f km se cobra como %i km", (distancia, km) => {
    expect(kmCobrables(distancia)).toBe(km);
  });

  it("el ruido de punto flotante no cobra un km de mas", () => {
    expect(calcularCargoEnvio(GRUPO, 4.0000001, false)).toMatchObject({ monto: 40, kmCobrados: 4 });
  });

  it("4.1 km cobra el km 5 ($47)", () => {
    expect(calcularCargoEnvio(GRUPO, 4.1, false)).toMatchObject({ monto: 47, kmCobrados: 5 });
  });

  it("una distancia negativa o no finita no se cobra (lanza)", () => {
    expect(() => kmCobrables(-1)).toThrow(RangeError);
    expect(() => kmCobrables(Number.NaN)).toThrow(RangeError);
    expect(() => calcularCargoEnvio(GRUPO, Number.POSITIVE_INFINITY, false)).toThrow(RangeError);
  });
});

describe("km maximo: sin cobertura, nunca un precio inventado", () => {
  const conTope: TarifaEnvio = { ...GRUPO, kmMaximo: 10 };

  it("en el km maximo todavia se cobra", () => {
    expect(calcularCargoEnvio(conTope, 10, true)).toEqual({ tipo: "cobrar", monto: 92, kmCobrados: 10, conLluvia: true });
  });

  it("10.3 km se redondea a 11 y queda fuera de cobertura", () => {
    expect(calcularCargoEnvio(conTope, 10.3, false)).toEqual({ tipo: "fuera_de_cobertura", kmCobrados: 11, kmMaximo: 10 });
  });

  it("la vista previa marca sin precio los km fuera de cobertura", () => {
    expect(tabuladorEnvio({ ...GRUPO, kmMaximo: 8 }, 7, 10)).toEqual([
      { km: 7, monto: 61, montoConLluvia: 71 },
      { km: 8, monto: 68, montoConLluvia: 78 },
      { km: 9, monto: null, montoConLluvia: null },
      { km: 10, monto: null, montoConLluvia: null },
    ]);
  });
});

describe("lluvia", () => {
  it("sin recargo configurado, la lluvia no cambia el monto", () => {
    const sinRecargo: TarifaEnvio = { ...GRUPO, recargoLluvia: null };
    expect(calcularCargoEnvio(sinRecargo, 6, true)).toEqual({ tipo: "cobrar", monto: 54, kmCobrados: 6, conLluvia: false });
    expect(tabuladorEnvio(sinRecargo, 4, 5)).toEqual([
      { km: 4, monto: 40, montoConLluvia: null },
      { km: 5, monto: 47, montoConLluvia: null },
    ]);
  });

  it("un recargo de 0 no marca el pedido como con lluvia", () => {
    expect(calcularCargoEnvio({ ...GRUPO, recargoLluvia: 0 }, 6, true)).toMatchObject({ monto: 54, conLluvia: false });
  });
});

describe("montos con centavos y km incluidos no enteros", () => {
  it("redondea el monto a centavos", () => {
    expect(calcularCargoEnvio({ base: 35.5, kmIncluidos: 3, precioKmAdicional: 6.25, recargoLluvia: 9.99, kmMaximo: null }, 5, true)).toMatchObject({ monto: 57.99 });
  });

  it("con 4.5 km incluidos, 5 km ya cobra un km adicional", () => {
    expect(calcularCargoEnvio({ ...GRUPO, kmIncluidos: 4.5 }, 4.8, false)).toMatchObject({ monto: 47, kmCobrados: 5 });
  });
});

describe("validacion de la tarifa (mismo criterio que el CHECK de la 115)", () => {
  it("acepta la del grupo y una tarifa en cero", () => {
    expect(tarifaEnvioValida(GRUPO)).toBe(true);
    expect(tarifaEnvioValida({ base: 0, kmIncluidos: 0, precioKmAdicional: 0, recargoLluvia: null, kmMaximo: null })).toBe(true);
  });

  it.each([
    ["base negativa", { ...GRUPO, base: -1 }],
    ["precio por km negativo", { ...GRUPO, precioKmAdicional: -7 }],
    ["recargo negativo", { ...GRUPO, recargoLluvia: -10 }],
    ["km maximo en cero", { ...GRUPO, kmMaximo: 0 }],
    ["km maximo menor que los incluidos", { ...GRUPO, kmMaximo: 3 }],
    ["base no finita", { ...GRUPO, base: Number.NaN }],
  ])("rechaza %s", (_que, tarifa) => {
    expect(tarifaEnvioValida(tarifa as TarifaEnvio)).toBe(false);
  });
});
