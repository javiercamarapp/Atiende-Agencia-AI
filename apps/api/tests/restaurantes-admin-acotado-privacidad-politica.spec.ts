// Admin ACOTADO (membresia con `property_ids`): la configuracion de privacidad y la politica de reincidencia de clientes son UNA fila por
// organizacion. Quien solo gobierna algunas sucursales no las cambia (403); el admin general y el dueño si. Leerlas sigue permitido.
import { describe, expect, it } from "vitest";
import { InMemoryPrivacidadRepository } from "@atiende/domain-restaurantes";
import { buildApp } from "../src/app.ts";
import type { AppDeps } from "../src/deps.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

const PRIVACIDAD = { responsable: "Restaurante Demo", avisoUrl: "https://ejemplo.test/aviso", avisoVersion: "v1", retencionConversacionesDias: 90, retencionVozDias: 30, exigirConsentimientoGrabacion: true };
const POLITICA = { umbralNoRecogidos: 3, ventanaDias: 30 };

describe("escrituras de toda la organizacion: privacidad y politica de clientes", () => {
  for (const [nombre, ruta, cuerpo] of [
    ["configuracion de privacidad", "/privacidad/configuracion", PRIVACIDAD],
    ["politica de reincidencia", "/customers/policy", POLITICA],
  ] as const) {
    it(`${nombre}: 403 al admin acotado; el admin general y el dueño no reciben 403`, async () => {
      const ctx = await buildRestaurantesKpiTestContext(buildApp);
      const app = buildApp(ctx.deps);
      const url = `/v1/restaurantes/${ctx.propertyIdA}/admin${ruta}`;
      expect((await app.request(url, authedJson(ctx.staff.adminSucursalA.token, cuerpo, "PUT"))).status).toBe(403);
      expect((await app.request(url, authedJson(ctx.staff.admin.token, cuerpo, "PUT"))).status).not.toBe(403);
      expect((await app.request(url, authedJson(ctx.staff.owner.token, cuerpo, "PUT"))).status).not.toBe(403);
    });

    it(`${nombre}: el admin acotado la sigue pudiendo leer`, async () => {
      const ctx = await buildRestaurantesKpiTestContext(buildApp);
      const app = buildApp(ctx.deps);
      expect((await app.request(`/v1/restaurantes/${ctx.propertyIdA}/admin${ruta}`, authedGet(ctx.staff.adminSucursalA.token))).status).not.toBe(403);
    });
  }

  it("politica de reincidencia: el intento del acotado no cambia el valor guardado", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const app = buildApp(ctx.deps);
    const url = `/v1/restaurantes/${ctx.propertyIdA}/admin/customers/policy`;
    const leer = async () => ((await (await app.request(url, authedGet(ctx.staff.owner.token))).json()) as { policy: unknown }).policy;
    const antes = await leer();
    await app.request(url, authedJson(ctx.staff.adminSucursalA.token, { umbralNoRecogidos: 0, ventanaDias: 7 }, "PUT"));
    expect(await leer()).toEqual(antes);
  });

  it("privacidad: con el repositorio presente, el acotado no cambia nada y el cambio del admin general queda en la bitacora", async () => {
    const ctx = await buildRestaurantesKpiTestContext(buildApp);
    const privacy = new InMemoryPrivacidadRepository();
    const deps: AppDeps = { ...ctx.deps, privacidadRepo: () => privacy };
    const app = buildApp(deps);
    const url = `/v1/restaurantes/${ctx.propertyIdA}/admin/privacidad/configuracion`;
    expect((await app.request(url, authedJson(ctx.staff.adminSucursalA.token, { ...PRIVACIDAD, retencionVozDias: 0 }, "PUT"))).status).toBe(403);
    expect(privacy.configs.get(ctx.organizationId)).toBeUndefined();
    expect((await app.request(url, authedJson(ctx.staff.admin.token, PRIVACIDAD, "PUT"))).status).toBe(200);
    const filas = ctx.restaurantesRepo.auditLog.filter((f) => f.action === "privacidad.configuracion_actualizada");
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ actorUserId: ctx.staff.admin.id, entityType: "configuracion" });
  });
});
