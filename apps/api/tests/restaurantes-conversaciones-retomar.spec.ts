// Retomar una conversacion pasadas 24 h con la plantilla `retomar_conversacion`: quien puede, cuando se niega y que queda en el outbox. Repositorios en memoria;
// las reglas de RLS de la toma las verifica scripts/verify-restaurantes-conversaciones-handoff contra Postgres.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { InMemoryTenancyEngine } from "@atiende/db";
import { InMemoryConversacionesRepository } from "@atiende/domain-restaurantes";
import { buildApp } from "../src/app.ts";
import type { AppDeps } from "../src/deps.ts";
import { PLANTILLAS_META, vistaPrevia } from "../src/mensajeria/plantillas-meta.ts";
import { NOTA_RETOMAR, PLANTILLA_RETOMAR } from "../src/routes/verticals/restaurantes/conversaciones-retomar.ts";
import { registrarSupresion } from "../src/supresion/index.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

const TELEFONO = "+5219990000001";
const haceHoras = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

async function montar(opts: { horas?: number; aprobada?: boolean; numero?: boolean } = {}) {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const store = new InMemoryConversacionesRepository({ actorUserId: ctx.staff.staffSucursalA.id });
  let actor = ctx.staff.staffSucursalA.id;
  const deps: AppDeps = { ...ctx.deps, conversacionesRepo: () => store.comoActor(actor) };
  if (opts.numero !== false) ctx.restaurantesRepo.seedWhatsAppChannel(ctx.organizationId, "PNID-1");
  if (opts.aprobada !== false) (ctx.deps.engine as InMemoryTenancyEngine).seedPlantillaAprobada(ctx.organizationId, PLANTILLA_RETOMAR.name);
  const conv = randomUUID();
  const cuando = haceHoras(opts.horas ?? 30);
  store.conversaciones.push({ canal: "whatsapp", id: conv, organizationId: ctx.organizationId, propertyId: ctx.propertyIdA, telefono: TELEFONO, mensajes: [{ rol: "cliente", texto: "Me faltó una salsa", createdAt: cuando }], actividadAt: cuando });
  const handoffId = await store.tomar(ctx.organizationId, ctx.propertyIdA, "whatsapp", conv);
  const app = buildApp(deps);
  const url = `/v1/restaurantes/${ctx.propertyIdA}/admin/handoffs/${handoffId}/retomar`;
  const outbox = () => ctx.restaurantesRepo.getOutbox().filter((o) => o.eventType === "whatsapp.retomar_conversacion");
  const enviar = (token = ctx.staff.staffSucursalA.token, cuerpo: unknown = { confirmar: true }) => app.request(url, authedJson(token, cuerpo, "POST"));
  const consultar = async (token = ctx.staff.staffSucursalA.token) => (await (await app.request(url, authedGet(token))).json()) as { puede: boolean; motivo: string | null; mensaje: string | null; vistaPrevia: string };
  return { ctx, store, app, url, outbox, enviar, consultar, handoffId, conv, como: (id: string) => { actor = id; } };
}

describe("retomar una conversacion pasadas 24 h", () => {
  it("con confirmacion: sale SOLO como plantilla, respeta la lista de bajas y deja una nota; no se puede mandar dos veces en la misma pausa", async () => {
    const t = await montar();
    const antes = await t.consultar();
    expect(antes).toMatchObject({ puede: true, motivo: null });
    expect(t.outbox()).toHaveLength(0);

    const r = await t.enviar();
    expect(r.status).toBe(201);
    const texto = await r.text();
    expect(texto).not.toContain("999");
    expect(t.outbox()).toHaveLength(1);
    const p = t.outbox()[0]!.payload as { to: string; body: string; solo_plantilla: boolean; transaccional: boolean; template: { name: string; language: string; params: string[] } };
    expect(p).toMatchObject({ to: TELEFONO, phone_number_id: "PNID-1", solo_plantilla: true, transaccional: false, template: { name: "retomar_conversacion", language: "es_MX" } });
    // El texto que se confirmo es el mismo que redacta el catalogo.
    const plantilla = PLANTILLAS_META.find((x) => x.nombre === PLANTILLA_RETOMAR.name)!;
    expect(p.template.params).toHaveLength(plantilla.variables.length);
    expect(vistaPrevia(plantilla)).toContain(antes.vistaPrevia.replace(p.template.params[0]!, plantilla.variables[0]!.ejemplo));
    expect(p.body).toBe(antes.vistaPrevia);
    expect(t.store.notas.map((n) => n.texto)).toEqual([NOTA_RETOMAR]);

    expect(await t.consultar()).toMatchObject({ puede: false, motivo: "ya_enviado" });
    expect((await t.enviar()).status).toBe(409);
    expect(t.outbox()).toHaveLength(1);
  });

  it("sin confirmar no se envia nada", async () => {
    const t = await montar();
    for (const cuerpo of [{}, { confirmar: "true" }, { confirmar: false }]) expect((await t.enviar(undefined, cuerpo)).status).toBe(400);
    expect(t.outbox()).toHaveLength(0);
  });

  it.each([
    ["el cliente escribio hace menos de 24 h", { horas: 2 }, "ventana_abierta"],
    ["Meta no la ha aprobado", { aprobada: false }, "sin_plantilla"],
    ["la sucursal no tiene numero", { numero: false }, "sin_numero"],
  ] as const)("%s: lo dice y responde 409", async (_n, opts, motivo) => {
    const t = await montar(opts);
    const c = await t.consultar();
    expect(c).toMatchObject({ puede: false, motivo });
    expect(c.mensaje).toBeTruthy();
    expect((await t.enviar()).status).toBe(409);
    expect(t.outbox()).toHaveLength(0);
    expect(t.store.notas).toHaveLength(0);
  });

  it("un cliente que pidio la baja no recibe el mensaje", async () => {
    const t = await montar();
    await t.ctx.deps.engine.withAppSession({ userId: null }, (db) => registrarSupresion(db, { tipo: "telefono", valor: TELEFONO, motivo: "baja", origen: "prueba" }));
    expect(await t.consultar()).toMatchObject({ puede: false, motivo: "baja" });
    expect((await t.enviar()).status).toBe(409);
    expect(t.outbox()).toHaveLength(0);
  });

  it("solo quien tomo la conversacion; el repartidor, otra organizacion y sin sesion quedan fuera", async () => {
    const t = await montar();
    t.como(t.ctx.staff.owner.id);
    expect((await t.enviar(t.ctx.staff.owner.token)).status).toBe(403);
    expect((await t.enviar(t.ctx.staff.repartidor.token)).status).toBe(403);
    expect((await t.enviar(t.ctx.staff.otroOrgOwner.token)).status).toBeGreaterThanOrEqual(403);
    expect((await t.app.request(t.url)).status).toBe(401);
    expect(t.outbox()).toHaveLength(0);
  });

  it("una conversacion devuelta o inexistente no se retoma; base sin migrar: 503", async () => {
    const t = await montar();
    await t.store.devolver(t.ctx.organizationId, t.ctx.propertyIdA, t.handoffId);
    expect((await t.enviar()).status).toBe(403);
    expect((await t.app.request(t.url.replace(t.handoffId, randomUUID()), authedGet(t.ctx.staff.staffSucursalA.token))).status).toBe(404);
    t.store.disponible = false;
    expect((await t.enviar()).status).toBe(503);
  });
});
