// Costo de envio por distancia (migracion 115) en la cotizacion y el pedido, con el repositorio en memoria. Contrato:
//   * sucursal CON tarifa, a domicilio: la cotizacion trae el envio (renglon «Envío») y el total lo incluye; el pedido guarda cargo, distancia y
//     lluvia; la comanda (notas) y el aviso al repartidor lo desglosan;
//   * para recoger, sucursal SIN tarifa (Los Taquitos de PM) o base sin la 115: todo igual que siempre (sin envio, mismos totales y notas);
//   * sin distancia confiable el envio queda «por confirmar» (no se cobra); mas alla del km maximo no hay cobertura (no se inventa un precio).
import { describe, expect, it } from "vitest";
import { createOrder, prepareCreateOrder, quoteOrder } from "../src/orders.ts";
import { OrderValidationError } from "../src/errors.ts";
import { ENVIO_POR_CONFIRMAR_MENSAJE, FACTOR_CALLES, resolverDistanciaEnvio, ubicacionConcuerda } from "../src/envio-pedido.ts";
import { quoteToWire } from "../src/agent-tools/registry.ts";
import { resumenCanonico } from "../src/agent-tools/cierre-maquina.ts";
import { knownAmountsOfQuote } from "../src/whatsapp/guards.ts";
import { mensajeSolicitudReparto } from "../src/reparto/mensajes.ts";
import { calcularCargoEnvio, type TarifaEnvio } from "../src/tarifa-envio.ts";
import type { ColoniaReferencia } from "../src/types.ts";
import { buildRestaurantFixture } from "./fixtures.ts";

const TARIFA_GRUPO: TarifaEnvio = { base: 40, kmIncluidos: 4, precioKmAdicional: 7, recargoLluvia: 10, kmMaximo: 10 };
const SUCURSAL = { lat: 21.0186, lng: -89.6708 };
/** Punto al norte de la sucursal que se cobra como `km` kilometros por calles. */
const alNorte = (km: number) => ({ lat: SUCURSAL.lat + km / FACTOR_CALLES / 111.195, lng: SUCURSAL.lng });

async function conTarifa(tarifa: TarifaEnvio = TARIFA_GRUPO) {
  const fx = buildRestaurantFixture();
  expect(await fx.repo.guardarTarifaEnvio(fx.organizationId, fx.propertyId, tarifa)).toBe(true);
  return fx;
}

const cocas = (fx: ReturnType<typeof buildRestaurantFixture>) => [{ productId: fx.products.cocaCola, requestedQuantity: 2 }];

describe("distancia del envio: pin, coordenadas de la colonia o km de referencia", () => {
  const branch = { slug: "fco-montejo", organizationId: "org", ...SUCURSAL };
  const zona = (z: Partial<ColoniaReferencia> & Pick<ColoniaReferencia, "name">): ColoniaReferencia => ({
    zoneId: z.name,
    lat: null,
    lng: null,
    fuente: null,
    asignacionFuente: null,
    refSucursalSlug: null,
    refKm: null,
    ref2SucursalSlug: null,
    ref2Km: null,
    ...z,
  });

  it("el pin del cliente manda sobre la colonia", () => {
    const d = resolverDistanciaEnvio({ branch, ubicacion: alNorte(4.6), colonia: "Centro", zonas: [zona({ name: "Centro", refSucursalSlug: "fco-montejo", refKm: 9 })] });
    expect(d?.fuente).toBe("pin_cliente");
    expect(d?.km).toBeCloseTo(4.6, 1);
  });

  it("sin pin, las coordenadas de la colonia conocida", () => {
    const d = resolverDistanciaEnvio({ branch, colonia: "Col. Altabrisa", zonas: [zona({ name: "Altabrisa", ...alNorte(7.3) })] });
    expect(d?.fuente).toBe("colonia_coordenadas");
    expect(d?.km).toBeCloseTo(7.3, 1);
  });

  it("sin coordenadas, los km de referencia del piloto para ESTA sucursal (primera o segunda referencia)", () => {
    expect(resolverDistanciaEnvio({ branch, colonia: "Pensiones", zonas: [zona({ name: "Pensiones", refSucursalSlug: "fco-montejo", refKm: 3.2 })] })).toEqual({ km: 3.2, fuente: "colonia_km_referencia" });
    expect(resolverDistanciaEnvio({ branch, colonia: "Pensiones", zonas: [zona({ name: "Pensiones", refSucursalSlug: "otra", refKm: 1, ref2SucursalSlug: "fco-montejo", ref2Km: 6.5 })] })).toEqual({
      km: 6.5,
      fuente: "colonia_km_referencia",
    });
  });

  it("cobra lo que cobraba el equipo: colonias reales desde Plaza Paraiso", () => {
    const cocina = { slug: "sandritos", organizationId: "org", lat: 21.04831, lng: -89.63939 };
    const cobro = (lat: number, lng: number) => {
      const d = resolverDistanciaEnvio({ branch: cocina, colonia: "Colonia", zonas: [zona({ name: "Colonia", lat, lng })] });
      return calcularCargoEnvio(TARIFA_GRUPO, d!.km, false);
    };
    expect(cobro(21.00818, -89.62672)).toMatchObject({ monto: 61, kmCobrados: 7 }); // Chuburna de Hidalgo
    expect(cobro(21.03258, -89.59045)).toMatchObject({ monto: 61, kmCobrados: 7 }); // Montebello
    expect(cobro(21.09366, -89.61763)).toMatchObject({ monto: 68, kmCobrados: 8 }); // Club de Golf La Ceiba
    expect(cobro(21.05805, -89.65329)).toMatchObject({ monto: 40 }); // Dzitya: sigue dentro de los km incluidos
  });

  it("sin dato confiable no hay distancia: colonia desconocida, referencia de otra sucursal o sin colonia", () => {
    expect(resolverDistanciaEnvio({ branch, colonia: "Inventada", zonas: [zona({ name: "Centro", refSucursalSlug: "fco-montejo", refKm: 2 })] })).toBeNull();
    expect(resolverDistanciaEnvio({ branch, colonia: "Centro", zonas: [zona({ name: "Centro", refSucursalSlug: "otra", refKm: 2 })] })).toBeNull();
    expect(resolverDistanciaEnvio({ branch, zonas: [] })).toBeNull();
  });

  it("una sucursal sin coordenadas no mide desde el pin: cae a los km de referencia", () => {
    const sinCoordenadas = { ...branch, lat: null, lng: null };
    expect(resolverDistanciaEnvio({ branch: sinCoordenadas, ubicacion: alNorte(2), colonia: "Centro", zonas: [zona({ name: "Centro", refSucursalSlug: "fco-montejo", refKm: 5 })] })).toEqual({
      km: 5,
      fuente: "colonia_km_referencia",
    });
  });
});

describe("cotizacion de una sucursal CON tarifa", () => {
  it("a domicilio con pin a 4.6 km: renglon Envío de $47 (5 km) y el total lo incluye", async () => {
    const fx = await conTarifa();
    const quote = await quoteOrder(fx.repo, { organizationId: fx.organizationId, branchSlug: "fco-montejo", items: cocas(fx), canal: "domicilio", ubicacion: alNorte(4.6) });
    expect(quote.subtotal).toBe(90);
    expect(quote.envio).toMatchObject({ estado: "cobrado", concepto: "Envío", monto: 47, kmCobrados: 5, conLluvia: false, fuenteDistancia: "pin_cliente" });
    expect(quote.total).toBe(137);
  });

  it("con la lluvia encendida suma el recargo ($57)", async () => {
    const fx = await conTarifa();
    await fx.repo.cambiarLluvia(fx.organizationId, fx.propertyId, true);
    const quote = await quoteOrder(fx.repo, { organizationId: fx.organizationId, branchSlug: "fco-montejo", items: cocas(fx), canal: "domicilio", ubicacion: alNorte(4.6) });
    expect(quote.envio).toMatchObject({ estado: "cobrado", monto: 57, conLluvia: true });
    expect(quote.total).toBe(147);
  });

  it("si la ubicacion compartida no concuerda con la colonia o la direccion escrita, el envio queda por confirmar y no se cobra", async () => {
    const fx = await conTarifa();
    fx.repo.seedKnownZone({ organizationId: fx.organizationId, name: "Altabrisa", ...alNorte(9) });
    fx.repo.seedKnownZone({ organizationId: fx.organizationId, name: "Montebello", ...alNorte(1) });
    const base = { organizationId: fx.organizationId, branchSlug: "fco-montejo", items: cocas(fx), canal: "domicilio" as const };
    const junto = alNorte(1);
    expect((await quoteOrder(fx.repo, { ...base, ubicacion: junto, colonia: "Altabrisa" })).envio).toEqual({ estado: "por_confirmar", concepto: "Envío" });
    expect((await quoteOrder(fx.repo, { ...base, ubicacion: junto, colonia: "Montebello" })).envio).toMatchObject({ estado: "cobrado", monto: 40 });
    // Una colonia que no esta en el catalogo no contradice a la ubicacion.
    expect((await quoteOrder(fx.repo, { ...base, ubicacion: junto, colonia: "Colonia sin registrar" })).envio).toMatchObject({ estado: "cobrado", monto: 40 });
    // La captura del equipo no se contrasta: el punto lo puso una persona.
    expect((await quoteOrder(fx.repo, { ...base, source: "admin", ubicacion: junto, colonia: "Altabrisa" })).envio).toMatchObject({ estado: "cobrado", monto: 40 });
    // Al registrar tambien cuenta la direccion escrita, aunque la colonia diga otra cosa.
    const pedido = await prepareCreateOrder(fx.repo, { ...base, customerName: "Ana", customerPhone: "9990000001", customerAddress: "Calle 7 #210, Altabrisa", colonia: "Montebello", ubicacion: junto, source: "whatsapp", paymentMethod: "efectivo" });
    expect(pedido.envio).toEqual({ estado: "por_confirmar", concepto: "Envío" });
    const zonas = (await fx.repo.listColoniasReferencia(fx.organizationId)).zonas;
    expect(ubicacionConcuerda({ ubicacion: junto, direccion: "Calle 7 #210, Montebello, frente a Plaza Altabrisa", zonas })).toBe("si");
    expect(ubicacionConcuerda({ ubicacion: junto, colonia: "Montebello", direccion: "Calle 7 #210, cerca de Altabrisa", zonas })).toBe("si");
  });

  it("«Mérida, Yucatán, México» al final de la direccion es el pais, no la colonia México", async () => {
    const fx = await conTarifa();
    fx.repo.seedKnownZone({ organizationId: fx.organizationId, name: "México", ...alNorte(1) });
    fx.repo.seedKnownZone({ organizationId: fx.organizationId, name: "Altabrisa", ...alNorte(9) });
    const zonas = (await fx.repo.listColoniasReferencia(fx.organizationId)).zonas;
    const con = (ubicacion: { lat: number; lng: number }, direccion: string) => ubicacionConcuerda({ ubicacion, direccion, zonas });
    // No contradice a un pin lejano en una colonia sin registrar, ni respalda uno que no concuerda con la colonia escrita.
    expect(con(alNorte(9), "Calle 10 #5, Residencial sin registrar, 97000 Mérida, Yuc., México")).toBe("sin_dato");
    expect(con(alNorte(1), "Calle 10 #5, Altabrisa, Mérida, Yucatán, México")).toBe("no");
    // La colonia México sigue contando.
    expect(con(alNorte(1), "Calle 10 #5, Col. México, Mérida, Yucatán, México")).toBe("si");
    expect(con(alNorte(9), "Calle 10 #5, Colonia México")).toBe("no");
  });

  it("la ubicacion de un pedido anterior solo mide si concuerda; si no, manda la colonia", async () => {
    const fx = await conTarifa();
    fx.repo.seedKnownZone({ organizationId: fx.organizationId, name: "Altabrisa", ...alNorte(7.3) });
    const vieja = { ...alNorte(1), dePedidoAnterior: true };
    const cotizar = async (extra: object) => (await quoteOrder(fx.repo, { organizationId: fx.organizationId, branchSlug: "fco-montejo", items: cocas(fx), canal: "domicilio", ...extra })).envio;
    expect(await cotizar({ ubicacion: vieja, colonia: "Altabrisa" })).toMatchObject({ estado: "cobrado", monto: 68, fuenteDistancia: "colonia_coordenadas" });
    expect(await cotizar({ ubicacion: vieja, colonia: "Colonia sin registrar" })).toEqual({ estado: "por_confirmar", concepto: "Envío" });
    expect(await cotizar({ ubicacion: { ...alNorte(7), dePedidoAnterior: true }, colonia: "Altabrisa" })).toMatchObject({ estado: "cobrado", fuenteDistancia: "pin_cliente" });
  });

  it("para recoger no hay envio", async () => {
    const fx = await conTarifa();
    const quote = await quoteOrder(fx.repo, { organizationId: fx.organizationId, branchSlug: "fco-montejo", items: cocas(fx), canal: "recoger", ubicacion: alNorte(4.6) });
    expect(quote.envio).toBeUndefined();
    expect(quote.total).toBe(90);
  });

  it("sin distancia confiable: envio por confirmar, no se cobra y el agente recibe la frase del servidor", async () => {
    const fx = await conTarifa();
    const quote = await quoteOrder(fx.repo, { organizationId: fx.organizationId, branchSlug: "fco-montejo", items: cocas(fx), canal: "domicilio", colonia: "Colonia sin registrar" });
    expect(quote.envio).toEqual({ estado: "por_confirmar", concepto: "Envío" });
    expect(quote.total).toBe(90);
    expect(quoteToWire(quote).envio).toEqual({ concepto: "Envío", estado: "por_confirmar", incluido_en_total: false, aviso: ENVIO_POR_CONFIRMAR_MENSAJE });
  });

  it("con la colonia conocida (sus coordenadas) cobra por la distancia de la colonia", async () => {
    const fx = await conTarifa();
    fx.repo.seedKnownZone({ organizationId: fx.organizationId, name: "Altabrisa", ...alNorte(7.3) });
    const quote = await quoteOrder(fx.repo, { organizationId: fx.organizationId, branchSlug: "fco-montejo", items: cocas(fx), canal: "domicilio", colonia: "Altabrisa" });
    expect(quote.envio).toMatchObject({ estado: "cobrado", monto: 68, kmCobrados: 8, fuenteDistancia: "colonia_coordenadas" });
    expect(quote.total).toBe(158);
  });

  it("mas alla del km maximo no hay cobertura: se rechaza sin inventar un precio", async () => {
    const fx = await conTarifa();
    await expect(quoteOrder(fx.repo, { organizationId: fx.organizationId, branchSlug: "fco-montejo", items: cocas(fx), canal: "domicilio", ubicacion: alNorte(12) })).rejects.toThrow(OrderValidationError);
    await expect(quoteOrder(fx.repo, { organizationId: fx.organizationId, branchSlug: "fco-montejo", items: cocas(fx), canal: "domicilio", ubicacion: alNorte(12) })).rejects.toThrow(/hasta 10 km/);
  });

  it("el agente recibe el envio ya calculado (monto, km, lluvia) y el aviso de no recalcularlo", async () => {
    const fx = await conTarifa();
    const wire = quoteToWire(await quoteOrder(fx.repo, { organizationId: fx.organizationId, branchSlug: "fco-montejo", items: cocas(fx), canal: "domicilio", ubicacion: alNorte(4.6) }));
    expect(wire.total).toBe(137);
    expect(wire.envio).toMatchObject({ concepto: "Envío", estado: "cobrado", monto: 47, km: 5, con_lluvia: false, incluido_en_total: true });
    expect(wire.envio?.aviso).toMatch(/no recalcule el envío/);
    // La guardia de cifras acepta el monto del envio (no es un numero inventado por el modelo).
    expect(knownAmountsOfQuote(wire)).toEqual(expect.arrayContaining([137, 47]));
  });
});

describe("pedido de una sucursal CON tarifa", () => {
  it("el total incluye el envio, la comanda lo desglosa y el pedido guarda cargo, distancia y lluvia", async () => {
    const fx = await conTarifa();
    await fx.repo.cambiarLluvia(fx.organizationId, fx.propertyId, true);
    const order = await createOrder(fx.repo, {
      organizationId: fx.organizationId,
      branchSlug: "fco-montejo",
      customerName: "Ana López", paymentMethod: "tarjeta",
      customerPhone: "9991234567",
      customerAddress: "Calle 50 #200",
      items: cocas(fx),
      source: "whatsapp",
      canal: "domicilio",
      ubicacion: alNorte(4.6),
    });
    expect(order.total).toBe(147);
    expect(order.notes).toContain("Envío a domicilio: $57.00 (5 km, con lluvia). Total con envío: $147.00.");
    const [envio] = await fx.repo.listOrderEnvioInfo(fx.organizationId, [order.id]);
    expect(envio).toMatchObject({ orderId: order.id, monto: 57, conLluvia: true });
    expect(envio!.distanciaKm).toBeCloseTo(4.6, 1);
  });

  it("el efectivo con el que paga se valida contra el total CON envio", async () => {
    const fx = await conTarifa();
    await expect(
      createOrder(fx.repo, {
        organizationId: fx.organizationId,
        branchSlug: "fco-montejo",
        customerName: "Ana López",
        customerPhone: "9991234567",
        customerAddress: "Calle 50 #200",
        items: cocas(fx),
        source: "whatsapp",
        canal: "domicilio",
        ubicacion: alNorte(4.6),
        paymentMethod: "efectivo",
        efectivoCon: 100,
      }),
    ).rejects.toThrow(/menor al total del pedido \(\$137\.00\)/);
  });

  it("el pedido minimo sigue sobre la comida, no sobre el envio", async () => {
    const fx = await conTarifa();
    fx.repo.seedBranchPolicy(fx.propertyId, { pedidoMinimoDomicilio: 100 });
    // $90 de comida + $47 de envio = $137, pero la comida no llega al minimo de $100.
    await expect(prepareCreateOrder(fx.repo, { organizationId: fx.organizationId, branchSlug: "fco-montejo", customerName: "Ana López", paymentMethod: "tarjeta", customerPhone: "9991234567", customerAddress: "Calle 1", items: cocas(fx), source: "whatsapp", canal: "domicilio", ubicacion: alNorte(4.6) })).rejects.toThrow(OrderValidationError);
  });

  it("el aviso al repartidor desglosa el envio ya incluido en el cobro", () => {
    expect(mensajeSolicitudReparto({ colonia: "Centro", folio: 12, horaListo: null, formaPago: "efectivo", total: 137, efectivoCon: 200, envio: 47 })).toBe(
      ["Pedido a domicilio para Centro", "Folio 12 · listo por confirmar", "Cobro: efectivo $137 · llevar cambio de $63", "Envío: $47 (incluido en el cobro)", "Para tomarlo, responda con el folio 12"].join("\n"),
    );
  });

  it("el resumen canonico muestra el envio antes del total que lo incluye", () => {
    const texto = resumenCanonico({ lineas: [{ name: "Coca-Cola", quantity: 2, lineTotal: 90 }], total: 137, canal: "domicilio", datos: {}, envio: { monto: 47, kmCobrados: 5, conLluvia: false } });
    expect(texto).toContain("Envío (5 km): $47\nTotal a pagar: $137");
    expect(resumenCanonico({ lineas: [{ name: "Coca-Cola", quantity: 2, lineTotal: 90 }], total: 90, canal: "domicilio", datos: {}, envio: "por_confirmar" })).toContain("Envío: la sucursal le confirma el costo (no incluido en el total)");
  });
});

describe("sin tarifa, para recoger o base sin la 115: exactamente como hoy", () => {
  it("sucursal sin tarifa (PM): la cotizacion no trae envio y el wire no cambia de forma", async () => {
    const fx = buildRestaurantFixture();
    const quote = await quoteOrder(fx.repo, { organizationId: fx.organizationId, branchSlug: "fco-montejo", items: cocas(fx), canal: "domicilio", ubicacion: alNorte(4.6) });
    expect(quote.envio).toBeUndefined();
    expect(quote.total).toBe(90);
    expect("envio" in quoteToWire(quote)).toBe(false);
  });

  it("sucursal sin tarifa: el pedido no lleva nota ni desglose de envio", async () => {
    const fx = buildRestaurantFixture();
    const order = await createOrder(fx.repo, { organizationId: fx.organizationId, branchSlug: "fco-montejo", customerName: "Ana López", paymentMethod: "tarjeta", customerPhone: "9991234567", customerAddress: "Calle 1", items: cocas(fx), source: "whatsapp", canal: "domicilio", ubicacion: alNorte(4.6) });
    expect(order.total).toBe(90);
    expect(order.notes ?? "").not.toContain("Envío");
    expect(await fx.repo.listOrderEnvioInfo(fx.organizationId, [order.id])).toEqual([]);
  });

  it("base sin la 115: aunque la sucursal tuviera tarifa, la cotizacion y el pedido son los de siempre", async () => {
    const fx = await conTarifa();
    fx.repo.setEnvioDisponible(false);
    const quote = await quoteOrder(fx.repo, { organizationId: fx.organizationId, branchSlug: "fco-montejo", items: cocas(fx), canal: "domicilio", ubicacion: alNorte(4.6) });
    expect(quote.envio).toBeUndefined();
    expect(quote.total).toBe(90);
    const order = await createOrder(fx.repo, { organizationId: fx.organizationId, branchSlug: "fco-montejo", customerName: "Ana López", paymentMethod: "tarjeta", customerPhone: "9991234567", customerAddress: "Calle 1", items: cocas(fx), source: "whatsapp", canal: "domicilio", ubicacion: alNorte(4.6) });
    expect(order.total).toBe(90);
    expect(order.notes ?? "").not.toContain("Envío");
  });

  it("el resumen canonico y el aviso al repartidor sin envio no cambian", () => {
    expect(resumenCanonico({ lineas: [{ name: "Coca-Cola", quantity: 2, lineTotal: 90 }], total: 90, canal: "domicilio", datos: {} })).not.toContain("Envío");
    expect(mensajeSolicitudReparto({ colonia: "Centro", folio: 12, horaListo: null, formaPago: "tarjeta", total: 90 })).not.toContain("Envío");
  });
});
