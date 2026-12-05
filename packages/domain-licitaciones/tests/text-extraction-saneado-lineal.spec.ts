// El saneado de etiquetas (AE-04) debe costar en proporcion al tamano del texto: un documento con muchos signos de apertura y ninguno de cierre
// no puede detener la extraccion. El margen (2 s) es amplio: un recorrido lineal tarda milisegundos con estos tamanos.
import { describe, expect, it } from "vitest";
import { extractDocumentText } from "../src/text-extraction.ts";

const MARGEN_MS = 2_000;
const sanear = async (texto: string): Promise<string | null> => (await extractDocumentText(Buffer.from(texto), { filename: "bases.txt", mimeType: "text/plain" })).text;

async function medir(texto: string): Promise<{ ms: number; salida: string | null }> {
  const t0 = performance.now();
  const salida = await sanear(texto);
  return { ms: performance.now() - t0, salida };
}

describe("saneado de etiquetas: costo lineal", () => {
  it("muchos signos de apertura sin cierre", async () => {
    const texto = `inicio ${"<".repeat(120_000)}`;
    const { ms, salida } = await medir(texto);
    expect(salida).toBe(texto);
    expect(ms).toBeLessThan(MARGEN_MS);
  });

  it("muchas aperturas de bloque sin su cierre", async () => {
    const { ms, salida } = await medir(`inicio ${"<script>".repeat(30_000)} fin`);
    expect(salida).toBe("inicio  fin");
    expect(ms).toBeLessThan(MARGEN_MS);
  });

  it("muchos cierres incompletos seguidos de espacios", async () => {
    const { ms, salida } = await medir(`a<style>${"</style   ".repeat(30_000)}`);
    expect(salida?.startsWith("a")).toBe(true);
    expect(ms).toBeLessThan(MARGEN_MS);
  });
});

describe("saneado de etiquetas: mismo resultado que antes", () => {
  it.each([
    ["a<b>c</b>d", "acd"],
    ["uno <> dos", "uno <> dos"],
    ["a < b y c > d", "a  d"],
    ["x<<<i>y", "xy"],
    ["<SCRIPT type='x'>malo()</script  >bien", "bien"],
    ["<style>p{}</STYLE>bien<style>q{}</style>!", "bien!"],
    ["<script>sin cierre, se conserva el texto", "sin cierre, se conserva el texto"],
    ["<scripts>no es bloque</scripts>", "no es bloque"],
    ["<script>a</script>b<script>c", "bc"],
    ["<script>a</script x>b</script>c", "c"],
    ["sin etiquetas", "sin etiquetas"],
    ["cola <", "cola <"],
  ])("%s", async (entrada, esperado) => {
    expect(await sanear(entrada)).toBe(esperado);
  });
});
