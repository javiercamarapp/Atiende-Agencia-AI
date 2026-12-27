import { describe, expect, it } from "vitest";
import { canonicalizeMexicanPhone, mismoTelefono, normalizePhone, toWhatsAppRecipient } from "../src/phone.ts";

describe("normalizePhone", () => {
  it("un número de México queda en sus 10 dígitos, absorbiendo +52/521/espacios/guiones", () => {
    expect(normalizePhone("+52 999 123 4567")).toBe("9991234567");
    expect(normalizePhone("521-999-123-4567")).toBe("9991234567");
    expect(normalizePhone("9991234567")).toBe("9991234567");
  });

  it("el mismo cliente real en formatos distintos normaliza al mismo valor (bug real 3-sep-2026)", () => {
    const formatoVoz = normalizePhone("999 123 45 67");
    const formatoWhatsApp = normalizePhone("529991234567");
    const formatoWeb = normalizePhone("+52-999-123-4567");
    expect(formatoVoz).toBe(formatoWhatsApp);
    expect(formatoWhatsApp).toBe(formatoWeb);
  });

  it("un identificador sin dígitos reales suficientes NO colapsa a un fragmento compartido (bug real 3-sep-2026)", () => {
    const a = normalizePhone("widget-sin-numeros");
    const b = normalizePhone("01");
    expect(a).not.toBe(b);
    expect(a).toBe("widget-sin-numeros");
    expect(b).toBe("01");
  });
});

describe("clave de un número de otro país", () => {
  it("es el internacional completo y nunca coincide con un cliente mexicano que termina igual", () => {
    for (const [ajeno, clave] of [["+1 984 123 4567", "+19841234567"], ["+919841234567", "+919841234567"], ["001 984 123 4567", "+19841234567"], ["19841234567", "+19841234567"], ["+45 98 41 23 45", "+4598412345"]] as const) {
      expect(normalizePhone(ajeno), ajeno).toBe(clave);
      expect(mismoTelefono(ajeno, clave.slice(-10)), ajeno).toBe(false);
      expect(normalizePhone(clave), "volver a normalizar no la cambia").toBe(clave);
    }
  });

  it("México conserva su clave de 10 dígitos en todas sus formas", () => {
    for (const forma of ["9841234567", "+529841234567", "+5219841234567", "5219841234567", "0052 984 123 4567", "044 984 123 4567", "01 984 123 4567", "+52 044 984 123 4567", "+52 01 984 123 4567"]) expect(normalizePhone(forma), forma).toBe("9841234567");
  });

  it("la lada ficticia 000 de la demostración no es un prefijo internacional", () => {
    expect([normalizePhone("0001123456"), normalizePhone("+520001123456")]).toEqual(["0001123456", "0001123456"]);
  });

  it("sus avisos salen a su propio número, no a uno mexicano", () => {
    expect(toWhatsAppRecipient(normalizePhone("+1 984 123 4567"))).toBe("+19841234567");
    expect(toWhatsAppRecipient(normalizePhone("+45 98 41 23 45"))).toBe("+4598412345");
  });
});

describe("canonicalizeMexicanPhone", () => {
  it("acepta 10 dígitos nacionales tal cual", () => {
    expect(canonicalizeMexicanPhone("9991234567")).toBe("9991234567");
  });

  it("acepta 52+10 dígitos y 521+10 dígitos, recortando el prefijo de país", () => {
    expect(canonicalizeMexicanPhone("529991234567")).toBe("9991234567");
    expect(canonicalizeMexicanPhone("5219991234567")).toBe("9991234567");
  });

  it("con prefijo internacional solo acepta 52: un numero de otro pais que suma 10 digitos no es el de un cliente mexicano", () => {
    for (const ajeno of ["+6561234567", "+47 21 23 45 67", "+4532123456", "0047 21234567"]) expect(canonicalizeMexicanPhone(ajeno), ajeno).toBeNull();
    for (const propio of ["+529991234567", "+52 1 999 123 4567", "0052 999 123 4567", "999 123 4567"]) expect(canonicalizeMexicanPhone(propio), propio).toBe("9991234567");
  });

  it("rechaza cualquier otra longitud en vez de recortar dígitos arbitrarios", () => {
    expect(canonicalizeMexicanPhone("99912345")).toBeNull();
    expect(canonicalizeMexicanPhone("99991234567890")).toBeNull();
  });
});

describe("toWhatsAppRecipient (regresion e2e R-23: el aviso de estado se mandaba a 10 digitos pelones)", () => {
  it("10 digitos nacionales -> E.164 mexicano", () => {
    expect(toWhatsAppRecipient("9991234567")).toBe("+529991234567");
  });
  it("con codigo de pais se respeta (con o sin '+', espacios o guiones)", () => {
    expect(toWhatsAppRecipient("+52 999 123 4567")).toBe("+529991234567");
    expect(toWhatsAppRecipient("5219991234567")).toBe("+5219991234567");
  });
  it("un valor sin digitos suficientes o de mas no es destinatario", () => {
    expect(toWhatsAppRecipient("widget")).toBeNull();
    expect(toWhatsAppRecipient("12345")).toBeNull();
    expect(toWhatsAppRecipient("1234567890123456")).toBeNull();
  });
});
