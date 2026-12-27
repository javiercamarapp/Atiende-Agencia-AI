// Un request usa UNA sesion de base aunque el middleware este montado en `ruta` y en `ruta/*` (Hono corre los dos para `ruta`).
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { TenancyEngine } from "@atiende/core-tenancy";
import { dbSession } from "../src/middleware.ts";
import type { CoreAuthHonoEnv } from "../src/types.ts";

function montar(usuarioDelSegundo?: string) {
  const claims: (string | null)[] = [];
  let revertidas = 0;
  const engine: TenancyEngine = {
    async withAppSession(c, fn) {
      claims.push(c.userId);
      try {
        return await fn({ query: async () => ({ rows: [] }), exec: async () => undefined });
      } catch (e) {
        revertidas += 1;
        throw e;
      }
    },
  };
  const app = new Hono<CoreAuthHonoEnv>();
  app.use("*", async (c, next) => (c.set("userId", "u-1"), next()));
  app.use("/x", dbSession(engine));
  if (usuarioDelSegundo) app.use("*", async (c, next) => (c.set("userId", usuarioDelSegundo), next()));
  app.use("/x/*", dbSession(engine));
  app.get("/x", (c) => c.text("ok"));
  app.post("/x", () => {
    throw new Error("falla");
  });
  app.onError((_e, c) => c.text("error", 500));
  return { app, claims, revertidas: () => revertidas };
}

describe("dbSession", () => {
  it("abre una sola sesion por request y una nueva en el siguiente", async () => {
    const m = montar();
    expect((await m.app.request("/x")).status).toBe(200);
    expect(m.claims).toEqual(["u-1"]);
    await m.app.request("/x");
    expect(m.claims).toEqual(["u-1", "u-1"]);
  });
  it("un error del handler sigue revirtiendo la sesion", async () => {
    const m = montar();
    expect((await m.app.request("/x", { method: "POST" })).status).toBe(500);
    expect(m.revertidas()).toBe(1);
  });
  it("nunca reutiliza la sesion de otro usuario", async () => {
    const m = montar("u-2");
    await m.app.request("/x");
    expect(m.claims).toEqual(["u-1", "u-2"]);
  });
});
