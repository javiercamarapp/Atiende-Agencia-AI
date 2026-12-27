// El contador de topes de uso (Redis, o una sesion de sistema) nunca se consulta con la conexion de base del request tomada: son pocas y las comparten todas las cuentas.
// Dos guardas: una por comportamiento, ruta por ruta, y una que lee el codigo para las rutas que se agreguen despues.
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DataChatRateLimiter } from "@atiende/agent-core/data-chat";
import { resetDefaultRateLimiterForTests } from "@atiende/core-ratelimit";
import type { TenancyEngine } from "@atiende/core-tenancy";
import { motorPorTramos } from "@atiende/db";
import { buildApp } from "../src/app.ts";
import { limitadorSinSesion } from "../src/limite-sin-sesion.ts";
import { authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

interface Vigia {
  readonly engine: TenancyEngine;
  readonly estado: { abiertas: number };
  /** Usuario de cada sesion abierta, en orden (null = sistema). */
  readonly sesiones: (string | null)[];
  /** Sesiones que ya estaban tomadas al abrir una de sistema (el contador en base). */
  readonly alAbrirSistema: number[];
}

function vigilar(engine: TenancyEngine): Vigia {
  const estado = { abiertas: 0 };
  const sesiones: (string | null)[] = [];
  const alAbrirSistema: number[] = [];
  return {
    estado, sesiones, alAbrirSistema,
    engine: {
      withAppSession: async (claims, fn) => {
        sesiones.push(claims.userId);
        if (claims.userId === null) alAbrirSistema.push(estado.abiertas);
        estado.abiertas += 1;
        try {
          return await engine.withAppSession(claims, fn);
        } finally {
          estado.abiertas -= 1;
        }
      },
    },
  };
}

async function montar(cuenta = 1) {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const vigia = vigilar(ctx.deps.engine);
  // A partir de aqui (ya con las cuentas dentro) hay Redis configurado y cada consulta anota cuantas sesiones de base seguian tomadas.
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://redis.test");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "x");
  resetDefaultRateLimiterForTests();
  const alContar: number[] = [];
  vi.stubGlobal("fetch", async () => {
    alContar.push(vigia.estado.abiertas);
    return Response.json({ result: cuenta });
  });
  vigia.sesiones.length = 0;
  const nunca = async () => { throw new Error("no se esperaba llegar aqui"); };
  const deps = {
    ...ctx.deps,
    engine: vigia.engine,
    llmGateway: { complete: nunca },
    altaPropiedadRepo: () => ({ crearComoDueno: async () => ({ propertyId: randomUUID(), slug: "x", nombre: "Norte", status: "onboarding", organizationId: ctx.organizationId }), activarComoDueno: nunca }),
    fotosProductoRepo: () => ({ listo: async () => true }),
    env: { ...ctx.deps.env, whatsappEmbeddedSignup: true, metaAppId: "1234567890", whatsappEsConfigId: "555666777", whatsappSystemUserId: "998877", whatsappAccessToken: "token-de-prueba" },
  } as unknown as typeof ctx.deps;
  return { ctx, vigia, alContar, app: buildApp(deps) };
}

beforeEach(() => resetDefaultRateLimiterForTests());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetDefaultRateLimiterForTests();
});

type Ctx = Awaited<ReturnType<typeof montar>>["ctx"];
const PDF = Buffer.from("%PDF-1.7\n%%EOF").toString("base64");
const RUTAS: readonly { readonly nombre: string; readonly metodo?: string; readonly ruta: (c: Ctx) => string; readonly cuerpo: unknown; readonly topes: number; readonly exito?: number }[] = [
  { nombre: "invitar personal", ruta: (c) => `/v1/restaurantes/${c.propertyIdA}/admin/staff/invitaciones`, cuerpo: { email: "nueva@prueba.example.com", verticalRole: "staff" }, topes: 2, exito: 201 },
  { nombre: "reenviar invitacion", ruta: (c) => `/v1/restaurantes/${c.propertyIdA}/admin/staff/invitaciones/${randomUUID()}/reenviar`, cuerpo: {}, topes: 1 },
  { nombre: "alta de sucursal", ruta: () => "/v1/restaurantes/mi-negocio/admin/alta-sucursal", cuerpo: { nombre: "Norte", zonaHoraria: "America/Merida" }, topes: 1, exito: 201 },
  { nombre: "privacidad", metodo: "PUT", ruta: () => "/v1/privacidad/retencion/pedidos", cuerpo: { dias: 90 }, topes: 1 },
  { nombre: "alta de WhatsApp", ruta: (c) => `/v1/restaurantes/${c.propertyIdA}/admin/config/sucursales/${c.propertyIdA}/whatsapp/embedded-signup`, cuerpo: { code: "AQBcodigo-de-meta-123", wabaId: "1234567", phoneNumberId: "555000111" }, topes: 1 },
  { nombre: "importar menu", ruta: (c) => `/v1/restaurantes/${c.propertyIdA}/admin/menu/importar/extraer`, cuerpo: { archivo: { nombre: "m.pdf", base64: PDF } }, topes: 1 },
  { nombre: "foto de un platillo", ruta: (c) => `/v1/restaurantes/${c.propertyIdA}/admin/products/${randomUUID()}/foto`, cuerpo: { contenidoBase64: "AAAA" }, topes: 1 },
  { nombre: "adjuntar un archivo al chat", ruta: (c) => `/v1/restaurantes/${c.propertyIdA}/admin/chat-datos/adjuntos`, cuerpo: { nombre: "a.csv", contenidoBase64: Buffer.from("a,b\n1,2\n").toString("base64") }, topes: 1, exito: 200 },
];

describe("ruta por ruta", () => {
  for (const { nombre, metodo = "POST", ruta, cuerpo, topes, exito } of RUTAS) {
    it(`${nombre}: cuenta sin sesion tomada y lo que sigue corre con la misma identidad`, async () => {
      const m = await montar();
      const r = await m.app.request(ruta(m.ctx), { ...authedJson(m.ctx.staff.owner.token, cuerpo), method: metodo });
      // Unas terminan bien y otras en su propio 4xx o «no disponible» con estos dobles; un 500 seria una sesion que no se pudo soltar o reabrir.
      expect(r.status).not.toBe(500);
      if (exito) expect(r.status).toBe(exito);
      const contados = m.alContar.slice(0, topes);
      expect(contados).toEqual(Array(topes).fill(0));
      // Antes de contar corrio la membresia de quien pide; ningun tramo posterior cambia de persona.
      expect(m.vigia.sesiones[0]).toBe(m.ctx.staff.owner.id);
      expect(new Set(m.vigia.sesiones.filter((u) => u !== null))).toEqual(new Set([m.ctx.staff.owner.id]));
    });

    it(`${nombre}: con el tope agotado responde 429 y no abre otra sesion`, async () => {
      const m = await montar(1_000_000);
      const r = await m.app.request(ruta(m.ctx), { ...authedJson(m.ctx.staff.owner.token, cuerpo), method: metodo });
      expect(r.status).toBe(429);
      expect(m.alContar).toEqual([0]);
      expect(m.vigia.sesiones).toEqual([m.ctx.staff.owner.id]);
    });
  }

  it("los topes que cuentan en una sesion de sistema no se suman a la de la persona", async () => {
    const m = await montar();
    const raiz = `/v1/restaurantes/${m.ctx.propertyIdA}/admin`;
    const token = m.ctx.staff.owner.token;
    await m.app.request(`${raiz}/cfo/config`, { headers: { authorization: `Bearer ${token}` } });
    await m.app.request(`${raiz}/cfo/exportar?formato=csv`, { headers: { authorization: `Bearer ${token}` } });
    expect(m.vigia.alAbrirSistema.length).toBeGreaterThanOrEqual(2);
    expect(m.vigia.alAbrirSistema.every((n) => n === 0)).toBe(true);
  });

  it("quien no puede invitar sigue sin poder y no gasta cupo", async () => {
    const m = await montar();
    const r = await m.app.request(`/v1/restaurantes/${m.ctx.propertyIdA}/admin/staff/invitaciones`, authedJson(m.ctx.staff.staffSucursalA.token, { email: "x@prueba.example.com", verticalRole: "staff" }));
    expect(r.status).toBe(403);
    expect(m.alContar).toEqual([]);
  });
});

describe("limitador del Copiloto", () => {
  it("suelta la sesion por tramos antes de contar; con una sesion que no se puede soltar falla en vez de retenerla", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const vigia = vigilar(ctx.deps.engine);
    const vistas: number[] = [];
    const limitador: DataChatRateLimiter = { allow: async () => (vistas.push(vigia.estado.abiertas), true) };
    await motorPorTramos(vigia.engine).withAppSession({ userId: ctx.staff.owner.id }, async (db) => {
      expect(vigia.estado.abiertas).toBe(1);
      expect(await limitadorSinSesion(db, limitador).allow("k", 1, 1)).toBe(true);
    });
    expect(vistas).toEqual([0]);
    await expect(vigia.engine.withAppSession({ userId: ctx.staff.owner.id }, (db) => limitadorSinSesion(db, limitador).allow("k", 1, 1))).rejects.toThrow("sigue tomada");
    expect(vistas).toHaveLength(1);
  });
});

describe("codigo", () => {
  const SRC = fileURLToPath(new URL("../src", import.meta.url));
  const archivos = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
  // Lecturas publicas, sin sesion del request, en archivos que ademas tienen rutas del panel.
  const PUBLICAS: Readonly<Record<string, number>> = { "routes/verticals/restaurantes/fotos-producto.ts": 1, "routes/verticals/restaurantes/seguimiento.ts": 2 };

  it("un archivo que usa la sesion del request no cuenta topes reteniendola", () => {
    const faltas: string[] = [];
    let revisados = 0;
    for (const f of archivos) {
      const texto = readFileSync(join(SRC, f), "utf8").replace(/^\s*(\/\/|\*|\/\*).*$/gm, "");
      if (!/\bdbSession\(|c\.get\("db"\)/.test(texto) || f === "limite-sin-sesion.ts") continue;
      revisados += 1;
      const directas = [...texto.matchAll(/(?<![\w.])rateLimit\(/g)].length;
      const delCopiloto = [...texto.matchAll(/(?<!limitadorSinSesion\([\w.]+, )(?:dataChat|deps)\??\.rateLimiter\b(?!\))/g)].length;
      const enSistema = [...texto.matchAll(/consumirTopesEnSesionDeSistema\(deps, \[[\s\S]*?\]([^\]]*?)\);?/g)].filter((m) => !m[1]!.includes('c.get("db"')).length;
      if (directas + delCopiloto + enSistema > (PUBLICAS[f] ?? 0)) faltas.push(`${f}: usa rateLimitSinSesion / limitadorSinSesion, o pasa c.get("db") a consumirTopesEnSesionDeSistema`);
    }
    expect(revisados).toBeGreaterThan(30);
    expect(faltas).toEqual([]);
  });
});
