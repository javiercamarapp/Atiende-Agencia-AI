// Lo que se le dice a la persona cuando no sale el enlace de acceso: nunca un código ni el texto del navegador.
import { afterEach, describe, expect, it, vi } from "vitest";
import { iniciarMagicLink, mensajeMagicLinkError } from "../src/lib/google-auth.ts";

afterEach(() => vi.unstubAllGlobals());
const pedir = (en = false) => iniciarMagicLink("https://api.test", "a@b.mx", "restaurantes", en);

describe("iniciarMagicLink", () => {
  it("429, 500 y sin red se explican en claro", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 429 })));
    expect((await pedir()).error).toContain("Pediste varios enlaces seguidos");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500 })));
    expect((await pedir()).error).not.toMatch(/500/);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    expect((await pedir()).error).toContain("No hay conexión");
    expect((await pedir(true)).error).toContain("no connection");
  });

  it("el error del enlace sale en el idioma del acceso", () => {
    expect(mensajeMagicLinkError("invalido_o_expirado")).toContain("venció");
    expect(mensajeMagicLinkError("invalido_o_expirado", true)).toContain("expired");
  });
});
