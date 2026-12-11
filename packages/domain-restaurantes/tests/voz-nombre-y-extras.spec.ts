// E2E r6, nombre y extras de la llamada:
//  - se guardo «Guadalupe Chan, con enero al final», «Itel-», «Itel 23», «Bueno»: la aclaracion de ortografia y la basura del STT llegaban al pedido;
//  - «una extra de piña» ($19) se tomo como el complemento sin costo y el pedido salio por $145 en vez de $164;
//  - tras una correccion del nombre no se pedia deletreo (Pech -> Pérez -> Espech -> Peche, sin cerrar).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { limpiarNombreVoz } from "../src/voz/nombre-cliente-voz.ts";
import { REGLAS_CONDICIONALES_VOZ_PM, REGLAS_VOZ_NUCLEO } from "../src/voz/perfil-voz-pm.ts";
import { invokeAgentTool } from "../src/agent-tools/registry.ts";
import type { AgentToolContext } from "../src/agent-tools/registry.ts";
import { buildPmSeedPlan } from "../src/seed/pm-demo.ts";
import { buildInMemoryPmWorld } from "../src/seed/pm-world.ts";
import { loadSeedInputs } from "../../../scripts/seed-pm-demo/seed-pm-demo.ts";

describe("limpiarNombreVoz", () => {
  it.each([
    ["Guadalupe Chan, con enero al final", "Guadalupe Chan"],
    ["Guadalupe Chan con ene al final", "Guadalupe Chan"],
    ["Jorge Pech, sin e al final", "Jorge Pech"],
    ["Luis Canché, con acento", "Luis Canché"],
    ["Itel-", "Itel"],
    ["María de la O", "María de la O"],
    ["Rosa Luz", "Rosa Luz"],
    ["Prueba", "Prueba"],
    ["Cliente", "Cliente"],
  ])("«%s» -> «%s»", (entrada, esperado) => expect(limpiarNombreVoz(entrada)).toBe(esperado));

  it.each(["Itel 23", "Bueno", "Mis clientes", "sí", "   ", "-"])("«%s» no es un nombre", (entrada) => expect(limpiarNombreVoz(entrada)).toBeNull());
});

describe("reglas de la llamada", () => {
  const activas = (t: string) => REGLAS_CONDICIONALES_VOZ_PM.filter((r) => new RegExp(r.patron, "i").test(t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase())).map((r) => r.id);
  it("una correccion del nombre activa la regla de deletreo y «extra» la de extras con costo", () => {
    for (const t of ["No, es Jorge Pech", "mi apellido es Canché", "con ene al final", "no, soy Ana Pérez"]) expect(activas(t), t).toContain("nombre_corregido");
    expect(activas("tres tacos con una extra de piña")).toContain("extras_con_costo");
    expect(activas("tres tacos de pastor y una coca")).toEqual([]);
    const texto = (id: string) => REGLAS_CONDICIONALES_VOZ_PM.find((r) => r.id === id)!.texto;
    expect(texto("nombre_corregido")).toMatch(/UNA sola vez que lo deletree/);
    expect(texto("extras_con_costo")).toMatch(/«Extra Piña»/);
  });
  it("el nucleo pide no repetir busquedas ya hechas", () => expect(REGLAS_VOZ_NUCLEO).toMatch(/no repita la misma búsqueda/i));
});

const { data, agent } = loadSeedInputs();
const mundo = buildInMemoryPmWorld(buildPmSeedPlan(data, agent));

async function cotizar(extra: Record<string, unknown>) {
  const w = await mundo;
  const propertyId = w.propertyBySlug.get("garcia-lavin")!;
  const productos = await w.repo.listAvailableProductsForBranch(propertyId);
  const taco = productos.find((p) => p.name.startsWith("Taco Al Pastor"))!;
  const pina = productos.find((p) => p.name === "Extra Piña")!;
  const ctx: AgentToolContext = { organizationId: w.organizationId, channel: "voz", phone: "9991234567" };
  const items = [{ product_id: taco.id, product_name: taco.name, requested_quantity: 3, tortilla: "harina" }];
  return invokeAgentTool(w.repo, ctx, "cotizar_pedido", { branch_slug: "garcia-lavin", canal: "recoger", payment_method: "efectivo", items: extra["conExtra"] ? [...items, { product_id: pina.id, product_name: pina.name, requested_quantity: 1 }] : items, requested_complements: ["pina"] });
}

describe("cotizar_pedido en voz: la piña del complemento no esta cobrada", () => {
  // Reloj fijo (viernes 14:00 en Mérida): con la hora real la sucursal ya no toma pedidos de noche y la prueba fallaba sola.
  beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-11T20:00:00Z")); });
  afterAll(() => vi.useRealTimers());

  it("avisa sin ambigüedad cuando va como complemento y no como «Extra Piña»", async () => {
    const r = await cotizar({});
    expect(JSON.stringify(r.result)).toMatch(/aviso_extras.*SIN costo.*Extra Piña/);
  });
  it("con el renglon «Extra Piña» no avisa nada", async () => {
    expect(JSON.stringify((await cotizar({ conExtra: true })).result)).not.toContain("aviso_extras");
  });
});
