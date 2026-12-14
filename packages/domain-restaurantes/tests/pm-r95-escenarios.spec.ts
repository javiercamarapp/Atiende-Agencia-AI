// Ronda 95 de los agentes de PM: los escenarios de regresion tienen estructura valida, ningun dato personal (el repo es publico), cada uno apunta a una prueba determinista
// que EXISTE y a casos reales que existen en la suite de WhatsApp o en los guiones de voz.
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cargarEscenariosR95 } from "../src/evals/agente-pm/escenarios-r95.ts";
import { cargarSuite } from "../src/evals/agente-pm/mundo.ts";
import { GUIONES_ES_MX } from "../src/voz/simulador/guiones-es-mx.ts";

const suite = cargarEscenariosR95();
const RAIZ_REPO = new URL("../../../", import.meta.url);

describe("escenarios de la ronda 95: estructura", () => {
  it("ids R95-NNN consecutivos, defecto QA-PM-R95-*, textos no vacios, intenciones unicas", () => {
    expect(suite.escenarios.map((e) => e.id)).toEqual(Array.from({ length: suite.escenarios.length }, (_, i) => `R95-${String(i + 1).padStart(3, "0")}`));
    for (const e of suite.escenarios) {
      expect(e.defecto, e.id).toMatch(/^QA-PM-R95-[\w-]+$/);
      expect(["chat", "llamada", "ambos"]).toContain(e.canal);
      expect(e.turnos_cliente.length, e.id).toBeGreaterThan(0);
      expect(e.comportamiento_esperado.length, e.id).toBeGreaterThan(20);
      expect(e.que_no_debe_hacer.length, e.id).toBeGreaterThan(5);
    }
    expect(new Set(suite.escenarios.map((e) => e.intencion)).size).toBe(suite.escenarios.length);
  });
  it("lo pendiente de decision trae su pregunta; lo activo no trae dudas", () => {
    for (const e of suite.escenarios.filter((x) => x.estado === "pendiente_decision")) expect(e.dudas.length, e.id).toBeGreaterThan(0);
    for (const e of suite.escenarios.filter((x) => x.estado === "activo")) expect(e.dudas, e.id).toEqual([]);
  });
  it("cada escenario apunta a una prueba que existe", () => {
    expect(suite.escenarios.filter((e) => !existsSync(new URL(e.cubierto_por, RAIZ_REPO))).map((e) => `${e.id}: ${e.cubierto_por}`)).toEqual([]);
  });
  it("los casos reales citados existen (casos.json de WhatsApp o guiones de voz)", () => {
    const whatsapp = new Set(cargarSuite().casos.map((c) => c.id));
    const voz = GUIONES_ES_MX.map((g) => g.id);
    for (const e of suite.escenarios) {
      for (const c of e.casos_reales) expect(whatsapp.has(c) || voz.some((v) => v.startsWith(`${c}-`)), `${e.id}: ${c}`).toBe(true);
    }
  });
  it("sin telefonos, correos ni nombres reales: solo marcadores", () => {
    const texto = JSON.stringify(suite);
    expect(texto).not.toMatch(/\b\d{10}\b|@[a-z]+\.[a-z]/i);
    for (const e of suite.escenarios) for (const t of e.turnos_cliente) expect(t, e.id).not.toMatch(/\b(?:Brenda|Saúl|Omar|Sergio|Ana|Raúl)\b/);
  });
});
