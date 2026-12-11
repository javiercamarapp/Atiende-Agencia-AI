// El worker recuerda lo que el cliente deletreo (o el nombre de su historial) y corrige `customer_name` antes de que llegue al servidor.
import { describe, expect, it } from "vitest";
import { crearMemoriaNombreVoz } from "@atiende/domain-restaurantes";
import type { EjecutorTools } from "@atiende/domain-restaurantes";
import { conNombreDeLaLlamada } from "../src/nombre-llamada.ts";

describe("memoria del nombre en la llamada", () => {
  it("tras un deletreo pedido por el agente, la nota le dice al modelo el nombre exacto y el argumento se corrige", () => {
    const m = crearMemoriaNombreVoz();
    expect(m.anotar("Soy Marta Quiroz", null)).toBeNull();
    const nota = m.anotar("cu, u, i, erre, o, zeta", "¿Me deletrea su apellido, por favor?");
    expect(nota).toContain("Quiroz");
    expect(m.corregir("Marta Quirot")).toBe("Marta Quiroz");
  });

  it("un deletreo partido en dos turnos se une", () => {
    const m = crearMemoriaNombreVoz();
    m.anotar("cu, u, i", "¿Me deletrea su apellido?");
    m.anotar("erre, o, zeta", "Sigo, ¿me deletrea el resto de su apellido?");
    expect(m.corregir("Marta Quirot")).toBe("Marta Quiroz");
  });

  it("letras que no vienen a cuento del nombre (sin pregunta ni correccion) no tocan nada", () => {
    const m = crearMemoriaNombreVoz();
    expect(m.anotar("La calle es be, ce, de, efe", "¿Cuál es su dirección?")).toBeNull();
    expect(m.corregir("Marta Quirot")).toBe("Marta Quirot");
  });

  it("sin deletreo, un nombre casi igual al del historial del telefono toma la ortografia del historial", () => {
    const m = crearMemoriaNombreVoz();
    m.historial("Marta Quiroz");
    expect(m.corregir("Marta Quiros")).toBe("Marta Quiroz");
    expect(m.corregir("Marta")).toBe("Marta Quiroz");
  });

  it("otro nombre u otro apellido NO se cambia por el del historial (puede ser otra persona de la casa)", () => {
    const m = crearMemoriaNombreVoz();
    m.historial("Marta Quiroz");
    expect(m.corregir("Marta Lozano")).toBe("Marta Lozano");
    expect(m.corregir("Pedro Quiroz")).toBe("Pedro Quiroz");
  });

  it("lo deletreado en esta llamada manda sobre el historial", () => {
    const m = crearMemoriaNombreVoz();
    m.historial("Marta Quiros");
    m.anotar("Se escribe cu, u, i, erre, o, zeta", null);
    expect(m.corregir("Marta Quiros")).toBe("Marta Quiroz");
  });
});

describe("ejecutor de la llamada con memoria del nombre", () => {
  const base = () => {
    const vistos: { nombre: string; args: Record<string, unknown> }[] = [];
    const ejecutor: EjecutorTools = {
      definiciones: () => [],
      async ejecutar(nombre, args) {
        vistos.push({ nombre, args: args as Record<string, unknown> });
        const resultado = nombre === "buscar_cliente" ? { isNew: false, name: "Marta Quiroz" } : { ok: true };
        return { resultado, ok: true, timeout: false, orderId: null, latenciaMs: 1 };
      },
    };
    return { vistos, ejecutor };
  };

  it("corrige customer_name al cotizar y crear, con el nombre del historial", async () => {
    const { vistos, ejecutor } = base();
    const e = conNombreDeLaLlamada(ejecutor, crearMemoriaNombreVoz(), { confirmarPorWhatsapp: false });
    await e.ejecutar("buscar_cliente", {});
    await e.ejecutar("cotizar_pedido", { customer_name: "Marta Quiros", items: [] });
    await e.ejecutar("crear_pedido", { cierre_servidor: true });
    expect(vistos[1]!.args["customer_name"]).toBe("Marta Quiroz");
    expect(vistos[1]!.args["notes"]).toBeUndefined();
    expect(vistos[2]!.args).toEqual({ cierre_servidor: true });
  });

  it("con la bandera encendida, tras dos correcciones el pedido se marca para confirmar el nombre; apagada, no", async () => {
    for (const confirmarPorWhatsapp of [true, false]) {
      const { vistos, ejecutor } = base();
      const m = crearMemoriaNombreVoz();
      m.anotar("No, es Marta Quiroz", "A nombre de Marta Quiros");
      m.anotar("No, sigue mal el nombre", "A nombre de Marta Quiros");
      await conNombreDeLaLlamada(ejecutor, m, { confirmarPorWhatsapp }).ejecutar("cotizar_pedido", { customer_name: "Marta Quiros", notes: "sin cebolla", items: [] });
      expect(vistos[0]!.args["notes"]).toBe(confirmarPorWhatsapp ? "sin cebolla. Confirmar nombre por WhatsApp" : "sin cebolla");
    }
  });
});
