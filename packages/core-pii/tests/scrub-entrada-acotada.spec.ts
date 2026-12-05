// El scrub de logs debe costar en proporcion a lo que va a conservar (el tope `maxLargo`), no al tamano de la entrada: un texto enorme
// (p. ej. la ruta de una solicitud rechazada) se recorta ANTES de aplicar los patrones. El margen de tiempo es amplio a proposito.
import { describe, expect, it } from "vitest";
import { OPCIONES_LOGS, scrubTexto, scrubValor } from "../src/scrub.ts";

const MARGEN_MS = 1_500;
const medir = <T>(f: () => T): { ms: number; valor: T } => {
  const t0 = performance.now();
  const valor = f();
  return { ms: performance.now() - t0, valor };
};

describe("scrub con tope: la entrada se acota antes de aplicar los patrones", () => {
  it.each([
    ["segmentos cortos separados por guion", "a-".repeat(20_000)],
    ["una corrida larga de letras y puntos", "a.".repeat(20_000)],
    ["digitos y espacios", "1 ".repeat(20_000)],
  ])("%s: termina pronto y respeta el tope", (_nombre, texto) => {
    const { ms, valor } = medir(() => scrubTexto(`/auth/${texto}`, OPCIONES_LOGS));
    expect(valor.length).toBeLessThanOrEqual(OPCIONES_LOGS.maxLargo!);
    expect(ms).toBeLessThan(MARGEN_MS);
  });

  it("tambien dentro de un objeto (lo que recibe el logger)", () => {
    const { ms, valor } = medir(() => scrubValor({ reason: "origen", path: `/auth/${"a-".repeat(20_000)}` }, OPCIONES_LOGS) as { path: string });
    expect(valor.path.length).toBeLessThanOrEqual(OPCIONES_LOGS.maxLargo!);
    expect(ms).toBeLessThan(MARGEN_MS);
  });
});

describe("scrub con tope: lo que se conserva sigue redactado", () => {
  // Valores de prueba armados en ejecucion (ninguno es una credencial real).
  const correo = ["persona", "ejemplo.test"].join("@");
  const largo = OPCIONES_LOGS.maxLargo!;

  it("un correo al principio de un texto enorme se redacta igual", () => {
    const salida = scrubTexto(`contacto ${correo} ${"x ".repeat(10_000)}`, OPCIONES_LOGS);
    expect(salida).toContain("[correo]");
    expect(salida).not.toContain(correo);
  });

  it("un correo que cruza el tope no deja su mitad visible", () => {
    const relleno = "palabra ".repeat(1_000).slice(0, largo - 8);
    const salida = scrubTexto(`${relleno}${correo} ${"x ".repeat(10_000)}`, OPCIONES_LOGS);
    expect(salida.length).toBeLessThanOrEqual(largo);
    expect(salida).not.toContain("persona");
  });

  it("una cadena larga tipo token que cruza el tope no deja su inicio visible", () => {
    const token = Array.from({ length: 3_000 }, (_, i) => "0123456789abcdef"[i % 16]).join("");
    const relleno = "palabra ".repeat(1_000).slice(0, largo - 20);
    const salida = scrubTexto(`${relleno}${token}`, OPCIONES_LOGS);
    expect(salida).not.toContain(token.slice(0, 16));
  });

  it("un texto corto no cambia de comportamiento (mismo resultado con y sin tope)", () => {
    const texto = `aviso a ${correo} con id 00000000-0000-4000-8000-000000000001`;
    expect(scrubTexto(texto, OPCIONES_LOGS)).toBe(scrubTexto(texto, { preservarUuid: true }));
  });

  it("sin tope el texto no se recorta", () => {
    const texto = "palabra ".repeat(2_000);
    expect(scrubTexto(texto)).toBe(texto);
  });
});
