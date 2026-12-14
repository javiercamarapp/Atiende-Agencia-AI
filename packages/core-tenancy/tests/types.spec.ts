import { describe, expect, it } from "vitest";
import { VERTICALES_RETIRADAS, VERTICALS, isVertical } from "../src/index.ts";

describe("isVertical", () => {
  it("acepta solo restaurantes", () => {
    expect(VERTICALS).toEqual(["restaurantes"]);
    for (const v of VERTICALS) {
      expect(isVertical(v)).toBe(true);
    }
  });

  it("rechaza cualquier string arbitrario que no sea una vertical soportada", () => {
    expect(isVertical("otra-cosa")).toBe(false);
    for (const v of VERTICALES_RETIRADAS) expect(isVertical(v)).toBe(false);
    expect(isVertical("")).toBe(false);
  });
});
