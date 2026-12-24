import { describe, expect, it } from "vitest";
import { CLAVES_ROL, etiquetaRol } from "../src/lib/roles.ts";

describe("etiquetaRol (tarjeta de usuario del Sidebar)", () => {
  // Los cuatro roles de restaurantes son obligatorios; los demas del catalogo tambien deben tener etiqueta.
  const todos = [...new Set(["owner", "admin", "staff", "repartidor", ...Object.keys(CLAVES_ROL)])];

  it("cada rol del catalogo tiene una etiqueta legible distinta del slug", () => {
    for (const rol of todos) {
      const etiqueta = etiquetaRol(rol);
      expect(etiqueta, `rol ${rol}`).toBeDefined();
      expect(etiqueta, `rol ${rol}`).not.toBe(rol);
    }
  });

  it("sin rol no inventa nada y un rol desconocido se muestra tal cual", () => {
    expect(etiquetaRol(undefined)).toBeUndefined();
    expect(etiquetaRol(null)).toBeUndefined();
    expect(etiquetaRol("")).toBeUndefined();
    expect(etiquetaRol("rol-nuevo")).toBe("rol-nuevo");
  });
});
