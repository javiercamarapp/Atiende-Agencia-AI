// Foto de platillo de punta a punta por HTTP: subir (rol, alcance, validacion, bitacora), servir solo la vigente, y base o despliegue sin la 223.
import { describe, expect, it } from "vitest";
import type { FotosProductoRepository, ResultadoFoto } from "@atiende/domain-restaurantes";
import { buildApp } from "../src/app.ts";
import { authedGet, authedJson, buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

const FOTO_ID = "11111111-2222-4333-8444-555555555555";
const URL_FOTO = `/v1/restaurantes/fotos-producto/${FOTO_ID}`;
const jpeg = (w: number, h: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 17, 0, 0xff, 0xda, 0, 2, 0, 0, 0, 0, 0, 0, 0]);
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

async function montar(resultado: ResultadoFoto = { disponible: true, url: URL_FOTO }) {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const guardadas: { org: string; producto: string; bytes: Uint8Array }[] = [];
  const repo: FotosProductoRepository = {
    listo: async () => resultado.disponible,
    guardar: async (org, producto, foto) => {
      if (resultado.disponible && resultado.url) guardadas.push({ org, producto, bytes: foto.bytes });
      return resultado;
    },
    leer: async (id) => (id === FOTO_ID && guardadas[0] ? { tipo: "image/jpeg", bytes: guardadas[0].bytes } : null),
  };
  const app = buildApp({ ...ctx.deps, fotosProductoRepo: () => repo });
  const base = `/v1/restaurantes/${ctx.propertyIdA}/admin`;
  const alta = await app.request(`${base}/products`, authedJson(ctx.staff.owner.token, { name: "Tacos al pastor", price: 95 }));
  const id = ((await alta.json()) as { product: { id: string } }).product.id;
  return { ctx, app, base, id, guardadas };
}

describe("POST products/:id/foto", () => {
  it("la dueña sube la foto, queda en la bitacora y cualquiera puede verla", async () => {
    const { ctx, app, base, id, guardadas } = await montar();
    const r = await app.request(`${base}/products/${id}/foto`, authedJson(ctx.staff.owner.token, { contenidoBase64: b64(jpeg(640, 640)) }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ imageUrl: URL_FOTO });
    expect(guardadas).toHaveLength(1);
    expect(guardadas[0]).toMatchObject({ org: ctx.organizationId, producto: id });

    const publica = await app.request(URL_FOTO);
    expect(publica.status).toBe(200);
    expect(publica.headers.get("content-type")).toBe("image/jpeg");
    expect(publica.headers.get("x-content-type-options")).toBe("nosniff");
    expect(publica.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(publica.headers.get("cache-control")).toContain("public");
    expect(new Uint8Array(await publica.arrayBuffer())).toEqual(jpeg(640, 640));

    const bitacora = (await (await app.request(`${base}/auditoria`, authedGet(ctx.staff.owner.token))).json()) as { items: { action: string; entityId: string }[] };
    expect(bitacora.items.find((i) => i.action === "producto.foto_actualizada")).toMatchObject({ entityId: id });
  });

  it("caja, repartidor, administrador de una sucursal, otra cuenta y sin sesion no suben", async () => {
    const { ctx, app, base, id, guardadas } = await montar();
    const cuerpo = { contenidoBase64: b64(jpeg(640, 640)) };
    for (const quien of [ctx.staff.staffSucursalA, ctx.staff.repartidor, ctx.staff.adminSucursalA]) {
      expect((await app.request(`${base}/products/${id}/foto`, authedJson(quien.token, cuerpo))).status).toBe(403);
    }
    expect([403, 404]).toContain((await app.request(`${base}/products/${id}/foto`, authedJson(ctx.staff.otroOrgOwner.token, cuerpo))).status);
    expect((await app.request(`${base}/products/${id}/foto`, { method: "POST", body: JSON.stringify(cuerpo) })).status).toBe(401);
    expect(guardadas).toHaveLength(0);
  });

  it("lo que no es una foto cuadrada se rechaza; un platillo que no existe es 404", async () => {
    const { ctx, app, base, id, guardadas } = await montar();
    const subir = (cuerpo: unknown, producto = id) => app.request(`${base}/products/${producto}/foto`, authedJson(ctx.staff.owner.token, cuerpo));
    expect((await subir({})).status).toBe(400);
    expect((await subir({ contenidoBase64: "no es base64!" })).status).toBe(400);
    expect((await subir({ contenidoBase64: Buffer.from("<svg onload=alert(1)></svg>").toString("base64") })).status).toBe(400);
    expect((await subir({ contenidoBase64: b64(jpeg(640, 480)) })).status).toBe(400);
    expect((await subir({ contenidoBase64: "A".repeat(700_000) })).status).toBe(413);
    expect((await subir({ contenidoBase64: b64(jpeg(640, 640)) }, "99999999-9999-4999-8999-999999999999")).status).toBe(404);
    expect(guardadas).toHaveLength(0);
  });

  it("base o despliegue sin la 223: 503 al subir y el catalogo dice que no se puede", async () => {
    const { ctx, app, base, id } = await montar({ disponible: false });
    const cuerpo = { contenidoBase64: b64(jpeg(640, 640)) };
    expect((await app.request(`${base}/products/${id}/foto`, authedJson(ctx.staff.owner.token, cuerpo))).status).toBe(503);
    expect(await (await app.request(`${base}/products/fotos`, authedGet(ctx.staff.owner.token))).json()).toEqual({ subida: false, fotos: {} });
    const sinRepo = buildApp(ctx.deps);
    expect((await sinRepo.request(`${base}/products/${id}/foto`, authedJson(ctx.staff.owner.token, cuerpo))).status).toBe(503);
    expect((await sinRepo.request(URL_FOTO)).status).toBe(404);
  });
});

describe("imageUrl en PATCH", () => {
  it("quitar la foto queda en la bitacora; una direccion que no es https se rechaza", async () => {
    const { ctx, app, base, id } = await montar();
    const patch = (imageUrl: unknown) => app.request(`${base}/products/${id}`, authedJson(ctx.staff.owner.token, { imageUrl }, "PATCH"));
    for (const mala of ["javascript:alert(1)", "data:image/png;base64,AA", "http://x.test/a.png", "/v1/restaurantes/fotos-producto/../x"]) expect((await patch(mala)).status, mala).toBe(400);
    expect((await patch(URL_FOTO)).status).toBe(200);
    expect(await (await app.request(`${base}/products/fotos`, authedGet(ctx.staff.owner.token))).json()).toEqual({ subida: true, fotos: { [id]: URL_FOTO } });
    expect((await patch(null)).status).toBe(200);
    const bitacora = (await (await app.request(`${base}/auditoria`, authedGet(ctx.staff.owner.token))).json()) as { items: { action: string }[] };
    expect(bitacora.items.map((i) => i.action)).toContain("producto.foto_quitada");
  });
});
