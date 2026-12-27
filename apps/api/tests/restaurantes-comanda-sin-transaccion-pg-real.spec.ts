// La comanda al punto de venta contra Postgres REAL: el adaptador se llama con el pedido ya confirmado y sin ninguna conexion tomada; varios procesos no la duplican; y si uno muere
// a la mitad, la revisa una persona. Ruta de pedidos por voz, turno de WhatsApp, despachador, motor, SQL y RLS de produccion; solo el modelo y el punto de venta son simulados.
//
// Se omite sin `VERIFY_PGURL`. Lo corre `scripts/verify-restaurantes-comanda-sin-transaccion/run.sh`, una vez con la 218 y otra sin ella.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { conSesionPorTramos } from "@atiende/db";
import { PostgresRestaurantesRepository } from "@atiende/domain-restaurantes";
import {
  MapaProductoCodigo,
  PostgresComandaOutboxStore,
  crearResolverSucursalPos,
  drenarComandas,
  encolarComandaParaPedido,
  enviarComandaEncolada,
  type ComandaInput,
  type ComandaResultado,
  type FilaComandaOutbox,
  type SoftRestaurantPort,
} from "@atiende/domain-restaurantes/softrestaurant";
import { abrirBanco, dormir, gatewayDe, guionDePedido, medirRetencion, sembrarNegocio, type Banco, type Modelo, type Negocio } from "./support/whatsapp-pg-real.ts";
import { buildApp } from "../src/app.ts";
import type { AppDeps } from "../src/deps.ts";
import { buildRealRestaurantesTurnHandler } from "../src/production/deps.ts";
import { softRestaurantComandaDeps, unidadesDeComanda, unidadesDeLaSesion } from "../src/routes/verticals/restaurantes/softrestaurant-wiring.ts";
import { TEST_ENV, jsonRequestInit } from "./fixtures.ts";

const PGURL = process.env.VERIFY_PGURL;
const SIN_218 = process.env.VERIFY_SIN_218 === "1";

describe.skipIf(!PGURL)(`comanda al punto de venta sin transaccion, contra Postgres real${SIN_218 ? " (base sin la 218)" : ""}`, () => {
  let b: Banco;
  let modelo: Modelo;
  let n: Negocio;
  let slug: string;
  let deps: AppDeps;
  let app: ReturnType<typeof buildApp>;
  let crear: (input: ComandaInput) => Promise<ComandaResultado>;
  let llamadas: ComandaInput[];
  let serie = 0;

  const port = { nombre: "simulado", esReal: true, crearComanda: (i: ComandaInput) => (llamadas.push(i), crear(i)) } as unknown as SoftRestaurantPort;
  const creada = async (): Promise<ComandaResultado> => ({ status: "creada", folio: `T1-${llamadas.length}`, duplicada: false, impresaEnCocina: true });

  beforeAll(async () => {
    b = await abrirBanco(PGURL!, (p) => modelo(p));
  });
  afterAll(() => b.cerrar());
  beforeEach(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    serie += 1;
    // Lo que dejo otra prueba no es de esta: el despachador cubre a todas las organizaciones.
    await b.admin.query("update restaurantes.softrestaurant_config set modo = 'apagado'");
    await b.admin.query("update restaurantes.pos_comanda_outbox set estado = 'captura_manual', folio = null where estado in ('enviada', 'pendiente', 'fallida')");
    n = await sembrarNegocio(b.admin, `Comandas ${serie}`);
    slug = (await b.admin.query("select slug from core.organization where id = $1", [n.organizationId])).rows[0].slug;
    await b.admin.query("insert into restaurantes.softrestaurant_config (organization_id, modo) values ($1, 'activo')", [n.organizationId]);
    llamadas = [];
    crear = creada;
    const softRestaurant = { softRestaurantPort: port, softRestaurantMapeo: { resolverCodigos: new MapaProductoCodigo([{ productId: n.productoId, codigo: "H-1" }]), resolverSucursal: crearResolverSucursalPos({ [n.propertyId]: "T1" }) } };
    deps = { ...b.deps, ...softRestaurant, turnHandler: buildRealRestaurantesTurnHandler(b.engine, gatewayDe((p) => modelo(p)), undefined, softRestaurant) };
    app = buildApp(deps);
  });

  const comandas = async () => (await b.admin.query("select * from restaurantes.pos_comanda_outbox where organization_id = $1 order by creado_en", [n.organizationId])).rows;
  const avisos = async () => (await b.admin.query("select message from restaurantes.staff_order_notification where organization_id = $1", [n.organizationId])).rows.map((r) => String(r.message));
  const vencer = () => b.admin.query("update restaurantes.pos_comanda_outbox set reclamo_vence_en = now() - interval '1 second' where organization_id = $1 and estado = 'enviada'", [n.organizationId]);
  const despachar = async () => (await app.request("/internal/restaurantes/softrestaurant-dispatch", { method: "POST", headers: { "x-atiende-internal-secret": TEST_ENV.internalSecret } })).json() as Promise<{ resumen: Record<string, number> }>;
  const pedir = (telefono = "9991234567") =>
    app.request(
      `/v1/restaurantes/${slug}/orders`,
      jsonRequestInit({ branch_slug: n.slugSucursal, customer_name: "Ana", customer_phone: telefono, canal: "recoger", payment_method: "efectivo", items: [{ product_id: n.productoId, requested_quantity: 1 }] }, { "x-atiende-tool-secret": TEST_ENV.voiceToolSecret! }),
    );
  /** Lo que ve OTRA conexion en este instante: solo lo ya confirmado. */
  const visible = async (orderId: string) => Number((await b.admin.query("select count(*) from restaurantes.orders where id = $1", [orderId])).rows[0].count);
  const pedidoDe = (input: ComandaInput) => input.idempotencyKey.split(":")[2]!;
  /** Encola una comanda de un pedido real, sin mandarla. */
  const encolada = async (): Promise<FilaComandaOutbox> => {
    const orderId = randomUUID();
    await b.admin.query("insert into restaurantes.orders (id, organization_id, property_id, customer_name, customer_phone, total, status, items, source) values ($1,$2,$3,'Ana','9990000001',100,'pending','[]'::jsonb,'voice')", [orderId, n.organizationId, n.propertyId]);
    const r = await b.engine.withAppSession({ userId: null }, (db) =>
      encolarComandaParaPedido(softRestaurantComandaDeps(deps, db), {
        order: { id: orderId, organizationId: n.organizationId, propertyId: n.propertyId, customerName: "Ana", customerPhone: "9990000001", customerAddress: null, notes: null, paymentMethod: "efectivo", branch: null, items: [{ id: n.productoId, name: "Hamburguesa", quantity: 1, price: 100 }] as never },
        envioEnLinea: false,
      }),
    );
    return r.fila!;
  };
  const envio = () => ({ port, abrirUnidad: unidadesDeComanda(deps) });

  if (SIN_218) {
    it("el pedido entra, la comanda queda encolada y el punto de venta no recibe nada", async () => {
      const r = await pedir();
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({ comanda: { estado: "pendiente_de_confirmar", folio: null } });
      expect((await despachar()).resumen).toMatchObject({ reclamadas: 0, errores: 0 });
      expect(llamadas).toEqual([]);
      expect(await comandas()).toMatchObject([{ estado: "pendiente", intentos: 0 }]);
    });

    it("una comanda que dejo en vuelo el codigo anterior no se reenvia", async () => {
      const fila = await encolada();
      await b.admin.query("update restaurantes.pos_comanda_outbox set estado = 'enviada', intentos = 1, reclamada_en = now() - interval '1 hour' where id = $1", [fila.id]);
      await despachar();
      expect(llamadas).toEqual([]);
      expect(await comandas()).toMatchObject([{ estado: "enviada", intentos: 1 }]);
    });
    return;
  }

  it("pedidos por voz: 15 a la vez con 5 conexiones y un punto de venta de 1 s; ninguna conexion lo espera y cada pedido ya estaba confirmado", async () => {
    const confirmados: number[] = [];
    crear = async (i) => {
      confirmados.push(await visible(pedidoDe(i)));
      await dormir(1_000);
      return { status: "creada", folio: `F-${pedidoDe(i)}`, duplicada: false, impresaEnCocina: true };
    };
    const { resultado, retencion } = await medirRetencion(PGURL!, 500, () => Promise.all(Array.from({ length: 15 }, async (_, i) => pedir(`99910000${10 + i}`))));
    console.log("MEDICION", JSON.stringify({ respuestas200: resultado.filter((r) => r.status === 200).length, ...retencion }));
    expect(resultado.map((r) => r.status)).toEqual(Array(15).fill(200));
    for (const r of resultado) {
      const cuerpo = (await r.json()) as { order: { id: string }; comanda: { estado: string; folio: string } };
      expect(cuerpo.comanda).toMatchObject({ estado: "confirmada", folio: `F-${cuerpo.order.id}` });
    }
    expect(confirmados).toEqual(Array(15).fill(1));
    expect(retencion.peor).toBe(0);
    expect(await comandas()).toHaveLength(15);
  }, 60_000);

  it("turno de WhatsApp: al llamar al punto de venta el pedido ya es visible, no hay conexion tomada y el agente recibe el folio real", async () => {
    const guion = guionDePedido(n).modelo;
    let visto = "";
    modelo = async (p) => {
      visto += JSON.stringify(p.request.messages);
      return guion(p);
    };
    const confirmados: number[] = [];
    crear = async (i) => (confirmados.push(await visible(pedidoDe(i))), await dormir(1_000), creada());
    const mandar = (texto: string) => b.mandar(n, "5219997000001", texto, undefined, app);
    expect((await mandar("Quiero 2 hamburguesas para recoger")).status).toBe(200);
    const { retencion } = await medirRetencion(PGURL!, 500, () => mandar("Sí, confirmo"));
    expect(confirmados).toEqual([1]);
    expect(retencion.peor).toBe(0);
    expect(await comandas()).toMatchObject([{ estado: "confirmada", folio: "T1-1", intentos: 1, reclamo_token: null }]);
    expect(visto).toContain("T1-1");
  }, 30_000);

  it("NEGATIVO: con un savepoint a la mitad o una sesion que no se puede soltar, no se llama al punto de venta", async () => {
    const fila = await encolada();
    const intentar = (db: Parameters<typeof unidadesDeLaSesion>[1]) => enviarComandaEncolada({ port, abrirUnidad: unidadesDeLaSesion(deps, db, new PostgresRestaurantesRepository(db)) }, fila);
    await conSesionPorTramos(b.engine, { userId: null }, async ({ db }) => {
      await db.exec("savepoint a_la_mitad");
      expect((await intentar(db)).agente.folio).toBeNull();
      await db.exec("release savepoint a_la_mitad");
    });
    await b.engine.withAppSession({ userId: null }, intentar);
    expect(llamadas).toEqual([]);
    expect(await comandas()).toMatchObject([{ estado: "pendiente", intentos: 0 }]);
  });

  it("concurrencia: dos despachadores y dos envios en linea sobre 6 comandas; cada una llega UNA vez", async () => {
    const filas: FilaComandaOutbox[] = [];
    for (let i = 0; i < 6; i += 1) filas.push(await encolada());
    crear = async () => (await dormir(50), creada());
    await Promise.all([drenarComandas(envio(), 6), drenarComandas(envio(), 6), enviarComandaEncolada(envio(), filas[0]!), enviarComandaEncolada(envio(), filas[5]!)]);
    expect(llamadas.map((l) => l.idempotencyKey).sort()).toEqual([...new Set(llamadas.map((l) => l.idempotencyKey))].sort());
    expect(llamadas).toHaveLength(6);
    expect((await comandas()).map((c) => [c.estado, c.intentos])).toEqual(Array(6).fill(["confirmada", 1]));
  }, 30_000);

  it("muerte a la mitad: el punto de venta la creo y no se pudo guardar; pasa a revision con un aviso y no se manda otra vez", async () => {
    await b.admin.query("create or replace function public.falla_comanda() returns trigger language plpgsql as $f$ begin if new.estado = 'confirmada' then raise exception 'falla de prueba'; end if; return new; end $f$");
    await b.admin.query("create trigger falla_comanda before update on restaurantes.pos_comanda_outbox for each row execute function public.falla_comanda()");
    try {
      const r = await pedir();
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({ comanda: { estado: "pendiente_de_confirmar", folio: null } });
    } finally {
      await b.admin.query("drop trigger falla_comanda on restaurantes.pos_comanda_outbox");
    }
    expect(await comandas()).toMatchObject([{ estado: "enviada", intentos: 1 }]);
    // Mientras el reclamo sigue vigente nadie la toca.
    await despachar();
    expect(await comandas()).toMatchObject([{ estado: "enviada" }]);
    await vencer();
    await Promise.all([despachar(), despachar()]);
    await despachar();
    expect(llamadas).toHaveLength(1);
    expect(await comandas()).toMatchObject([{ estado: "captura_manual", ultimo_error: "por_confirmar:sin_respuesta", folio: null, reclamo_token: null }]);
    expect((await avisos()).filter((m) => m.includes("antes de capturarla"))).toHaveLength(1);
  });

  it("sin despachador agendado ni punto de venta real, el tick de cada 5 minutos tambien la pasa a revision", async () => {
    const fila = await encolada();
    await b.engine.withAppSession({ userId: null }, (db) => new PostgresComandaOutboxStore(db).reclamarPorId(fila.id, new Date(), 120_000));
    await vencer();
    const r = await buildApp({ ...deps, softRestaurantPort: undefined }).request("/internal/restaurantes/promover-programados", { method: "POST", headers: { "x-atiende-internal-secret": TEST_ENV.internalSecret } });
    expect(r.status).toBe(200);
    expect(await comandas()).toMatchObject([{ estado: "captura_manual", ultimo_error: "por_confirmar:sin_respuesta" }]);
    expect(llamadas).toEqual([]);
  });

  it("el dueno que contesta tarde no pisa lo que ya reviso una persona", async () => {
    const fila = await encolada();
    crear = async () => {
      await vencer();
      await b.engine.withAppSession({ userId: null }, (db) => new PostgresComandaOutboxStore(db).vencerEnvios(new Date()));
      await b.admin.query("update restaurantes.pos_comanda_outbox set estado = 'capturada_manual', nota_captura = 'folio 77' where id = $1", [fila.id]);
      return creada();
    };
    expect((await enviarComandaEncolada(envio(), fila)).agente.folio).toBeNull();
    expect(await comandas()).toMatchObject([{ estado: "capturada_manual", nota_captura: "folio 77", folio: null }]);
  });

  it("punto de venta colgado por voz: contesta a tiempo y queda por confirmar, sin reenvio", async () => {
    crear = () => new Promise(() => undefined);
    const inicio = Date.now();
    expect(await (await pedir()).json()).toMatchObject({ comanda: { estado: "pendiente_de_confirmar", folio: null } });
    expect(Date.now() - inicio).toBeLessThan(4_000);
    await despachar();
    expect(llamadas).toHaveLength(1);
    expect(await comandas()).toMatchObject([{ estado: "captura_manual", ultimo_error: "por_confirmar:tiempo_agotado" }]);
  });

  it("el adaptador contesta que no pudo: ese si se reintenta, con la misma llave", async () => {
    crear = async () => ({ status: "no_disponible", causa: "http_5xx" });
    const fila = await encolada();
    await enviarComandaEncolada(envio(), fila);
    expect(await comandas()).toMatchObject([{ estado: "fallida", intentos: 1 }]);
    await b.admin.query("update restaurantes.pos_comanda_outbox set proximo_intento_en = now() where id = $1", [fila.id]);
    crear = creada;
    expect((await despachar()).resumen).toMatchObject({ reclamadas: 1, confirmadas: 1 });
    expect(new Set(llamadas.map((l) => l.idempotencyKey)).size).toBe(1);
    expect(await comandas()).toMatchObject([{ estado: "confirmada", intentos: 2 }]);
  });
});
