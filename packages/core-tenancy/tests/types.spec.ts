import { describe, expect, it } from "vitest";
import { VERTICALS, isVertical } from "../src/index.ts";

describe("isVertical", () => {
  it("acepta solo restaurantes", () => {
    expect(VERTICALS).toEqual(["restaurantes"]);
    for (const v of VERTICALS) {
      expect(isVertical(v)).toBe(true);
    }
  });

  it("rechaza cualquier string arbitrario que no sea una vertical soportada", () => {
    expect(isVertical("otra-cosa")).toBe(false);
    expect(isVertical("otro_giro")).toBe(false);
    expect(isVertical("Restaurantes")).toBe(false);
    expect(isVertical("")).toBe(false);
  });
});
