// El reto del registro que resuelve el navegador es el mismo que el servidor verifica (apps/api/src/reto-registro.ts).
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { crearReto, verificarReto } from "../../api/src/reto-registro.ts";
import { resolverReto, sha256Palabras } from "../src/verticals/restaurantes/lib/reto-registro.ts";

const SECRETO = "secreto-de-prueba";

describe("reto del registro en el navegador", () => {
  it("su SHA-256 coincide con el de Node en todos los largos que cruzan un bloque", () => {
    for (let largo = 0; largo <= 130; largo += 1) {
      const texto = "a1:Z".repeat(33).slice(0, largo);
      expect(Buffer.from(Array.from(sha256Palabras(texto)).flatMap((p) => [p >>> 24, (p >>> 16) & 255, (p >>> 8) & 255, p & 255])).toString("hex")).toBe(createHash("sha256").update(texto).digest("hex"));
    }
  });

  it("el servidor acepta lo que resuelve y rechaza una solución cambiada", async () => {
    const resuelto = await resolverReto(crearReto(SECRETO));
    expect(verificarReto(SECRETO, resuelto)).toMatch(/^[0-9a-f]{64}$/);
    expect(verificarReto(SECRETO, { ...resuelto, soluciones: resuelto.soluciones.map((n) => n + 1) })).toBeNull();
    expect(verificarReto("otro", resuelto)).toBeNull();
  }, 20_000);
});
