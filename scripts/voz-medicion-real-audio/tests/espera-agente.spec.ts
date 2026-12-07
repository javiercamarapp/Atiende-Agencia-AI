// Cuando deja de esperar el cliente simulado a que el agente termine de hablar. Medicion E2E r4 (VZ04 c1 rep1, grabacion): tras un acuse («Claro, un momento.») el agente
// leyo un resumen de 15.3 s; la espera de «paciencia» tenia un tope de 12 s contados desde que EMPEZO a esperar, vencio con el agente todavia hablando y el cliente contesto
// encima del total («El total es de 160 y...»). Una persona no habla encima a los 12 s: el tope solo limita cuanto se espera a que el agente EMPIECE.
import { describe, expect, it } from "vitest";
import { TOPE_HABLA_AGENTE_MS, esperaTerminada } from "../espera-agente.ts";

const base = { desde: 0, maxMs: 12_000, callaMs: 1_400 };

describe("espera del cliente simulado al agente", () => {
  it("el agente aun no habla: se espera hasta el tope", () => {
    expect(esperaTerminada({ ...base, ahora: 11_900, primeraVoz: null, ultimaVoz: null })).toBe(false);
    expect(esperaTerminada({ ...base, ahora: 12_000, primeraVoz: null, ultimaVoz: null })).toBe(true);
  });

  it("el agente hablo y lleva callado mas de callaMs: termino su turno", () => {
    expect(esperaTerminada({ ...base, ahora: 5_000, primeraVoz: 1_000, ultimaVoz: 3_500 })).toBe(true);
    expect(esperaTerminada({ ...base, ahora: 5_000, primeraVoz: 1_000, ultimaVoz: 4_000 })).toBe(false);
  });

  it("el agente SIGUE hablando pasado el tope (resumen de 15 s): no se le habla encima", () => {
    expect(esperaTerminada({ ...base, ahora: 12_500, primeraVoz: 800, ultimaVoz: 12_480 })).toBe(false);
    expect(esperaTerminada({ ...base, ahora: 15_300, primeraVoz: 800, ultimaVoz: 15_290 })).toBe(false);
    // ...y termina cuando calla.
    expect(esperaTerminada({ ...base, ahora: 17_000, primeraVoz: 800, ultimaVoz: 15_300 })).toBe(true);
  });

  it("tope duro: un agente que no calla nunca no cuelga la medicion", () => {
    expect(esperaTerminada({ ...base, ahora: 800 + TOPE_HABLA_AGENTE_MS, primeraVoz: 800, ultimaVoz: 800 + TOPE_HABLA_AGENTE_MS - 10 })).toBe(true);
  });
});
