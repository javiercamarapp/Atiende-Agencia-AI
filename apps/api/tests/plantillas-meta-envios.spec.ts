// Cada envio del codigo que declara una plantilla de Meta usa una del catalogo, con su idioma y el numero EXACTO de variables (Meta rechaza el mensaje con
// 132000 si no coinciden). Se ejercitan los productores reales con repositorios en memoria y se revisa lo que dejan en el outbox. El codigo de acceso se
// ejercita de punta a punta en auth-login-telefono.spec.ts; aqui se comprueba su declaracion.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PLANTILLAS_AGREGADO,
  PLANTILLAS_AUTOPILOTO,
  PLANTILLAS_ESTADO_PEDIDO,
  PLANTILLA_EN_CAMINO_SUGERIDA,
  confirmarPedidoRecibido,
  notifyCustomerOnOrderStatusChangeCore,
  parametrosPlantillaEnCamino,
  plantillaAgregado,
  resolverSolicitudAprobacion,
} from "@atiende/domain-restaurantes";
import type { AgregadoVista, AutopilotoServicioDeps, Order, OrderStatus, ResultadoResolver, SolicitudDecision, TipoAvisoAgregado } from "@atiende/domain-restaurantes";
import { createOrder } from "@atiende/domain-restaurantes";
import { buildRestaurantFixture } from "../../../packages/domain-restaurantes/tests/fixtures.ts";
import { PLANTILLAS_META } from "../src/mensajeria/plantillas-meta.ts";

const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));
interface Enviada {
  readonly name: string;
  readonly language: string;
  readonly params: readonly string[];
}
interface Payload {
  readonly body: string;
  readonly transaccional: boolean;
  readonly template?: Enviada;
}

/** La plantilla existe en el catalogo, con el idioma y el numero de variables que se van a mandar, y sin valores vacios ni con saltos de linea. */
function coincide(t: Enviada | undefined): string {
  if (!t) throw new Error("el envio no lleva plantilla");
  const p = PLANTILLAS_META.find((x) => x.nombre === t.name);
  expect(p, `la plantilla ${t.name} no esta en el catalogo`).toBeDefined();
  expect(t.language).toBe(p!.idioma);
  expect(t.params, `variables de ${t.name}`).toHaveLength(p!.variables.length);
  for (const v of t.params) expect(v).toMatch(/^\S[^\r\n\t]*$/);
  return t.name;
}

async function montar(consentimiento: "otorgado" | "revocado" | null = null) {
  const fx = buildRestaurantFixture();
  fx.repo.seedWhatsAppChannel(fx.organizationId, "PNID-1");
  const order = await createOrder(fx.repo, {
    organizationId: fx.organizationId,
    branchSlug: "fco-montejo",
    customerName: "Ana",
    customerPhone: "9990001111",
    customerAddress: "Calle 80 #30",
    items: [{ productId: fx.products.cocaCola, requestedQuantity: 1 }],
    source: "voice",
    paymentMethod: "efectivo",
  });
  const db = {
    query: async <T>(sql: string): Promise<{ rows: T[] }> => ({ rows: /marketing_consentimiento/.test(sql) && consentimiento ? [{ estado: consentimiento } as T] : [] }),
    exec: async (): Promise<void> => undefined,
  };
  const salida = (): Payload[] => fx.repo.getOutbox().filter((r) => r.channel === "whatsapp").map((r) => r.payload as Payload);
  return { fx, order, db, salida };
}

async function resolver(t: Awaited<ReturnType<typeof montar>>, decision: SolicitudDecision, resultado: Partial<ResultadoResolver>, valor?: number): Promise<Payload> {
  const completo: ResultadoResolver = {
    aplicado: true, tipo: "pedido_grande", decision, orderId: t.order.id, propertyId: t.order.propertyId, estadoPedido: null, codigoDescuento: null, reposicionOrderId: null, ...resultado,
  };
  const deps = { auto: { resolverSolicitud: async () => completo }, repo: t.fx.repo, db: t.db } as unknown as AutopilotoServicioDeps;
  await resolverSolicitudAprobacion(deps, { organizationId: t.order.organizationId, solicitudId: "sol-1", decision, ...(valor === undefined ? {} : { valor }) });
  expect(t.salida()).toHaveLength(1);
  return t.salida()[0]!;
}

describe("aviso de estado del pedido", () => {
  it.each(Object.keys(PLANTILLAS_ESTADO_PEDIDO) as OrderStatus[])("%s", async (status) => {
    const t = await montar();
    await notifyCustomerOnOrderStatusChangeCore(t.fx.repo, { ...t.order, status });
    expect(coincide(t.salida()[0]?.template)).toBe(PLANTILLAS_ESTADO_PEDIDO[status]!.name);
  });

  it("«en camino» con el catalogo de la organizacion: mismas variables y mismo orden que la plantilla redactada", async () => {
    const { order } = await montar();
    const p = PLANTILLAS_META.find((x) => x.nombre === PLANTILLA_EN_CAMINO_SUGERIDA.nombre)!;
    expect(p.variables.map((v) => v.nombre)).toEqual([...PLANTILLA_EN_CAMINO_SUGERIDA.variables]);
    expect(p.evento).toBe("order.en_camino");
    expect(parametrosPlantillaEnCamino(PLANTILLA_EN_CAMINO_SUGERIDA, order as Order, null)).toHaveLength(p.variables.length);
  });
});

describe("autopiloto", () => {
  it("pedido recibido: sucursal, folio y tiempo por separado, tambien sin folio", async () => {
    for (const folio of [55, null]) {
      const t = await montar();
      await confirmarPedidoRecibido(t.fx.repo, t.order, "de 30 a 40 minutos", folio);
      const plantilla = t.salida()[0]?.template;
      expect(coincide(plantilla)).toBe("pedido_recibido");
      expect(plantilla!.params[2]).toBe("de 30 a 40 minutos");
      if (folio !== null) expect(plantilla!.params[1]).toBe("55");
    }
  });

  it.each<[string, SolicitudDecision, Partial<ResultadoResolver>]>([
    [PLANTILLAS_AUTOPILOTO.aprobado.name, "aprobar", { estadoPedido: "pending" }],
    [PLANTILLAS_AUTOPILOTO.rechazado.name, "rechazar", { estadoPedido: "cancelado" }],
    [PLANTILLAS_AUTOPILOTO.cancelacionMantenida.name, "mantener", { tipo: "cancelacion", estadoPedido: "preparando" }],
    ["pedido_cancelado", "cancelar", { tipo: "cancelacion", estadoPedido: "cancelado" }],
    [PLANTILLAS_AUTOPILOTO.compensacionSin.name, "sin_compensacion", { tipo: "compensacion" }],
    [PLANTILLAS_AUTOPILOTO.compensacionReposicion.name, "reponer_producto", { tipo: "compensacion", reposicionOrderId: "00000000-0000-4000-8000-00000000f001" }],
  ])("%s", async (nombre, decision, resultado) => {
    const p = await resolver(await montar(), decision, resultado);
    expect(coincide(p.template)).toBe(nombre);
    expect(p.transaccional).toBe(true);
  });

  it("descuento por queja: es marketing, solo lleva plantilla con consentimiento vigente y entonces respeta la lista de bajas", async () => {
    const caso = { tipo: "compensacion", codigoDescuento: "GRACIAS-DEMO1" } as const;
    const con = await resolver(await montar("otorgado"), "descuento_proximo", caso, 15);
    expect(coincide(con.template)).toBe("compensacion_descuento");
    expect(con.template!.params.slice(2)).toEqual(["GRACIAS-DEMO1", "15"]);
    expect(con.transaccional).toBe(false);
    for (const estado of ["revocado", null] as const) {
      const sin = await resolver(await montar(estado), "descuento_proximo", caso, 15);
      expect(sin.template).toBeUndefined();
      expect(sin.body).toContain("GRACIAS-DEMO1");
      expect(sin.transaccional).toBe(true);
    }
  });
});

describe("agregados a un pedido", () => {
  const vista = {
    orderId: "0f0f0f0f-0000-4000-8000-000000000001", orderNumber: null, orderStatus: "en_camino", customerName: "", itemsAdded: [{ id: "p1", name: "Agua\n de jamaica", price: 30, quantity: 2 }], totalAfter: 130,
  } as unknown as AgregadoVista;

  it.each(Object.keys(PLANTILLAS_AGREGADO) as TipoAvisoAgregado[])("%s, aun sin nombre ni folio", (tipo) => {
    expect(coincide(plantillaAgregado(tipo, vista))).toBe(PLANTILLAS_AGREGADO[tipo].name);
  });

  it("una lista larga de productos se recorta para no pasar del limite del mensaje", () => {
    const larga = { ...vista, itemsAdded: Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, name: "Producto con nombre largo", price: 1, quantity: 1 })) } as unknown as AgregadoVista;
    expect(plantillaAgregado("aceptado", larga).params[1]!.length).toBeLessThanOrEqual(400);
  });
});

describe("envios declarados fuera del dominio", () => {
  const leer = (ruta: string): string => readFileSync(join(RAIZ, ruta), "utf8");
  const plantilla = (nombre: string) => PLANTILLAS_META.find((p) => p.nombre === nombre)!;

  it("codigo de acceso: un parametro de cuerpo mas el boton de copiar, y el evento que busca la base", () => {
    expect(leer("apps/api/src/routes/auth-login-telefono.ts")).toContain("params: [codigo], codigoBoton: codigo");
    expect(plantilla("codigo_acceso").variables).toHaveLength(1);
    expect(leer("packages/db/migrations/0059_login_chofer_whatsapp.sql")).toContain(`p.evento = '${plantilla("codigo_acceso").evento}'`);
  });

  it("campana de reactivacion: la base manda nombre y codigo de la promocion, en ese orden", () => {
    expect(leer("packages/domain-restaurantes/migrations/052_marketing_consentimiento_y_campanas.sql")).toContain("v_params := jsonb_build_array(v_k.promo_nombre, v_k.promo_codigo);");
    expect(plantilla("reactivacion_promo").variables.map((v) => v.nombre)).toEqual(["promocion", "codigo"]);
  });

  it("el productor de cada plantilla existe, y ninguna del codigo falta en el catalogo", () => {
    for (const p of PLANTILLAS_META) expect(leer(p.productor).length, p.productor).toBeGreaterThan(0);
    const catalogo = new Set(PLANTILLAS_META.map((p) => p.nombre));
    const recorrer = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? recorrer(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
    const declaradas = new Set<string>();
    for (const dir of ["packages/domain-restaurantes/src", "apps/api/src"]) {
      for (const archivo of recorrer(join(RAIZ, dir))) {
        for (const m of readFileSync(archivo, "utf8").matchAll(/\{\s*(?:name|nombre): "([a-z0-9_]+)",\s*(?:language|idioma): "es_MX"/g)) if (!archivo.endsWith("mensajeria/plantillas-meta.ts")) declaradas.add(m[1]!);
      }
    }
    // Si alguien declara una plantilla nueva sin redactarla, esta lista lo delata.
    expect([...declaradas].filter((n) => !catalogo.has(n))).toEqual([]);
    const producidas = PLANTILLAS_META.filter((p) => !["codigo_acceso", "reactivacion_promo"].includes(p.nombre)).map((p) => p.nombre);
    expect([...declaradas].sort()).toEqual(producidas.sort());
  });
});
