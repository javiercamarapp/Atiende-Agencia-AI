// Productor de notificaciones in-app del latido de crons (superadmin): un cron que falla emite un aviso de
// plataforma, y una emision que falla (p. ej. base sin la 0039) nunca cambia el resultado del cron.
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { hoyFechaNegocio } from "@atiende/core-tenancy";
import { InMemorySaludRepository } from "@atiende/db";
import { buildApp } from "../src/app.ts";
import type { AppDeps } from "../src/deps.ts";
import { withHeartbeat } from "../src/salud/with-heartbeat.ts";
import { conEmisiones } from "./support/emisiones.ts";

const errorSinMigrar = () => {
  throw Object.assign(new Error("function core.emit_notification(uuid) does not exist"), { code: "42883" });
};

describe("superadmin.cron.fallo (withHeartbeat)", () => {
  function depsConEngine(alEmitir?: () => number) {
    const sesion = { query: vi.fn(async () => ({ rows: [] })), exec: vi.fn(async () => undefined) };
    const base = { saludRepo: new InMemorySaludRepository(), engine: { withAppSession: async (_c: unknown, fn: (s: typeof sesion) => Promise<unknown>) => fn(sesion) } };
    const { deps, emisiones } = conEmisiones(base as never, { alEmitir });
    return { deps: deps as unknown as AppDeps, emisiones };
  }

  it("un cron que falla emite UN aviso de plataforma con el nombre del cron (no el error), clave por cron y dia", async () => {
    const { deps, emisiones } = depsConEngine();
    const err = new Error("password=secreto123 fallo la base");
    await expect(withHeartbeat(deps, "/internal/restaurantes/email-dispatch", async () => { throw err; })()).rejects.toBe(err);
    expect(emisiones).toHaveLength(1);
    expect(emisiones[0]).toMatchObject({
      evento: "superadmin.cron.fallo",
      organizationId: null,
      severidad: "critica",
      enlace: "/superadmin",
      cuerpo: "Tarea: restaurantes.email-dispatch.",
      dedupeKey: `superadmin.cron.fallo:restaurantes.email-dispatch:${new Date().toISOString().slice(0, 10)}`,
    });
    expect(`${emisiones[0]!.titulo} ${emisiones[0]!.cuerpo}`).not.toMatch(/secreto|password/);
  });

  it("un cron que termina bien no emite", async () => {
    const { deps, emisiones } = depsConEngine();
    await withHeartbeat(deps, "/internal/test/ok", async () => new Response("{}"))();
    expect(emisiones).toHaveLength(0);
  });

  it("si la emision falla, el cron sigue fallando con SU excepcion original", async () => {
    const { deps } = depsConEngine(errorSinMigrar);
    const err = new Error("boom");
    await expect(withHeartbeat(deps, "/internal/test/cron", async () => { throw err; })()).rejects.toBe(err);
  });
});
