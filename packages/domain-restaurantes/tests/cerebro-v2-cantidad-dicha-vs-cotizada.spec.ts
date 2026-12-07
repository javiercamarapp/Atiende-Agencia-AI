// C5 PED-13 (rep 4): el cliente pidió «dos franceses suizos de bistec», cotizar_pedido salió con 4 y el agente escribió en el resumen «2 órdenes de Francés Suizo de
// Bistec de Res (5 tacos cada una)» con Total $1,387 (4 × $283 + papas + guacamole). El cliente confirmó lo que leyó (2) y se le cobraron 4. No hay traza de por qué
// el modelo mandó 4; lo que el servidor sí puede garantizar es que la cantidad que el cliente LEE en el resumen es la de la cotización que se va a registrar, igual
// que ya hace con el total (enforceQuotedTotal): si el renglón del resumen dice otra cantidad, sale la cotizada y el cliente puede corregirla antes de confirmar.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enforceQuotedQuantities } from "../src/whatsapp/guards.ts";
import { nuevoViaje, pedidosDe } from "./qa-viaje/arnes-viaje.ts";

const FRANCES = { name: "Francés Suizo de Bistec de Res", quantity: 4, requested_quantity: 4, pack_size: null };
const PAPAS = { name: "Papas a la Francesa", quantity: 1, requested_quantity: 1, pack_size: null };
const GUACAMOLE = { name: "Guacamole", quantity: 1, requested_quantity: 1, pack_size: null };
const ALAMBRE = { name: "Alambre de Bistec", quantity: 1, requested_quantity: 5, pack_size: 5 };
const TACOS = { name: "Tacos de Bistec de Res (orden de 3)", quantity: 3, requested_quantity: 9, pack_size: 3 };

const RESUMEN_PED_13 = [
  "Permítame repetirle su pedido:",
  "",
  "- 2 órdenes de Francés Suizo de Bistec de Res (5 tacos cada una)",
  "- 1 orden de papas a la francesa",
  "- 1 orden de guacamole",
  "",
  "Domicilio en Temozón Norte; le atiende García Lavín (Victory Platz), a unos 2 km. Pago con tarjeta; llevan terminal al entregar. Total: *$1,387*. ¿Es correcto o desea agregar algo más?",
].join("\n");

describe("enforceQuotedQuantities: la cantidad del renglón del resumen es la de la cotización", () => {
  it("PED-13: «2 órdenes de Francés Suizo de Bistec de Res» con 4 cotizados sale como 4", () => {
    const r = enforceQuotedQuantities(RESUMEN_PED_13, [FRANCES, PAPAS, GUACAMOLE]);
    expect(r).toContain("- 4 órdenes de Francés Suizo de Bistec de Res");
    expect(r).not.toContain("2 órdenes de Francés");
    // Lo demás queda igual.
    expect(r).toContain("- 1 orden de papas a la francesa");
    expect(r).toContain("Total: *$1,387*");
  });
  it("otras formas del renglón: sin «órdenes», con viñeta •, en negritas, con la cantidad en palabra, «2 x», y de plural a singular", () => {
    expect(enforceQuotedQuantities("- 2 Francés Suizo de Bistec de Res\nTotal: $1,132", [FRANCES])).toContain("- 4 Francés Suizo de Bistec de Res");
    expect(enforceQuotedQuantities("• *2 Francés Suizo de Bistec de Res*\nTotal: $1,132", [FRANCES])).toContain("• *4 Francés Suizo de Bistec de Res*");
    expect(enforceQuotedQuantities("- Dos órdenes de francés suizo de bistec de res\nTotal: $1,132", [FRANCES])).toContain("- 4 órdenes de francés suizo de bistec de res");
    expect(enforceQuotedQuantities("- 2 x Francés Suizo de Bistec de Res\nTotal: $1,132", [FRANCES])).toContain("- 4 x Francés Suizo de Bistec de Res");
    expect(enforceQuotedQuantities("- 2 órdenes de Guacamole\nTotal: $142", [GUACAMOLE])).toContain("- 1 orden de Guacamole");
  });
  it("lo que ya coincide no se toca: unidades, órdenes de un paquete, o las piezas de la orden", () => {
    for (const texto of [
      "- 4 Francés Suizo de Bistec de Res\n- 1 Guacamole\nTotal: $1,274",
      "- 4 órdenes de Francés Suizo de Bistec de Res\nTotal: $1,132",
      "- 1 orden de Alambre de Bistec (5 tacos)\nTotal: $283",
      "- 5 piezas de Alambre de Bistec\nTotal: $283",
      "- 3 Tacos de Bistec de Res (orden de 3)\nTotal: $582",
      "- 9 piezas de Tacos de Bistec de Res (orden de 3)\nTotal: $582",
    ]) expect(enforceQuotedQuantities(texto, [FRANCES, GUACAMOLE, ALAMBRE, TACOS]), texto).toBe(texto);
  });
  it("fuera del renglón de un resumen no se toca: precio unitario, comparación o corrección en prosa", () => {
    for (const texto of [
      "Cada Francés Suizo de Bistec de Res cuesta $283.",
      "Un Francés Suizo de Bistec de Res cuesta $283; ¿cuántos desea?",
      "En lugar de 2 Francés Suizo de Bistec de Res le anoté 4, ¿es correcto?",
      "¿Desea 2 Francés Suizo de Bistec de Res o prefiere otro platillo?",
    ]) expect(enforceQuotedQuantities(texto, [FRANCES]), texto).toBe(texto);
  });
  it("sin renglones, con el mismo producto en dos renglones (tortillas distintas) o con el nombre de OTRO producto más largo, no se toca", () => {
    const texto = "- 2 Francés Suizo de Bistec de Res\nTotal: $566";
    expect(enforceQuotedQuantities(texto, undefined)).toBe(texto);
    expect(enforceQuotedQuantities(texto, [])).toBe(texto);
    expect(enforceQuotedQuantities(texto, [{ ...FRANCES, quantity: 1 }, { ...FRANCES, quantity: 3 }])).toBe(texto);
    const cocas = [{ name: "Coca-Cola", quantity: 3, requested_quantity: 3, pack_size: null }, { name: "Coca-Cola Light", quantity: 1, requested_quantity: 1, pack_size: null }];
    expect(enforceQuotedQuantities("- 3 Coca-Cola\n- 1 Coca-Cola Light\nTotal: $212", cocas)).toBe("- 3 Coca-Cola\n- 1 Coca-Cola Light\nTotal: $212");
    expect(enforceQuotedQuantities("- 2 Coca-Cola\n- 2 Coca-Cola Light\nTotal: $212", cocas)).toBe("- 3 Coca-Cola\n- 1 Coca-Cola Light\nTotal: $212");
  });
});

describe("turno completo (modelo guionado): el resumen dice la cantidad que se cotizó", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-13T19:00:00-06:00"));
  });
  afterEach(() => vi.useRealTimers());

  it("PED-13: el modelo cotiza 4 y escribe «2 órdenes»: el cliente lee 4 (lo que se cobraría) y nada queda registrado sin su «sí»", async () => {
    const v = await nuevoViaje({ cerebroV2: true });
    const items = [
      { product_id: v.producto("Francés Suizo de Bistec de Res"), product_name: "Francés Suizo de Bistec de Res", requested_quantity: 4, tortilla: "maiz" },
      { product_id: v.producto("Guacamole"), product_name: "Guacamole", requested_quantity: 1 },
    ];
    v.guion([
      { tools: [{ name: "cotizar_pedido", args: { branch_slug: "garcia-lavin", canal: "domicilio", colonia_entrega: "Temozón Norte", customer_address: "Calle 31 #74 x 8 y 10, privada Las Lomas casa 15", customer_name: "Araceli Cen", payment_method: "tarjeta", items } }] },
      { texto: "Permítame repetirle su pedido:\n\n- 2 órdenes de Francés Suizo de Bistec de Res (5 tacos cada una)\n- 1 orden de guacamole\n\nPago con tarjeta. Total: $708. ¿Es correcto o desea agregar algo más?" },
    ]);
    const r = await v.escribe("dos franceses suizos de bistec con tortilla de maíz y un guacamole a domicilio, Calle 31 #74 x 8 y 10, Temozón Norte, privada Las Lomas casa 15, Araceli Cen, pago con tarjeta");
    expect(r.reply).toContain("4 órdenes de Francés Suizo de Bistec de Res");
    expect(r.reply).not.toMatch(/\b2 órdenes de Francés/);
    // El total que lee es el de la cotización (4 × $283 + $142), no el que escribió el modelo.
    expect(r.reply).toMatch(/\$1,?274/);
    expect(await pedidosDe(v)).toHaveLength(0);
  });
});
