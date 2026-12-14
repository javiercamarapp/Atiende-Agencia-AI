// La campana (GET /notifications, GET /notifications/unread-count, POST /notifications/:id/read, NOTIF-B) sirve lo que el
// CATALOGO define para un evento del ciclo de restaurantes: el punto rojo se enciende al llegar la notificacion, trae
// tipo/severidad/categoria y el enlace RESUELTO a la pantalla origen, y se apaga al leerla; una nueva vuelve a encenderlo.
// El SQL real (destinatarios por rol, dedupe, RLS) lo cubre scripts/verify-notificaciones-productor contra Postgres real;
// aqui la notificacion se siembra como la dejaria la base (con `{orgSlug}` ya reemplazado).
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eventoPorId } from "@atiende/db";
import type { InMemoryCoreRepository } from "@atiende/db";
import { buildApp } from "../src/app.ts";
import { buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

const get = (app: ReturnType<typeof buildApp>, path: string, token: string) => app.request(path, { headers: { authorization: `Bearer ${token}` } });
const ORG_SLUG = "los-taquitos-de-pm";

describe("la campana recibe los eventos del ciclo", () => {
  it("un pedido nuevo enciende el punto rojo con el enlace a Pedidos; leerlo lo apaga; otro evento lo enciende de nuevo", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const core = ctx.deps.coreRepo as InMemoryCoreRepository;
    const catalogo = eventoPorId("restaurantes.pedido.nuevo")!;
    const emitir = (staffId: string) =>
      core.addNotification(staffId, {
        id: randomUUID(),
        vertical: "restaurantes",
        titulo: catalogo.titulo,
        cuerpo: null,
        entidadTipo: null,
        entidadId: null,
        createdAt: new Date().toISOString(),
        tipo: catalogo.id,
        categoria: catalogo.categoria,
        severidad: catalogo.severidad as "info" | "atencion" | "critica",
        enlace: catalogo.enlace.replace("{orgSlug}", ORG_SLUG),
        organizationId: ctx.organizationId,
      });
    const app = buildApp(ctx.deps);
    const token = ctx.staff.staffSucursalA.token;

    expect(((await (await get(app, "/notifications/unread-count", token)).json()) as { unreadCount: number }).unreadCount).toBe(0);
    emitir(ctx.staff.staffSucursalA.id);

    const lista = (await (await get(app, "/notifications", token)).json()) as { notifications: Array<{ id: string; tipo: string; titulo: string; severidad: string; categoria: string; enlace: string; readAt: string | null }>; unreadCount: number };
    expect(lista.unreadCount).toBe(1);
    expect(lista.notifications[0]).toMatchObject({
      tipo: catalogo.id,
      titulo: catalogo.titulo,
      severidad: catalogo.severidad,
      categoria: catalogo.categoria,
      enlace: `/restaurantes/${ORG_SLUG}/pedidos`,
      readAt: null,
    });

    expect((await app.request(`/notifications/${lista.notifications[0]!.id}/read`, { method: "POST", headers: { authorization: `Bearer ${token}` } })).status).toBeLessThan(300);
    expect(((await (await get(app, "/notifications/unread-count", token)).json()) as { unreadCount: number }).unreadCount).toBe(0);

    emitir(ctx.staff.staffSucursalA.id);
    expect(((await (await get(app, "/notifications/unread-count", token)).json()) as { unreadCount: number }).unreadCount).toBe(1);

    // Otro usuario no recibe lo del primero: la campana es por destinatario.
    expect(((await (await get(app, "/notifications/unread-count", ctx.staff.repartidor.token)).json()) as { unreadCount: number }).unreadCount).toBe(0);
  });
});
