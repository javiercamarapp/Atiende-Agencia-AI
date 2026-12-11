// Menu grande (PM: 278 productos, 228 nombres base y 50 keyterms). E2E r6 (P14): los 50 se llenaban en orden alfabetico (A-C) y «gringas» nunca llegaba al STT, que oia «brindis».
// Con un menu que no cabe, los terminos son PALABRAS distintivas (familias de platillos y los que quedarian sin ninguna) y, solo con la bandera, apellidos frecuentes de Yucatan para el nombre del cliente.
import { describe, expect, it } from "vitest";
import { keytermsElevenLabs } from "@atiende/voice-core";
import { buildPmSeedPlan } from "../src/seed/pm-demo.ts";
import { buildInMemoryPmWorld } from "../src/seed/pm-world.ts";
import { loadSeedInputs } from "../../../scripts/seed-pm-demo/seed-pm-demo.ts";
import { APELLIDOS_YUCATAN_STT, vocabularioMenuVoz } from "../src/voz/llamada/vocabulario.ts";

const { data, agent } = loadSeedInputs();
const mundo = buildInMemoryPmWorld(buildPmSeedPlan(data, agent));
const productos = async () => {
  const w = await mundo;
  return w.repo.listAvailableProductsForBranch(w.propertyBySlug.get("garcia-lavin")!);
};

describe("vocabularioMenuVoz con un menu que no cabe en 50", () => {
  it("las familias de platillos llegan al STT (gringas, pastor, mestiza...), no solo las primeras letras del abecedario", async () => {
    const enviados = keytermsElevenLabs(vocabularioMenuVoz(await productos()), 50).map((t) => t.toLowerCase());
    expect(enviados.length).toBeLessThanOrEqual(50);
    for (const t of ["gringa", "pastor", "mestiza", "alambre", "suizo", "bistec", "arrachera", "chuleta", "nachos", "chetaco", "flauta", "quesadilla", "horchata", "cochinita"]) {
      expect(enviados, t).toContain(t);
    }
  });

  it("al menos 8 de cada 10 productos de comida (sin cervezas ni licores) tienen alguna palabra de su nombre entre los keyterms", async () => {
    const todos = (await productos()).filter((p) => !/cerveza|licor/i.test(String(p.categoryName)));
    const v = new Set(vocabularioMenuVoz(todos).map((t) => t.toLowerCase()));
    const cubiertos = todos.filter((p) => p.name.replace(/\(.*?\)/g, "").split("—")[0]!.split(/\s+/).some((w) => v.has(w.toLowerCase())));
    expect(cubiertos.length / todos.length).toBeGreaterThan(0.8);
  });

  it("por omision no manda ningun apellido: los terminos salen solo del menu (una medicion de voz no debe pistar al STT con nombres de clientes)", async () => {
    const lista = await productos();
    const delMenu = lista.map((p) => `${p.name} ${p.searchKeywords?.join(" ") ?? ""}`).join(" ").toLowerCase().split(/[^\p{L}\p{N}]+/u);
    const sueltos = vocabularioMenuVoz(lista).filter((t) => !t.toLowerCase().split(/[^\p{L}\p{N}]+/u).every((w) => w === "" || delMenu.includes(w)));
    expect(sueltos).toEqual([]);
  });

  it("los apellidos frecuentes de la region entran solo si se piden (bandera VOZ_STT_APELLIDOS_REGION), y el STT los acepta", async () => {
    const lista = await productos();
    const enviados = keytermsElevenLabs(vocabularioMenuVoz(lista, 50, { apellidos: true }), 50);
    expect(APELLIDOS_YUCATAN_STT.length).toBeGreaterThanOrEqual(10);
    for (const a of APELLIDOS_YUCATAN_STT) expect(enviados).toContain(a);
  });

  it("con un menu chico nada cambia: nombres completos y apodos, sin apellidos", () => {
    expect(vocabularioMenuVoz([{ name: "Gringa de Pastor", searchKeywords: ["gringas"] }])).toEqual(["Gringa de Pastor", "gringas"]);
  });
});
