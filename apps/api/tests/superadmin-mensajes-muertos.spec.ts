// Mensajes sin entregar: lista sin datos personales y reintento con confirmacion, verificacion reciente y bitacora (core.superadmin_action_intent).
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { InMemoryCoreRepository, InMemorySuperadminAccionesRepository, OutboxDeadMessageDetailRow } from "@atiende/db";
import { signAccessToken } from "@atiende/core-auth";
import { buildApp } from "../src/app.ts";
import { motivoNoReintentable } from "../src/salud/mensajes-muertos.ts";
import { isSensitiveRoute } from "../src/superadmin-seguridad/step-up.ts";
import { buildTestDeps } from "./fixtures.ts";

const LISTA = "/superadmin/salud/mensajes-muertos";
const hace = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const fila = (extra: Partial<OutboxDeadMessageDetailRow> = {}): OutboxDeadMessageDetailRow => ({
  queueName: "restaurantes", id: randomUUID(), organizationId: randomUUID(), organizationName: "Taquería Demo", channel: "whatsapp", eventType: "whatsapp.inbound_reply",
  error: "Graph API respondió 400: numero 9991112222 invalido", createdAt: hace(1), payload: { to: "+529991112222", body: "Hola Ana" }, ...extra,
});

async function armar(filas: OutboxDeadMessageDetailRow[]) {
  const base = await buildTestDeps();
  const id = randomUUID();
  const core = base.deps.coreRepo as InMemoryCoreRepository;
  core.addStaff({ id, email: "sa@example.com", passwordHash: null, fullName: "SA", createdVia: "seed", emailVerifiedAt: new Date().toISOString() });
  core.addPlatformSuperadmin(id);
  const acciones = base.deps.accionesRepo as InMemorySuperadminAccionesRepository;
  acciones.addPlatformSuperadmin(id);
  for (const f of filas) acciones.seedOutboxDeadMessage(f);
  const firmar = (sub: string) => signAccessToken({ sub, org_id: "", vertical: "restaurantes", property_ids: null, email: "sa@example.com" }, base.deps.env.jwtSecret, base.deps.env.accessTokenTtlSeconds);
  const token = await firmar(id);
  const app = buildApp(base.deps);
  const reintentar = (mensajeId: string, cuerpo: unknown = { confirmado: true }, t = token) =>
    app.request(`${LISTA}/${mensajeId}/reintentar`, { method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: JSON.stringify(cuerpo) });
  const listar = (t = token) => app.request(LISTA, { headers: { authorization: `Bearer ${t}` } });
  return { acciones, id, reintentar, listar, ajeno: await firmar(randomUUID()) };
}

describe("motivoNoReintentable", () => {
  const ahora = new Date();
  it.each([
    [{}, null],
    [{ error: "suprimido" }, "suprimido"],
    [{ error: "tope_mensajes_plan" }, "tope_plan"],
    [{ eventType: "auth.codigo_acceso", createdAt: hace(0) }, "codigo_acceso"],
    [{ createdAt: hace(25) }, "vencido"],
    [{ eventType: "order.status.en_camino", createdAt: hace(2) }, null],
    [{ eventType: "order.status.en_camino", createdAt: hace(4) }, "vencido"],
    [{ eventType: "order.created.email", channel: "email", createdAt: hace(48) }, null],
    [{ createdAt: "no-es-fecha" }, "vencido"],
  ] as const)("%o -> %s", (extra, esperado) => {
    expect(motivoNoReintentable(fila(extra), ahora)).toBe(esperado);
  });
});

describe(`GET ${LISTA}`, () => {
  it("lista con el motivo depurado y el bloqueo; nunca telefono, texto ni payload; 403 a quien no es superadmin", async () => {
    const t = await armar([fila({ createdAt: hace(1) }), fila({ error: "envio_incierto: Graph API no respondio en 8000 ms", createdAt: hace(1.1) }), fila({ eventType: "auth.codigo_acceso", createdAt: hace(1.2) })]);
    const res = await t.listar();
    const texto = await res.text();
    const { mensajes, disponible } = JSON.parse(texto) as { disponible: boolean; mensajes: { incierto: boolean; bloqueo: string | null }[] };
    expect(disponible).toBe(true);
    expect(mensajes.map((m) => [m.incierto, m.bloqueo])).toEqual([[false, null], [true, null], [false, "codigo_acceso"]]);
    expect(texto).not.toMatch(/9991112222|Hola Ana|payload/);
    expect((await t.listar(t.ajeno)).status).toBe(403);
  });
});

describe(`POST ${LISTA}/:id/reintentar`, () => {
  it("exige verificacion reciente como las demas acciones sensibles", () => {
    expect(isSensitiveRoute("POST", `${LISTA}/${randomUUID()}/reintentar`)).toBe(true);
    expect(isSensitiveRoute("GET", LISTA)).toBe(false);
  });

  it("con confirmacion lo devuelve a la cola y deja la accion en la bitacora sin datos del cliente; la segunda vez 404", async () => {
    const m = fila();
    const t = await armar([m]);
    expect((await t.reintentar(m.id)).status).toBe(200);
    const [accion] = await t.acciones.listIntentsForSuperadmin(t.id, 10);
    expect(accion).toMatchObject({ tipo: "reencolar_mensaje_muerto", estado: "executed", creadoPor: t.id, payload: { queue: "restaurantes", mensajeId: m.id } });
    expect(JSON.stringify(accion)).not.toMatch(/9991112222|Ana/);
    expect((await t.reintentar(m.id)).status).toBe(404);
  });

  it("sin confirmar 400, id invalido 400, ajeno 403 y bloqueados 409: ninguno ejecuta nada", async () => {
    const m = fila();
    const bloqueados = [fila({ error: "suprimido" }), fila({ eventType: "auth.codigo_acceso" }), fila({ createdAt: hace(30) })];
    const t = await armar([m, ...bloqueados]);
    expect((await t.reintentar(m.id, {})).status).toBe(400);
    expect((await t.reintentar("no-es-uuid")).status).toBe(400);
    expect((await t.reintentar(m.id, { confirmado: true }, t.ajeno)).status).toBe(403);
    for (const b of bloqueados) expect((await t.reintentar(b.id)).status).toBe(409);
    expect(await t.acciones.listIntentsForSuperadmin(t.id, 10)).toEqual([]);
  });
});
