import { afterEach, describe, expect, it, vi } from "vitest";
import { createOrder, prepareCreateOrder } from "../src/orders.ts";
import { OrderConflictError, OrderValidationError, PromotionError } from "../src/errors.ts";
import { buildRestaurantFixture } from "./fixtures.ts";
import type { CreateOrderInput } from "../src/types.ts";

function baseInput(fixture: ReturnType<typeof buildRestaurantFixture>, overrides: Partial<CreateOrderInput> = {}): CreateOrderInput {
  return {
    organizationId: fixture.organizationId,
    branchSlug: "fco-montejo",
    customerName: "Cliente de Prueba",
    customerPhone: "9991234567",
    customerAddress: "Calle 50 #200",
    items: [{ productId: fixture.products.cocaCola, requestedQuantity: 2 }],
    source: "web",
    ...overrides,
  };
}

describe("prepareCreateOrder — re-cotización server-side, nunca confía en el cliente", () => {
  it("cotiza contra branch_products real, ignorando cualquier precio implícito del cliente", async () => {
    const fixture = buildRestaurantFixture();
    const prepared = await prepareCreateOrder(fixture.repo, baseInput(fixture));
    expect(prepared.total).toBe(90);
    expect(prepared.branch.propertyId).toBe(fixture.propertyId);
  });

  it("RECHAZA un producto que no existe en la sucursal en vez de inventar un precio", async () => {
    const fixture = buildRestaurantFixture();
    await expect(prepareCreateOrder(fixture.repo, baseInput(fixture, { items: [{ productId: "00000000-0000-1000-8000-000000000000", requestedQuantity: 1 }] }))).rejects.toThrow(
      OrderValidationError,
    );
  });

  it("RECHAZA una sucursal inexistente", async () => {
    const fixture = buildRestaurantFixture();
    await expect(prepareCreateOrder(fixture.repo, baseInput(fixture, { branchSlug: "no-existe" }))).rejects.toThrow(OrderValidationError);
  });

  it("exige dirección completa para pedidos de voz/whatsapp", async () => {
    const fixture = buildRestaurantFixture();
    await expect(prepareCreateOrder(fixture.repo, baseInput(fixture, { source: "whatsapp", customerAddress: undefined }))).rejects.toThrow(
      /dirección completa/,
    );
  });

  it("exige confirmación de mayoría de edad antes de crear un pedido con alcohol", async () => {
    const fixture = buildRestaurantFixture();
    await expect(
      prepareCreateOrder(fixture.repo, baseInput(fixture, { source: "whatsapp", items: [{ productId: fixture.products.cervezaSol, requestedQuantity: 1 }], paymentMethod: "efectivo" })),
    ).rejects.toThrow(/mayor de edad/);
  });
});

describe("createOrder — memoria de cliente + idempotencia de dos niveles", () => {
  it("crea al cliente si no existía e incrementa order_count", async () => {
    const fixture = buildRestaurantFixture();
    expect(await fixture.repo.findCustomerByPhone(fixture.organizationId, "9991234567")).toBeNull();

    const order = await createOrder(fixture.repo, baseInput(fixture));
    expect(order.status).toBe("pending");
    expect(order.total).toBe(90);

    const customer = await fixture.repo.findCustomerByPhone(fixture.organizationId, "9991234567");
    expect(customer?.orderCount).toBe(1);
  });

  it("un idempotencyKey repetido devuelve EXACTAMENTE el mismo pedido, nunca crea una segunda fila", async () => {
    const fixture = buildRestaurantFixture();
    const input = baseInput(fixture, { idempotencyKey: "intento-1" });
    const first = await createOrder(fixture.repo, input);
    const second = await createOrder(fixture.repo, input);
    expect(second.id).toBe(first.id);

    const customer = await fixture.repo.findCustomerByPhone(fixture.organizationId, "9991234567");
    expect(customer?.orderCount).toBe(1); // nunca se incrementó dos veces
  });

  it("dos intentos CASI simultáneos sin idempotencyKey explícito (mismo fingerprint) colapsan en un solo pedido pending (dedupe automático)", async () => {
    const fixture = buildRestaurantFixture();
    const input = baseInput(fixture);
    const [a, b] = await Promise.all([createOrder(fixture.repo, input), createOrder(fixture.repo, input)]);
    expect(a.id).toBe(b.id);

    const customer = await fixture.repo.findCustomerByPhone(fixture.organizationId, "9991234567");
    expect(customer?.orderCount).toBe(1);
  });

  // Port literal de "idempotency database conflicts are exposed as a typed order
  // conflict" (restaurantes/supabase/functions/_shared/create-order-core.test.ts:395):
  // reutilizar la misma idempotencyKey con un pedido de contenido MATERIALMENTE
  // distinto (otra cantidad, aquí, pero aplica igual a otra dirección/productos/total)
  // nunca debe devolver en silencio el pedido viejo — debe fallar como conflicto
  // tipado (409), igual que insertError?.code === "PT409" en el origen.
  it("una idempotencyKey reutilizada con contenido DISTINTO se expone como OrderConflictError, nunca devuelve el pedido viejo en silencio", async () => {
    const fixture = buildRestaurantFixture();
    const input = baseInput(fixture, { idempotencyKey: "intento-1" });
    const first = await createOrder(fixture.repo, input);

    const conflicting = baseInput(fixture, {
      idempotencyKey: "intento-1",
      items: [{ productId: fixture.products.cocaCola, requestedQuantity: 5 }],
    });
    await expect(createOrder(fixture.repo, conflicting)).rejects.toThrow(OrderConflictError);

    // El pedido original nunca se sobreescribe ni se duplica silenciosamente.
    const customer = await fixture.repo.findCustomerByPhone(fixture.organizationId, "9991234567");
    expect(customer?.orderCount).toBe(1);
    expect(first.total).toBe(90);
  });

  it("dos pedidos con contenido DISTINTO del mismo cliente SÍ crean dos filas (el dedupe nunca bloquea intención real distinta)", async () => {
    const fixture = buildRestaurantFixture();
    const first = await createOrder(fixture.repo, baseInput(fixture));
    const second = await createOrder(fixture.repo, baseInput(fixture, { items: [{ productId: fixture.products.cocaCola, requestedQuantity: 5 }] }));
    expect(second.id).not.toBe(first.id);
  });

  it("guarda la dirección del cliente para reconocerlo después con esa dirección", async () => {
    const fixture = buildRestaurantFixture();
    await createOrder(fixture.repo, baseInput(fixture, { customerAddress: "Calle 50 #200, entre 45 y 47" }));
    const customer = await fixture.repo.findCustomerByPhone(fixture.organizationId, "9991234567");
    const addresses = await fixture.repo.listCustomerAddresses(customer!.id);
    expect(addresses).toHaveLength(1);
    expect(addresses[0]!.address).toBe("Calle 50 #200, entre 45 y 47");
    expect(addresses[0]!.isDefault).toBe(true);
  });
});

// Fase 11 — integración real de promociones/marketing (ver src/promotions.ts):
// el descuento se calcula sobre el total que ya produjo el motor de cotización
// real (order-quote.ts), nunca uno inventado aquí.
describe("createOrder/prepareCreateOrder — aplicación real de una promoción al total (Fase 11)", () => {
  it("aplica un código porcentual real: descuenta del total y lo persiste ya descontado", async () => {
    const fixture = buildRestaurantFixture();
    await fixture.repo.createPromotion(fixture.organizationId, { code: "BIENVENIDA10", name: "Bienvenida", type: "percentage", value: 10 });

    const prepared = await prepareCreateOrder(fixture.repo, baseInput(fixture, { promoCode: "bienvenida10" }));
    expect(prepared.total).toBe(81); // 90 - 10%
    expect(prepared.discount).toBe(9);
    expect(prepared.appliedPromotion?.code).toBe("BIENVENIDA10");

    const order = await createOrder(fixture.repo, baseInput(fixture, { promoCode: "bienvenida10" }));
    expect(order.total).toBe(81);
    expect(order.notes).toMatch(/Promoción aplicada: BIENVENIDA10 \(-\$9\.00\)/);
  });

  it("aplica un código de monto fijo, nunca deja el pedido en negativo", async () => {
    const fixture = buildRestaurantFixture();
    await fixture.repo.createPromotion(fixture.organizationId, { code: "FIJO500", name: "Fijo", type: "fixed", value: 500 });
    const order = await createOrder(fixture.repo, baseInput(fixture, { promoCode: "FIJO500" }));
    expect(order.total).toBe(0); // el fijo (500) excede el total real (90) -- se acota, nunca negativo
  });

  it("código inexistente en esta organización -> OrderValidationError, el pedido NUNCA se crea", async () => {
    const fixture = buildRestaurantFixture();
    await expect(createOrder(fixture.repo, baseInput(fixture, { promoCode: "NO-EXISTE" }))).rejects.toThrow(OrderValidationError);
    const customer = await fixture.repo.findCustomerByPhone(fixture.organizationId, "9991234567");
    expect(customer).toBeNull(); // ni siquiera se llegó a tocar la memoria de cliente
  });

  it("código de una promoción desactivada -> rechazado con el motivo real", async () => {
    const fixture = buildRestaurantFixture();
    await fixture.repo.createPromotion(fixture.organizationId, { code: "APAGADA", name: "x", type: "fixed", value: 10, isActive: false });
    await expect(createOrder(fixture.repo, baseInput(fixture, { promoCode: "APAGADA" }))).rejects.toThrow(/ya no está activo/);
  });

  it("código que ya alcanzó max_uses -> rechazado", async () => {
    const fixture = buildRestaurantFixture();
    const promo = await fixture.repo.createPromotion(fixture.organizationId, { code: "AGOTADO", name: "x", type: "fixed", value: 5, maxUses: 1 });
    await fixture.repo.incrementPromotionUses(fixture.organizationId, promo.id);
    await expect(createOrder(fixture.repo, baseInput(fixture, { promoCode: "AGOTADO" }))).rejects.toThrow(/límite de usos/);
  });

  it("registra el uso real DESPUÉS de crear el pedido (times_used sube)", async () => {
    const fixture = buildRestaurantFixture();
    const promo = await fixture.repo.createPromotion(fixture.organizationId, { code: "USAME", name: "x", type: "fixed", value: 5 });
    await createOrder(fixture.repo, baseInput(fixture, { promoCode: "USAME" }));
    const after = await fixture.repo.findPromotion(fixture.organizationId, promo.id);
    expect(after?.timesUsed).toBe(1);
  });

  it("límite por cliente: el mismo teléfono no lo usa dos veces, otro sí, y cancelar devuelve el uso", async () => {
    const fixture = buildRestaurantFixture();
    await fixture.repo.createPromotion(fixture.organizationId, { code: "UNAVEZ", name: "Una vez", type: "fixed", value: 5, maxUsesPerCustomer: 1 });
    const pedir = (telefono: string, llave: string, quantity: number) =>
      createOrder(fixture.repo, baseInput(fixture, { promoCode: "UNAVEZ", customerPhone: telefono, idempotencyKey: llave, items: [{ productId: baseInput(fixture).items[0]!.productId, requestedQuantity: quantity }] }));
    const primero = await pedir("9991234567", "a", 1);
    expect((await pedir("9991234567", "a", 1)).id).toBe(primero.id); // reintento del mismo pedido: no cuenta doble
    await expect(pedir("+5219991234567", "b", 2)).rejects.toThrow(/ya usó la promoción/);
    await pedir("9997654321", "c", 3);
    // En memoria no hay transacción: el rechazado queda guardado sin contar. Que la base lo revierta se prueba en scripts/verify-restaurantes-promociones-2x1.
    await fixture.repo.updateOrderStatus(fixture.organizationId, primero.id, primero.status, "cancelado");
    expect((await pedir("9991234567", "d", 4)).total).toBeGreaterThan(0);
  });

  it("sin promoCode: total y notas quedan exactamente igual que antes de esta fase (sin regresión)", async () => {
    const fixture = buildRestaurantFixture();
    const order = await createOrder(fixture.repo, baseInput(fixture));
    expect(order.total).toBe(90);
    expect(order.notes ?? "").not.toMatch(/Promoción aplicada/);
  });

  // FASE 3 (producto) — EFECTO real end-to-end: `prepareCreateOrder` resuelve la
  // zona horaria REAL de la sucursal (migración 022,
  // `restaurantes.branch_detail.zona_horaria`) antes de validar la vigencia
  // día/hora de una promoción -- hasta esta fase, `now.getDay()` (UTC del
  // proceso) decidía SIEMPRE, sin importar dónde estuviera la sucursal.
  //
  // Instante elegido y verificado con Intl.DateTimeFormat ANTES de escribir este
  // test (mismo instante que `promotions.spec.ts` -- ver su comentario de
  // cabecera para el detalle completo):
  //   new Date("2026-01-02T05:30:00.000Z") es jueves en America/Mexico_City
  //   (el default de plataforma) y viernes en America/Cancun.
  describe("EFECTO real: la zona horaria de la SUCURSAL decide si una promo de 'solo viernes' aplica (FASE 3)", () => {
    const INSTANTE = "2026-01-02T05:30:00.000Z";

    afterEach(() => {
      vi.useRealTimers();
    });

    it("sin zona horaria configurada (default de plataforma, CDMX) -- sigue siendo jueves, la promo de viernes se rechaza", async () => {
      const fixture = buildRestaurantFixture();
      await fixture.repo.createPromotion(fixture.organizationId, { code: "SOLOVIERNES", name: "x", type: "fixed", value: 10, daysOfWeek: [5] });

      vi.useFakeTimers();
      vi.setSystemTime(new Date(INSTANTE));

      await expect(createOrder(fixture.repo, baseInput(fixture, { promoCode: "SOLOVIERNES" }))).rejects.toThrow(PromotionError);
    });

    it("con la sucursal configurada en America/Cancun -- ya es viernes ahí, la MISMA promo SÍ aplica en el MISMO instante", async () => {
      const fixture = buildRestaurantFixture();
      await fixture.repo.createPromotion(fixture.organizationId, { code: "SOLOVIERNES", name: "x", type: "fixed", value: 10, daysOfWeek: [5] });
      await fixture.repo.upsertBranchZonaHoraria(fixture.propertyId, "America/Cancun");

      vi.useFakeTimers();
      vi.setSystemTime(new Date(INSTANTE));

      const order = await createOrder(fixture.repo, baseInput(fixture, { promoCode: "SOLOVIERNES" }));
      expect(order.total).toBe(80); // 90 - $10 fijo.
    });
  });
});
