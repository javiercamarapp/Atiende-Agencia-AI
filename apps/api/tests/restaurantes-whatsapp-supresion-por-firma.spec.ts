// BAJA / ALTA por el webhook de WhatsApp de restaurantes segun QUIEN firmo el evento. La lista de supresion de plataforma es global (detiene
// los avisos proactivos de todas las organizaciones a ese contacto): solo la cambia un evento firmado por la app de plataforma. Un evento
// firmado con la app propia de una organizacion escribe unicamente en la lista de ESA organizacion. El limite de entrada de un evento firmado
// por una organizacion se cuenta por su credencial, no por un dato del cuerpo.
import { createHmac, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { TenancyEngine, TenantDbSession } from "@atiende/core-tenancy";
import type { WhatsAppTurnHandler } from "@atiende/domain-restaurantes";
import { buildApp } from "../src/app.ts";
import { aadCredencialMeta, crearCifradorCredencialesMeta, crearResolutorCredencialesMeta, hashVerifyToken, type FilaCredencialSistema } from "../src/whatsapp-credenciales/index.ts";
import { buildTestDeps, TEST_ENV } from "./fixtures.ts";

const cifrador = crearCifradorCredencialesMeta(randomBytes(32), 1);
// Valores de prueba armados en ejecucion.
const SECRETO_ORG = ["app", "propia", "de", "prueba"].join("-");
const NUMERO_ORG = "5550001";
const NUMERO_PLATAFORMA = "1234567890";
const URL = "/v1/restaurantes/whatsapp/webhook";

function firmado(body: unknown, secreto: string): RequestInit {
  const raw = JSON.stringify(body);
  const bytes = new TextEncoder().encode(raw);
  return { method: "POST", body: raw, headers: { "content-type": "application/json", "content-length": String(bytes.byteLength), "x-hub-signature-256": `sha256=${createHmac("sha256", secreto).update(bytes).digest("hex")}` } };
}

const mensajes = (pn: string, texto: string, remitentes: readonly string[]) => ({
  entry: [{ changes: [{ value: { metadata: { phone_number_id: pn }, messages: remitentes.map((from, i) => ({ id: `wamid.${pn}.${texto}.${i}`, from, type: "text", text: { body: texto } })) } }] }],
});

async function setup(modo: "migrada" | "sin_migrar" = "migrada") {
  const base = await buildTestDeps();
  base.restaurantesRepo.seedWhatsAppBranchChannel(base.organizationId, base.propertyId, NUMERO_ORG);
  const fila: FilaCredencialSistema = {
    id: "cred-org",
    organization_id: base.organizationId,
    app_id: "100001",
    waba_id: "200001",
    app_secret_cifrado: cifrador.cifrar(SECRETO_ORG, aadCredencialMeta("cred-org", base.organizationId, "app_secret")),
    access_token_cifrado: cifrador.cifrar("token-de-prueba", aadCredencialMeta("cred-org", base.organizationId, "access_token")),
    verify_token_hash: hashVerifyToken("verify-de-prueba"),
    phone_number_ids: [NUMERO_ORG],
  };
  const resolutor = crearResolutorCredencialesMeta({ leer: async () => [fila], cifrador });
  // Consultas a las listas de supresion: se registran por funcion y se responden como lo haria la base.
  const sql: Array<{ fn: string; params: unknown[] }> = [];
  const envolver = (session: TenantDbSession): TenantDbSession => ({
    exec: (s) => session.exec(s),
    query: async <T>(texto: string, params?: unknown[]) => {
      const fn = /core\.(registrar_supresion_organizacion|reactivar_supresion_organizacion|esta_suprimido_en_organizacion|registrar_supresion|reactivar_supresion_baja|esta_suprimido)\(/.exec(texto)?.[1];
      if (!fn) return session.query<T>(texto, params);
      sql.push({ fn, params: params ?? [] });
      if (fn.endsWith("_organizacion") && modo === "sin_migrar") throw Object.assign(new Error(`function core.${fn} does not exist`), { code: "42883" });
      if (fn.startsWith("registrar")) return { rows: [{ nueva: true }] as unknown as T[] };
      if (fn.startsWith("reactivar")) return { rows: [{ quitada: true }] as unknown as T[] };
      return { rows: [{ suprimido: false }] as unknown as T[] };
    },
  });
  const engine: TenancyEngine = { withAppSession: (claims, fn) => base.deps.engine.withAppSession(claims, (s) => fn(envolver(s))) };
  const turnos: string[] = [];
  const turnHandler: WhatsAppTurnHandler = {
    async handleInboundMessage(args) {
      turnos.push(args.messages[args.messages.length - 1]!.content);
      return { reply: "ok", orderId: null, propertyId: null };
    },
  };
  const app = buildApp({ ...base.deps, engine, turnHandler, whatsappMeta: { cifrador, resolutor } });
  const llamadas = (fn: string) => sql.filter((q) => q.fn === fn);
  const confirmaciones = async () => base.restaurantesRepo.getOutbox().filter((o) => /baja_confirmada|alta_confirmada/.test(o.eventType));
  return { ...base, app, turnos, llamadas, confirmaciones };
}

describe("evento firmado con la app propia de una organizacion", () => {
  const AJENOS = ["5215500000001", "5215500000002", "5215500000003"];

  it("BAJA: no toca la lista de plataforma; registra la baja solo en la lista de esa organizacion y confirma una vez por contacto", async () => {
    const s = await setup();
    const res = await s.app.request(URL, firmado(mensajes(NUMERO_ORG, "BAJA", AJENOS), SECRETO_ORG));
    expect(res.status).toBe(200);
    expect(s.llamadas("registrar_supresion")).toEqual([]);
    expect(s.llamadas("registrar_supresion_organizacion")).toHaveLength(AJENOS.length);
    for (const q of s.llamadas("registrar_supresion_organizacion")) expect(q.params[0]).toBe(s.organizationId);
    expect(s.turnos).toEqual([]);
    const confirmaciones = await s.confirmaciones();
    expect(confirmaciones).toHaveLength(AJENOS.length);
    // La confirmacion habla de ESTE negocio (la baja no es de toda la plataforma).
    for (const c of confirmaciones) expect((c.payload as { body: string }).body).toContain("este negocio");
  });

  it("ALTA: no borra bajas de la lista de plataforma; reactiva solo en la lista de esa organizacion", async () => {
    const s = await setup();
    const res = await s.app.request(URL, firmado(mensajes(NUMERO_ORG, "ALTA", AJENOS), SECRETO_ORG));
    expect(res.status).toBe(200);
    expect(s.llamadas("reactivar_supresion_baja")).toEqual([]);
    expect(s.llamadas("reactivar_supresion_organizacion")).toHaveLength(AJENOS.length);
    for (const q of s.llamadas("reactivar_supresion_organizacion")) expect(q.params[0]).toBe(s.organizationId);
  });

  it("base sin la lista por organizacion (migracion pendiente): no se escribe en ninguna lista y el mensaje sigue al agente", async () => {
    const s = await setup("sin_migrar");
    const res = await s.app.request(URL, firmado(mensajes(NUMERO_ORG, "BAJA", [AJENOS[0]!]), SECRETO_ORG));
    expect(res.status).toBe(200);
    expect(s.llamadas("registrar_supresion")).toEqual([]);
    expect(s.llamadas("reactivar_supresion_baja")).toEqual([]);
    expect(s.turnos).toEqual(["BAJA"]);
  });

  it("el limite de entrada se cuenta por credencial: cambiar el primer numero del cuerpo no abre un cupo nuevo", async () => {
    const s = await setup();
    let ultimo = 0;
    for (let i = 0; i <= 120; i += 1) {
      const cuerpo = { entry: [{ changes: [{ value: { metadata: { phone_number_id: `desechable-${i}` }, messages: [] } }, { value: { metadata: { phone_number_id: NUMERO_ORG }, messages: [] } }] }] };
      ultimo = (await s.app.request(URL, firmado(cuerpo, SECRETO_ORG))).status;
    }
    expect(ultimo).toBe(429);
  });
});

describe("evento firmado por la app de plataforma (sin cambios)", () => {
  it("BAJA: registra en la lista de plataforma y confirma con el texto de siempre", async () => {
    const s = await setup();
    const res = await s.app.request(URL, firmado(mensajes(NUMERO_PLATAFORMA, "BAJA", ["5219991234567"]), TEST_ENV.whatsappAppSecret));
    expect(res.status).toBe(200);
    expect(s.llamadas("registrar_supresion")).toHaveLength(1);
    expect(s.llamadas("registrar_supresion_organizacion")).toEqual([]);
    const confirmaciones = await s.confirmaciones();
    expect(confirmaciones).toHaveLength(1);
    expect((confirmaciones[0]!.payload as { body: string }).body).toContain("Atiende");
  });

  it("ALTA: reactiva en la lista de plataforma", async () => {
    const s = await setup();
    const res = await s.app.request(URL, firmado(mensajes(NUMERO_PLATAFORMA, "ALTA", ["5219991234567"]), TEST_ENV.whatsappAppSecret));
    expect(res.status).toBe(200);
    expect(s.llamadas("reactivar_supresion_baja")).toHaveLength(1);
  });
});
