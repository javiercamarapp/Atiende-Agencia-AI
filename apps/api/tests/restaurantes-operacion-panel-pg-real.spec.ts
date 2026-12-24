// Panel del operador contra Postgres REAL, con el motor de produccion y la sesion que usa `dbSession` (rol `authenticated` + auth.uid() de la persona). Los
// dobles en memoria no ven RLS, GRANT ni las funciones «solo sistema» (crear el pedido lo es): esta prueba recorre el dia completo por HTTP.
//
// Se omite sin `VERIFY_PGURL`. Lo corre `scripts/verify-restaurantes-operacion-captura/run.sh` (Postgres efimero con TODAS las migraciones).
import { randomUUID } from "node:crypto";
import pg from "pg";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApiError, signAccessToken } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { PostgresCoreRepository, openManagedPostgres } from "@atiende/db";
import type { ManagedPostgresEngine } from "@atiende/db";
import { PostgresAutopilotoRepository, PostgresOperacionPanelRepository, PostgresRestaurantesRepository } from "@atiende/domain-restaurantes";
import { esquemaColaSalida, esquemaDespachoSalida, esquemaEntregasChoferSalida, esquemaOperacionHoy, esquemaRespuestaCotizar, esquemaRespuestaCrearPedido, esquemaViajesSalida } from "@atiende/domain-restaurantes/operacion";
import type { Esquema } from "@atiende/domain-restaurantes/operacion";
import type { AppDeps } from "../src/deps.ts";
import { restaurantesAdminOrdersRoutes } from "../src/routes/verticals/restaurantes/admin-orders.ts";
import { restaurantesOperacionPanelRoutes } from "../src/routes/verticals/restaurantes/operacion-panel.ts";
import { restaurantesRepartidorHistorialRoutes } from "../src/routes/verticals/restaurantes/repartidor-historial.ts";

const PGURL = process.env.VERIFY_PGURL;
const JWT = "pg-real-jwt-secret";
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- cuerpo JSON que cada caso afirma campo por campo
type Cuerpo = Record<string, any>;

describe.skipIf(!PGURL)("panel del operador contra Postgres real", () => {
  const ORG = randomUUID();
  const A = randomUUID();
  const B = randomUUID();
  const TACO = randomUUID();
  const REFRESCO = randomUUID();
  const CERVEZA = randomUUID();
  let engine: ManagedPostgresEngine;
  let admin: pg.Client;
  let app: Hono<CoreAuthHonoEnv>;
  const gente: Record<string, { id: string; token: string }> = {};

  async function persona(clave: string, rol: string, props: readonly string[] | null, perfil: string | null = null): Promise<void> {
    const id = randomUUID();
    const email = `${clave}-${id.slice(0, 8)}@example.com`;
    await admin.query("insert into core.staff_user (id, email, full_name, created_via) values ($1,$2,$3,'seed')", [id, email, clave]);
    await admin.query("insert into core.membership (user_id, organization_id, property_ids, platform_role, vertical_role, perfil_operativo) values ($1,$2,$3,$4,$5,$6)", [id, ORG, props, rol === "owner" ? "owner" : "member", rol, perfil]);
    gente[clave] = { id, token: await signAccessToken({ sub: id, org_id: ORG, vertical: "restaurantes", property_ids: props as string[] | null, email }, JWT, 900) };
  }

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: PGURL });
    await admin.connect();
    await admin.query("insert into core.organization (id, vertical, name, slug) values ($1,'restaurantes','Operacion PG',$2)", [ORG, `operacion-${ORG.slice(0, 8)}`]);
    await admin.query("insert into core.property (id, organization_id, name) values ($1,$3,'Norte'), ($2,$3,'Sur')", [A, B, ORG]);
    await admin.query("insert into restaurantes.branch_detail (property_id, organization_id, slug, phone) values ($1,$3,'norte','9995550001'), ($2,$3,'sur','9995550002')", [A, B, ORG]);
    await admin.query("insert into restaurantes.branch_policy (property_id, organization_id, pedido_minimo_domicilio) values ($1,$2,150)", [A, ORG]);
    const cat = randomUUID();
    const cervezas = randomUUID();
    await admin.query("insert into restaurantes.categories (id, organization_id, name, slug) values ($1,$3,'Tacos','tacos'), ($2,$3,'Cervezas','cervezas')", [cat, cervezas, ORG]);
    await admin.query("insert into restaurantes.products (id, organization_id, category_id, name, price) values ($1,$4,$5,'Tacos al pastor (orden de 3)',90), ($2,$4,$5,'Refresco',30), ($3,$4,$6,'Cerveza clara',50)", [TACO, REFRESCO, CERVEZA, ORG, cat, cervezas]);
    for (const p of [A, B]) await admin.query("insert into restaurantes.branch_products (property_id, product_id, price) values ($1,$2,100), ($1,$3,30), ($1,$4,50)", [p, TACO, REFRESCO, CERVEZA]);
    const centro = randomUUID();
    const lejos = randomUUID();
    await admin.query("insert into restaurantes.known_zone (id, organization_id, name, lat, lng) values ($1,$3,'Centro',20.96,-89.62), ($2,$3,'Itzimna',21.0,-89.6)", [centro, lejos, ORG]);
    await admin.query("insert into restaurantes.branch_delivery_zone (property_id, zone_id, organization_id) values ($1,$3,$5), ($2,$4,$5)", [A, B, centro, lejos, ORG]);
    await admin.query("insert into restaurantes.whatsapp_channel_config (organization_id, phone_number_id) values ($1,$2)", [ORG, `pn-${ORG.slice(0, 8)}`]);
    await persona("dueno", "owner", null);
    await persona("encargado", "staff", [A], "encargado");
    await persona("cajero", "staff", [A], "cajero");
    await persona("sur", "staff", [B]);
    await persona("luis", "repartidor", [A]);
    await persona("pedro", "repartidor", [A]);

    engine = openManagedPostgres({ connectionString: PGURL!, ssl: false, poolMax: 6 });
    type Db = ConstructorParameters<typeof PostgresRestaurantesRepository>[0];
    const deps = {
      env: { jwtSecret: JWT },
      engine,
      restaurantesRepo: (db: Db) => new PostgresRestaurantesRepository(db),
      operacionPanelRepo: (db: Db) => new PostgresOperacionPanelRepository(db),
      autopilotoRepo: (db: Db) => new PostgresAutopilotoRepository(db),
      coreStaffRepo: (db: Db) => new PostgresCoreRepository(db),
      coreRepo: { findMembershipsByUserId: async () => [] },
    } as unknown as AppDeps;
    app = new Hono<CoreAuthHonoEnv>();
    app.onError((err, c) => {
      if (err instanceof ApiError) return c.json({ code: err.code, message: err.message, details: err.details }, err.status as 400);
      return c.json({ code: "internal_error", detail: err instanceof Error ? `${err.message} ${(err as { code?: string }).code ?? ""}` : String(err) }, 500);
    });
    app.route("/", restaurantesOperacionPanelRoutes(deps));
    app.route("/", restaurantesAdminOrdersRoutes(deps));
    app.route("/", restaurantesRepartidorHistorialRoutes(deps));
  });
  afterAll(async () => {
    await engine?.stop();
    await admin?.end();
  });

  async function pedir(quien: string, metodo: "GET" | "POST" | "PATCH", ruta: string, cuerpo?: unknown, llave?: string, sucursal = A): Promise<{ status: number; body: Cuerpo }> {
    const res = await app.request(`/v1/restaurantes/${sucursal}/${ruta}`, {
      method: metodo,
      headers: { authorization: `Bearer ${gente[quien]!.token}`, ...(cuerpo !== undefined ? { "content-type": "application/json" } : {}), ...(llave ? { "idempotency-key": llave } : {}) },
      ...(cuerpo !== undefined ? { body: JSON.stringify(cuerpo) } : {}),
    });
    return { status: res.status, body: (await res.json()) as Cuerpo };
  }
  function cumple(esquema: Esquema<unknown>, cuerpo: unknown): void {
    const r = esquema.validar(cuerpo);
    if (!r.ok) throw new Error(JSON.stringify(r.errores));
  }

  let sufijo = 100;
  const captura = (extra: Cuerpo = {}): Cuerpo => ({
    propertyId: A,
    canalCaptura: "llamada",
    canal: "domicilio",
    cliente: { telefono: `+529995551${String(sufijo++).padStart(3, "0")}`, nombre: "Cliente de prueba" },
    direccion: { texto: "Calle Ficticia 10", colonia: "Centro" },
    indicacionesEntrega: "Portón negro",
    items: [{ productId: TACO, cantidad: 2, modificadores: ["tortilla_maiz"], nota: "sin cebolla" }],
    ...extra,
  });
  const completa = (extra: Cuerpo = {}): Cuerpo => ({ ...captura(), confirmarYa: true, pago: { forma: "efectivo", pagaCon: 500 }, consentimientoWhatsapp: { otorgado: true, via: "verbal_llamada" }, ...extra });
  const llave = (): string => randomUUID();
  const orden = async (id: string): Promise<Cuerpo> => (await admin.query("select * from restaurantes.orders where id = $1", [id])).rows[0] as Cuerpo;
  const avisos = async (id: string): Promise<string[]> => (await admin.query("select dedupe_key from restaurantes.messaging_outbox where dedupe_key like $1 and channel = 'whatsapp' order by dedupe_key", [`%${id}%`])).rows.map((r: { dedupe_key: string }) => r.dedupe_key.split(":")[2]!);
  async function crear(extra: Cuerpo = {}, quien = "cajero"): Promise<string> {
    const r = await pedir(quien, "POST", "admin/orders", completa(extra), llave());
    expect(r, JSON.stringify(r.body)).toMatchObject({ status: 201 });
    return r.body.pedido.id as string;
  }

  it("cotiza con el precio de la sucursal, el minimo, la cobertura y el alcohol; fuera de zona dice que sucursal si llega", async () => {
    const ok = await pedir("cajero", "POST", "admin/orders/cotizar", captura(), llave());
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    cumple(esquemaRespuestaCotizar, ok.body);
    expect(ok.body.cotizacion).toMatchObject({ subtotal: 200, envio: 0, total: 200 });

    expect(await pedir("cajero", "POST", "admin/orders/cotizar", captura({ items: [{ productId: REFRESCO, cantidad: 1 }] }), llave())).toMatchObject({ status: 400, body: { message: expect.stringContaining("mínimo") } });
    const lejos = await pedir("cajero", "POST", "admin/orders/cotizar", captura({ direccion: { texto: "Calle 5", colonia: "Itzimna" } }), llave());
    expect(lejos.body.cobertura).toEqual({ dentro: false, sucursalAlterna: { nombre: "Sur", telefono: "9995550002" } });
    expect(await pedir("cajero", "POST", "admin/orders/cotizar", captura({ canal: "recoger", direccion: null, items: [{ productId: CERVEZA, cantidad: 1 }] }), llave())).toMatchObject({ status: 422, body: { code: "requiere_mayor_de_edad" } });
    expect(await pedir("cajero", "POST", "admin/orders/cotizar", captura({ items: [{ productId: TACO, cantidad: 2 }] }), llave())).toMatchObject({ status: 400, body: { message: "Elige la tortilla de Tacos al pastor (orden de 3)." } });
  });

  it("sucursal cerrada: no cotiza ni captura", async () => {
    const dia = new Date().getUTCDay();
    await admin.query("insert into restaurantes.branch_policy (property_id, organization_id, horario) values ($1,$2,$3::jsonb)", [B, ORG, JSON.stringify([{ dias: [(dia + 3) % 7], abre: "12:00", cierra: "12:30" }])]);
    const r = await pedir("sur", "POST", "admin/orders/cotizar", captura({ propertyId: B, canal: "recoger", direccion: null }), llave(), B);
    expect(r).toMatchObject({ status: 422, body: { code: "sucursal_cerrada" } });
    await admin.query("delete from restaurantes.branch_policy where property_id = $1", [B]);
  });

  it("captura: el pedido queda con quien, como entro, cobro, indicaciones y permiso; se confirma y se avisa una vez", async () => {
    const cuerpo = completa({ totalEsperado: 200 });
    const k = llave();
    const r = await pedir("cajero", "POST", "admin/orders", cuerpo, k);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    cumple(esquemaRespuestaCrearPedido, r.body);
    expect(r.body).toMatchObject({ pedido: { estado: "preparando", total: 200, source: "admin", canalCaptura: "llamada", capturadoPor: gente.cajero!.id }, aviso: { estado: "encolado", plantilla: "pedido_confirmado" } });
    const id = r.body.pedido.id as string;
    const o = await orden(id);
    expect(o).toMatchObject({ source: "admin", canal_captura: "llamada", capturado_por: gente.cajero!.id, indicaciones_entrega: "Portón negro", aviso_whatsapp: true, customer_address: "Calle Ficticia 10, Centro", payment_method: "efectivo" });
    expect(Number(o.paga_con)).toBe(500);
    expect(o.notes).toContain("sin cebolla");
    expect(await avisos(id)).toEqual(["preparando"]);
    const eventos = (await admin.query("select to_status, actor from restaurantes.order_status_events where order_id = $1 order by at, to_status desc", [id])).rows;
    expect(eventos).toEqual([{ to_status: "pending", actor: "sistema" }, { to_status: "preparando", actor: `staff:${gente.cajero!.id}` }]);
    expect((await admin.query("select antes, despues from restaurantes.audit_log where entity_id = $1 and action = 'pedido.capturado'", [id])).rows).toEqual([{ antes: null, despues: "llamada" }]);

    // Reintento con la misma llave: el mismo pedido, sin duplicar nada. Con otro cuerpo: conflicto.
    const otraVez = await pedir("cajero", "POST", "admin/orders", cuerpo, k);
    expect(otraVez).toMatchObject({ status: 200, body: { yaAplicado: true, pedido: { id }, cotizacion: { subtotal: 200, total: 200 } } });
    cumple(esquemaRespuestaCrearPedido, otraVez.body);
    expect(await pedir("cajero", "POST", "admin/orders", { ...cuerpo, indicacionesEntrega: "otra cosa" }, k)).toMatchObject({ status: 409, body: { code: "idempotency_conflict" } });
    // Otra llave con los mismos productos y telefono: pregunta antes de duplicar; insistir si lo crea.
    expect(await pedir("cajero", "POST", "admin/orders", cuerpo, llave())).toMatchObject({ status: 409, body: { code: "pedido_duplicado_reciente" } });
    expect((await pedir("cajero", "POST", "admin/orders", { ...cuerpo, forzarDuplicado: true }, llave())).status).toBe(201);
    expect((await admin.query("select count(*)::int as n from restaurantes.orders where customer_phone = $1 and organization_id = $2", [cuerpo.cliente.telefono.slice(3), ORG])).rows[0].n).toBe(2);

    // Pantallas de siempre: aparece en Pedidos y dice quien lo metio.
    const lista = await pedir("encargado", "GET", "admin/orders?status=preparando");
    expect((lista.body.orders as Cuerpo[]).some((x) => x.id === id)).toBe(true);
    expect((await pedir("dueno", "GET", `admin/orders/${id}/origen`)).body.origen).toMatchObject({ quien: "staff", canalCaptura: "llamada", capturadoPorNombre: "cajero" });
  });

  it("dos toques simultaneos con la misma llave crean UN pedido", async () => {
    const cuerpo = completa();
    const k = llave();
    const r = await Promise.all([pedir("cajero", "POST", "admin/orders", cuerpo, k), pedir("cajero", "POST", "admin/orders", cuerpo, k)]);
    expect(r.every((x) => x.status === 200 || x.status === 201), JSON.stringify(r)).toBe(true);
    expect(r[0]!.body.pedido.id).toBe(r[1]!.body.pedido.id);
    expect(r.map((x) => x.status).sort()).toEqual([200, 201]);
    expect((await admin.query("select count(*)::int as n from restaurantes.audit_log where entity_id = $1 and action = 'pedido.capturado'", [r[0]!.body.pedido.id])).rows[0].n).toBe(1);
    expect((await admin.query("select count(*)::int as n from restaurantes.orders where customer_phone = $1 and organization_id = $2", [cuerpo.cliente.telefono.slice(3), ORG])).rows[0].n).toBe(1);
  });

  it("sin permiso del cliente NINGUN aviso sale, en ningun estado", async () => {
    const id = await crear({ canalCaptura: "mostrador", canal: "recoger", direccion: null, consentimientoWhatsapp: { otorgado: false, via: "mostrador" }, items: [{ productId: TACO, cantidad: 1, modificadores: ["tortilla_harina"] }] });
    expect((await pedir("cajero", "POST", `admin/orders/${id}/listo`, {})).body).toMatchObject({ yaAplicado: false, aviso: { estado: "omitido", motivo: "sin_consentimiento" } });
    expect((await pedir("encargado", "PATCH", `admin/orders/${id}/status`, { status: "entregado" })).status).toBe(200);
    expect(await avisos(id)).toEqual([]);
    const cola = await pedir("cajero", "GET", "admin/operacion/cola");
    cumple(esquemaColaSalida, cola.body);
  });

  it("total distinto al que vio la persona, billete que no alcanza, producto agotado: no se crea nada", async () => {
    const antes = (await admin.query("select count(*)::int as n from restaurantes.orders where organization_id = $1", [ORG])).rows[0].n;
    expect(await pedir("cajero", "POST", "admin/orders", completa({ totalEsperado: 180 }), llave())).toMatchObject({ status: 409, body: { code: "total_cambio", details: { total: "200" } } });
    expect(await pedir("cajero", "POST", "admin/orders", completa({ pago: { forma: "efectivo", pagaCon: 100 } }), llave())).toMatchObject({ status: 400 });
    await admin.query("update restaurantes.branch_products set is_available = false where property_id = $1 and product_id = $2", [A, REFRESCO]);
    expect(await pedir("cajero", "POST", "admin/orders", completa({ items: [{ productId: REFRESCO, cantidad: 9 }] }), llave())).toMatchObject({ status: 422, body: { code: "producto_no_disponible", details: { productId: REFRESCO } } });
    await admin.query("update restaurantes.branch_products set is_available = true where property_id = $1 and product_id = $2", [A, REFRESCO]);
    expect((await admin.query("select count(*)::int as n from restaurantes.orders where organization_id = $1", [ORG])).rows[0].n).toBe(antes);
  });

  it("permisos: el repartidor no captura, otra sucursal no entra, el cajero no despacha", async () => {
    expect((await pedir("luis", "POST", "admin/orders", completa(), llave())).status).toBe(403);
    expect((await pedir("sur", "POST", "admin/orders", completa(), llave())).status).toBe(403);
    expect((await pedir("sur", "POST", "admin/orders", completa(), llave(), B)).status).toBe(400); // el cuerpo dice la sucursal A
    const id = await crear();
    expect((await pedir("cajero", "POST", "admin/orders/dispatch", { pedidos: [id], repartidorId: gente.luis!.id, etaMin: 35 }, llave())).status).toBe(403);
    expect((await pedir("sur", "POST", `admin/orders/${id}/listo`, {}, undefined, B)).status).toBe(404);
    const tarjeta = (await pedir("cajero", "GET", "admin/operacion/cola")).body.pedidos.find((p: Cuerpo) => p.id === id) as Cuerpo;
    expect(tarjeta.accionesDisponibles).toEqual(["listo"]);
    expect(((await pedir("encargado", "GET", "admin/operacion/cola")).body.pedidos.find((p: Cuerpo) => p.id === id) as Cuerpo).accionesDisponibles).toEqual(["listo", "salio", "cancelar"]);
  });

  it("viaje completo: listo, salir en lote (todo o nada), entregar, deshacer, volver a entregar, problema; y el turno lo cuenta", async () => {
    const uno = await crear();
    const dos = await crear();
    const recoger = await crear({ canal: "recoger", direccion: null });
    expect((await pedir("cajero", "POST", `admin/orders/${uno}/listo`, {})).body).toMatchObject({ yaAplicado: false });
    expect((await pedir("cajero", "POST", `admin/orders/${uno}/listo`, {})).body).toMatchObject({ yaAplicado: true });

    // Un pedido para recoger en el lote: no sale ninguno.
    const mal = await pedir("encargado", "POST", "admin/orders/dispatch", { pedidos: [uno, recoger], repartidorId: gente.luis!.id, etaMin: 35 }, llave());
    expect(mal).toMatchObject({ status: 422, body: { code: "no_despachable", details: { pedidoId: recoger } } });
    expect((await orden(uno)).status).toBe("preparando");

    const viajes = await pedir("encargado", "GET", "admin/operacion/viajes");
    cumple(esquemaViajesSalida, viajes.body);
    expect(viajes.body.repartidores.map((r: Cuerpo) => r.nombre).sort()).toEqual(["luis", "pedro"]);
    await admin.query("insert into restaurantes.repartidor_perfil (organization_id, user_id, vehiculo_tipo, disponibilidad) values ($1,$2,'moto','fuera_de_turno')", [ORG, gente.pedro!.id]);
    expect(await pedir("encargado", "POST", "admin/orders/dispatch", { pedidos: [uno], repartidorId: gente.pedro!.id, etaMin: 35 }, llave())).toMatchObject({ status: 422, body: { code: "repartidor_no_disponible" } });

    const lote = { pedidos: [uno, dos], repartidorId: gente.luis!.id, etaMin: 35 };
    const sale = await pedir("encargado", "POST", "admin/orders/dispatch", lote, llave());
    expect(sale.status, JSON.stringify(sale.body)).toBe(200);
    cumple(esquemaDespachoSalida, sale.body);
    expect(sale.body.resultados.map((r: Cuerpo) => r.resultado)).toEqual(["despachado", "despachado"]);
    // Llamada sin ventana de 24 h y sin plantilla aprobada: el aviso se omite y lo dice.
    expect(sale.body.resultados[0].aviso).toBe("omitido:plantilla_no_aprobada");
    expect((await pedir("encargado", "POST", "admin/orders/dispatch", lote, llave())).body.resultados.map((r: Cuerpo) => r.resultado)).toEqual(["ya_aplicado", "ya_aplicado"]);

    const suyas = await pedir("luis", "GET", "repartidor/entregas");
    cumple(esquemaEntregasChoferSalida, suyas.body);
    expect(suyas.body.entregas).toHaveLength(2);
    expect(suyas.body.entregas[0]).toMatchObject({ estado: "en_camino", indicaciones: "Portón negro", pago: { forma: "efectivo", pagaCon: 500 }, totalPiezas: 2 });
    expect((await pedir("pedro", "GET", "repartidor/entregas")).body.entregas).toEqual([]);
    expect((await pedir("pedro", "POST", `repartidor/orders/${uno}/entregar`, {})).status).toBe(404);

    const e = await pedir("luis", "POST", `repartidor/orders/${uno}/entregar`, { cobradoMonto: 200 }, llave());
    expect(e, JSON.stringify(e.body)).toMatchObject({ status: 200, body: { resultado: "entregado" } });
    const espera = (await admin.query("select next_attempt_at > now() + interval '20 seconds' as espera from restaurantes.messaging_outbox where dedupe_key = $1", [`order-status:${uno}:entregado`])).rows;
    expect(espera).toEqual([{ espera: true }]);
    expect((await pedir("luis", "POST", `repartidor/orders/${uno}/deshacer-entrega`, {})).body).toEqual({ resultado: "deshecho", estado: "en_camino", avisoYaEnviado: false });
    expect(await avisos(uno)).toEqual(["preparando"]);
    // «No cobré» queda como 0, no como el total.
    expect((await pedir("luis", "POST", `repartidor/orders/${uno}/entregar`, { cobradoMonto: null }, llave())).body.resultado).toBe("entregado");
    expect(Number((await orden(uno)).cobrado_monto)).toBe(0);

    expect((await pedir("luis", "POST", `repartidor/orders/${dos}/problema`, { motivo: "otro" })).status).toBe(400);
    expect((await pedir("luis", "POST", `repartidor/orders/${dos}/problema`, { motivo: "no_contesto", nota: "toqué dos veces" })).body).toEqual({ resultado: "problema", estado: "problema" });
    expect((await orden(dos)).incident_note).toBe("El cliente no contestó: toqué dos veces");
    expect((await pedir("luis", "POST", `repartidor/orders/${dos}/problema`, { motivo: "no_contesto" })).body.resultado).toBe("ya_aplicado");

    expect((await pedir("luis", "GET", "repartidor/hoy")).body).toEqual({ entregasHoy: 1, enCamino: 0, efectivoPorEntregar: 0 });
    expect((await pedir("luis", "GET", "repartidor/historial-dia")).body.totales).toMatchObject({ pedidos: 1, efectivoCentavos: 0 });

    const hoy = await pedir("cajero", "GET", "admin/operacion/hoy?turno=dia");
    expect(hoy.status, JSON.stringify(hoy.body)).toBe(200);
    cumple(esquemaOperacionHoy, hoy.body);
    expect(hoy.body.porCanal).toMatchObject({ llamada: expect.any(Number), mostrador: 1 });
    expect(hoy.body.efectivoPorChofer.choferes).toEqual([{ repartidorId: gente.luis!.id, nombre: "luis", entregas: 1, efectivoPorEntregar: 0 }]);
    expect((await pedir("luis", "GET", "admin/operacion/hoy")).status).toBe(403);
  });

  it("cliente por telefono: al personal solo le llegan las colonias; el dueño ve todo; uno nuevo es 404", async () => {
    const cuerpo = completa();
    expect((await pedir("cajero", "POST", "admin/orders", cuerpo, llave())).status).toBe(201);
    const q = `admin/customers/por-telefono?telefono=${encodeURIComponent(cuerpo.cliente.telefono)}`;
    const staff = await pedir("cajero", "GET", q);
    expect(staff.status, JSON.stringify(staff.body)).toBe(200);
    expect(staff.body.cliente).toMatchObject({ nombre: "", domicilios: [{ texto: "", colonia: "Centro" }] });
    expect((await pedir("dueno", "GET", q)).body.cliente).toMatchObject({ nombre: "Cliente de prueba", domicilios: [{ texto: "Calle Ficticia 10, Centro" }], ultimoPedido: { total: 200 } });
    expect((await pedir("cajero", "GET", "admin/customers/por-telefono?telefono=%2B529990009999")).status).toBe(404);
  });
});
