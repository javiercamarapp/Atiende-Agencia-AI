// Ronda 95 (V23 de la r3 de voz con Gemini Live): el modelo reintento crear_pedido como se le pide; el segundo timeout cerraba la llamada con OTRO aviso falla_sistema
// y la sucursal recibia dos avisos de la misma falla.
import { describe, expect, it } from "vitest";
import { CallStateMachine } from "../src/index.ts";

const REGLAS = { herramientaObjetivo: "crear_pedido", resultadoObjetivo: "pedido_creado", herramientaEscalar: "escalar_a_humano" } as const;

describe("maquina de la llamada: un solo aviso por la misma falla", () => {
  it("tras el aviso del timeout incierto, el segundo timeout cierra con el pregrabado pero sin otro aviso", () => {
    const m = new CallStateMachine<"pedido_creado">(REGLAS);
    m.recibir({ tipo: "conectada" });
    const primero = m.recibir({ tipo: "tool_resultado", nombre: "crear_pedido", ok: false, timeout: true, incierto: true });
    expect(primero.filter((a) => a.tipo === "escalar")).toHaveLength(1);
    const segundo = m.recibir({ tipo: "tool_resultado", nombre: "crear_pedido", ok: false, timeout: true, incierto: true });
    expect(segundo.filter((a) => a.tipo === "escalar")).toHaveLength(0);
    expect(segundo).toContainEqual({ tipo: "decir", mensaje: "proveedor_caido" });
    expect(m.estadoActual).toBe("cerrada");
    expect(m.resultado).toBe("escalado");
  });
  it("dos timeouts de una herramienta de lectura siguen avisando una vez a una persona", () => {
    const m = new CallStateMachine<"pedido_creado">(REGLAS);
    m.recibir({ tipo: "conectada" });
    m.recibir({ tipo: "tool_resultado", nombre: "cotizar_pedido", ok: false, timeout: true });
    const segundo = m.recibir({ tipo: "tool_resultado", nombre: "cotizar_pedido", ok: false, timeout: true });
    expect(segundo).toContainEqual({ tipo: "escalar", motivo: "falla_sistema" });
  });
});
