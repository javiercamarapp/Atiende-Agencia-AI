import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { matrizQr, trazoQr } from "../src/lib/qr.ts";

const huella = (t: string) => createHash("sha256").update(matrizQr(t).map((f) => f.map(Number).join("")).join("\n")).digest("hex").slice(0, 16);

// Las matrices de referencia se comprobaron leyéndolas con el lector de códigos de macOS (versiones 1 a 20).
describe("código QR propio", () => {
  it("elige el tamaño por el largo del texto y conserva la matriz comprobada", () => {
    expect(matrizQr("atiende")).toHaveLength(21);
    const largo = `otpauth://totp/Atiende:${"a".repeat(120)}`;
    expect(matrizQr(largo)).toHaveLength(49);
    expect([huella("atiende"), huella(largo)]).toMatchInlineSnapshot(`
      [
        "0d0647a3677e75b5",
        "2da4709dd000fded",
      ]
    `);
  });
  it("deja el margen blanco de 4 módulos y rechaza lo que no cabe", () => {
    expect(trazoQr("atiende").lado).toBe(29);
    expect(() => matrizQr("a".repeat(700))).toThrow();
  });
});
