// UUID_PATTERN valida la FORMA que acepta Postgres, no la version: los datos de ejemplo usan identificadores derivados de un hash, sin version 4.
import { describe, expect, it } from "vitest";
import { UUID_PATTERN } from "../src/index.ts";

describe("UUID_PATTERN", () => {
  it("acepta un identificador con cualquier version", () => {
    expect(UUID_PATTERN.test("3f2504e0-4f89-41d3-9a0c-0305e82c3301")).toBe(true);
    expect(UUID_PATTERN.test("a1b2c3d4-e5f6-0a1b-2c3d-4e5f60718293")).toBe(true);
  });

  it.each(["", "abc", "a1b2c3d4-e5f6-0a1b-2c3d-4e5f6071829", "a1b2c3d4-e5f6-0a1b-2c3d-4e5f60718293'", "g1b2c3d4-e5f6-0a1b-2c3d-4e5f60718293"])("rechaza %j", (valor) => {
    expect(UUID_PATTERN.test(valor)).toBe(false);
  });
});
