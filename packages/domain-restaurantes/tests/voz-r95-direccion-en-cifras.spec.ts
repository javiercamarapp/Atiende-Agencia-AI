// Ronda 95 (llamada V04 con Gemini Live): la direccion se guardaba con los numeros en palabras. El servidor de voz la guarda en cifras.
import { describe, expect, it } from "vitest";
import { conDireccionEnCifras, direccionConCifras } from "../src/voz/llamada/direccion-hablada.ts";
import { crearEjecutorTools as crearEjecutorCore } from "@atiende/voice-core";
import { crearEjecutorTools, REGISTRO_TOOLS_PM } from "../src/voz/llamada/ejecutor-tools.ts";

describe("direccionConCifras", () => {
  it("convierte calle, numero y cruzamientos dichos en palabras", () => {
    expect(direccionConCifras("calle sesenta y tres, número cuatrocientos doce, por cuarenta y cinco y cuarenta y siete")).toBe("calle 63, número 412, por 45 y 47");
    expect(direccionConCifras("Calle Sesenta y Tres número quinientos")).toBe("Calle 63 número 500");
    expect(direccionConCifras("casa ciento uno")).toBe("casa 101");
    expect(direccionConCifras("mil doscientos treinta y cuatro")).toBe("1234");
  });
  it("no toca cifras ni un «una» suelto", () => {
    expect(direccionConCifras("Calle 63 #412 x 45 y 47, Centro")).toBe("Calle 63 #412 x 45 y 47, Centro");
    expect(direccionConCifras("a una cuadra del parque, calle veinte")).toBe("a una cuadra del parque, calle 20");
  });
});

describe("la llamada manda la direccion en cifras", () => {
  it("solo cambia customer_address de cotizar_pedido y crear_pedido", () => {
    const args = { customer_address: "calle sesenta y tres número cuatrocientos doce", canal: "domicilio" };
    expect(conDireccionEnCifras("crear_pedido", args)).toEqual({ customer_address: "calle 63 número 412", canal: "domicilio" });
    expect(conDireccionEnCifras("buscar_producto", args)).toBe(args);
  });
  it("el transporte del ejecutor recibe la direccion convertida", async () => {
    let recibido: Readonly<Record<string, unknown>> | null = null;
    const ejecutor = crearEjecutorTools({ timeoutMs: 1000, transporte: async (_n, a) => ((recibido = a), { resultado: { ok: true }, orderId: null }) });
    await ejecutor.ejecutar("cotizar_pedido", { customer_address: "calle sesenta y tres número cuatrocientos doce", canal: "domicilio", items: [] });
    expect(recibido?.["customer_address"]).toBe("calle 63 número 412");
  });
  it("tambien con el registro de PM en el ejecutor del nucleo (el que usa el simulador): r3 de voz guardo la direccion en palabras", async () => {
    let recibido: Readonly<Record<string, unknown>> | null = null;
    const ejecutor = crearEjecutorCore({ registro: REGISTRO_TOOLS_PM, timeoutMs: 1000, transporte: async (_n, a) => ((recibido = a), { resultado: { ok: true }, entidadId: null }) });
    await ejecutor.ejecutar("crear_pedido", { customer_address: "calle sesenta y tres número cuatrocientos doce", canal: "domicilio", items: [] });
    expect(recibido?.["customer_address"]).toBe("calle 63 número 412");
  });
});
