// Suscripción SaaS PROPIA de Atiende a sus organizaciones clientes (auditoría de
// 22 rubros, hallazgo P1 #6, primera mitad: "checkout+webhook de Stripe para la
// suscripción SaaS propia de Atiende — implementado y probado, solo falta la
// ruta"). `@atiende/billing` (tenant-verification.ts, ledger.ts, per-seat.ts,
// rails/stripe-rail.ts) ya tenía las reglas de negocio probadas end-to-end
// (`packages/billing/tests/webhook-integration.spec.ts`) pero NINGÚN puerto
// HTTP real las exponía — este archivo es esa ruta.
//
// Vive en `apps/api/src/routes/` (no dentro de `routes/verticals/<x>/`) por el
// mismo motivo que `superadmin.ts`/`notifications.ts`: es infraestructura de
// PLATAFORMA, cruzada a las 6 verticales, nunca de un solo vertical.
//
// Distinto de `routes/verticals/hoteles/cfdi.ts` (timbrado fiscal) y del riel de
// cobro al HUÉSPED de `hoteles-payments-port.ts` -- esto es la suscripción que
// Atiende le cobra a la ORGANIZACIÓN cliente por usar la plataforma.
//
// Patrón "sin credenciales reales -> 503 honesto" idéntico al ya usado en
// `routes/verticals/hoteles/cfdi.ts` (PAC sin CSD configurado): nunca se simula
// una URL de checkout ni se procesa un webhook sin poder verificar su firma.
import { Hono } from "hono";
import { authMiddleware } from "@atiende/core-auth";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { rateLimit } from "@atiende/core-ratelimit";
import {
  aplicarConLedger,
  crearCheckoutPerSeat,
  crearSesionPortalFacturacion,
  PortalFacturacionInvalido,
  verificarFirmaWebhookStripe,
  verificarTenantDelWebhook,
  type CustomerLookup,
  type EventoWebhook,
  type LedgerStore,
  type TenantLookup,
} from "@atiende/billing";
import { leerUsoOrganizacion, OrganizationBillingAccessDeniedError, OrganizationNotFoundError, type OrganizationBillingRow, type RecordBillingWebhookEventInput } from "@atiende/db";
import { Errors } from "../errors.ts";
import { ApiError } from "@atiende/core-auth";
import { readJsonCapped, readTextCapped, requestActor } from "../http-security.ts";
import type { AppDeps } from "../deps.ts";
import { manejarEventoFactura } from "../cobro/factura-webhook.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Hallazgo de revisores (ronda r5): POST /billing/webhook (Stripe) no tenía
// NINGÚN rate-limit -- a diferencia del resto de webhooks entrantes de este
// monorepo (CFDI del PAC: 60/60s, WhatsApp de Meta: 120/60s), que lo evalúan
// DESPUÉS de verificar la firma ("no gastar cupo real en tráfico que ni
// siquiera prueba venir de un proveedor real", ver cfdi-webhook.ts), aquí se
// evalúa ANTES: Stripe no manda ningún identificador de tenant en la
// URL/headers antes de verificar la firma (a diferencia de WhatsApp, que trae
// `phone_number_id`), así que no hay forma de acotar el límite por tenant sin
// antes gastar CPU en HMAC -- el trade-off elegido es limitar por IP incluso
// sin haber probado nada todavía, para que una ráfaga no autenticada no
// llegue ni a verificar la firma. Categoría 'conversation:inbound-webhook'
// (ver packages/core-ratelimit/src/endpoint-policy.ts): fail-OPEN si Upstash
// no está configurado o el intento falla a media petición -- documentado a
// propósito: tirar un webhook LEGÍTIMO de Stripe (que reintenta un número
// limitado de veces con backoff) es peor que dejarlo pasar degradado al
// backend en memoria de ESTA instancia (nunca sin ningún tope). 120 req/60s
// por IP -- mismo tope que WhatsApp (NO el mismo que CFDI, que es 60/60s),
// holgado para las ráfagas reales de Stripe (varios eventos casi simultáneos
// tras una sola acción del cliente: checkout.session.completed +
// subscription.created + invoice.* suelen llegar juntos). Ante negativa, 429
// con Retry-After (`Errors.tooManyRequests`) -- nunca 200 silencioso ni 5xx:
// Stripe reintenta solo ante 429/5xx, nunca ante 2xx.
//
// FIX hallazgo de revisión real (ronda r5, bloqueantes 1 y 2 del PR #167):
// (1) `requestActor` confiaba primero en `cf-connecting-ip` (falsificable sin
// Cloudflare real delante de Vercel, ver el comentario de cabecera de
// `http-security.ts`) -- corregido ahí, esta ruta se beneficia sin cambios
// propios. (2) esta clave era BYTE-IDÉNTICA a la de `cfdi-webhook.ts`
// (`requestActor(c.req.raw)`, sin discriminador) porque
// `packages/core-ratelimit/src/redis-backend.ts` cuenta solo por `key` (el
// límite/ventana nunca entran a la clave) -- tráfico NO autenticado contra
// este endpoint incrementaba el MISMO contador que `cfdi-webhook.ts` consulta
// DESPUÉS de verificar firma con un tope menor (60), rompiendo su invariante
// documentado. Se agrega el discriminador `"stripe-billing"` (mismo patrón
// que `whatsapp.ts` ya usa con `phoneNumberId`) para que cada webhook tenga
// su propio bucket, sin importar que ambos compartan la misma categoría.
const STRIPE_WEBHOOK_RATE_LIMIT = { max: 120, windowMs: 60_000 } as const;

/** `organizationId`/`tenantIdDelPayload` puede venir de metadata que el propio
 *  caller del checkout escribió (ver `tenant-verification.ts`) -- nunca se
 *  asume que es un UUID válido antes de pasarlo a `core.record_billing_
 *  webhook_event` (`p_organization_id uuid`): un valor no-UUID haría fallar
 *  el cast en Postgres. `null` cuando no lo es -- la bitácora simplemente
 *  queda sin organización resuelta para esa fila, nunca lanza. */
function organizationIdCandidate(value: string | null): string | null {
  return value !== null && UUID_RE.test(value) ? value : null;
}

/** Best-effort por diseño (ver el comentario de cabecera de `packages/db/
 *  migrations/0018_billing_webhook_registro.sql` y de `CoreRepository.
 *  recordBillingWebhookEvent`): `deps.coreRepo.recordBillingWebhookEvent` YA
 *  nunca lanza (atrapa todo internamente, incluida la migración sin aplicar
 *  todavía -- SQLSTATE 42883) -- este `try/catch` es una segunda red, no la
 *  primera. La escritura de la bitácora JAMÁS debe cambiar la respuesta real
 *  del webhook: un proveedor de pagos reintenta según el código HTTP que
 *  `POST /billing/webhook` responda, y esa respuesta tiene que seguir
 *  reflejando SOLO el resultado real de procesar el evento. */
async function registrarWebhook(deps: AppDeps, input: RecordBillingWebhookEventInput): Promise<void> {
  try {
    await deps.coreRepo.recordBillingWebhookEvent(input);
  } catch (err) {
    console.error("POST /billing/webhook: registrarWebhook (best-effort) falló:", err);
  }
}

/** Extrae `id`/`type` de un payload que NI SIQUIERA tiene la forma mínima que
 *  `normalizeStripeEvent` exige (devolvió `null`) -- solo para que la bitácora
 *  de un evento "no reconocido" no quede totalmente vacía cuando esos 2
 *  campos SÍ vinieron como texto plano, aunque el resto de la forma no sirva.
 *  Nunca lanza, nunca expone nada del resto del payload. */
function looseStringField(payload: unknown, field: "id" | "type"): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const value = (payload as Record<string, unknown>)[field];
  return typeof value === "string" ? value : null;
}

const MAX_CHECKOUT_BODY_BYTES = 2 * 1024;
// Stripe puede mandar payloads grandes en eventos con muchos line items/mucha
// metadata -- 256KB es el mismo límite que ya usa `restaurantesWhatsAppRoutes`
// para el webhook de Meta (otro proveedor externo, mismo criterio de "límite
// generoso pero explícito", nunca sin límite).
const MAX_WEBHOOK_BODY_BYTES = 256 * 1024;

interface CheckoutBody {
  readonly organizationId?: unknown;
  readonly priceId?: unknown;
  readonly seats?: unknown;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) throw Errors.validation(`${field}: se esperaba un texto no vacío.`);
  return value.trim();
}

function requirePositiveInt(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw Errors.validation(`${field}: se esperaba un entero >= 1.`);
  }
  return value;
}

// Eventos que este handler de verdad interpreta -- cualquier otro tipo se
// contesta con ack 200 sin tocar el ledger/persistir nada (Stripe solo necesita
// un 2xx para dejar de reintentar; procesar un tipo que no conocemos no es un
// error, es simplemente ruido que no nos interesa).
const HANDLED_EVENT_TYPES = new Set([
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  // Cobro por plan (0106): cobranza de pagos fallidos, CFDI de la factura pagada y reporte final del uso medido.
  "invoice.paid",
  "invoice.payment_failed",
  "invoice.created",
]);

/** Las facturas no traen `metadata.tenant_id` propio: viene en la metadata de la suscripcion que las genero
 *  (`subscription_details.metadata`, o `parent.subscription_details.metadata` en versiones nuevas de la API). Se sigue
 *  re-derivando y verificando igual que cualquier otro evento (verificarTenantDelWebhook). */
function tenantDeFactura(record: Record<string, unknown>): string | null {
  const desde = (v: unknown): string | null => {
    if (!v || typeof v !== "object") return null;
    const md = (v as Record<string, unknown>).metadata;
    return md && typeof md === "object" && typeof (md as Record<string, unknown>).tenant_id === "string" ? ((md as Record<string, unknown>).tenant_id as string) : null;
  };
  const parent = record.parent && typeof record.parent === "object" ? (record.parent as Record<string, unknown>).subscription_details : undefined;
  return desde(record.subscription_details) ?? desde(parent);
}

/**
 * Normaliza el JSON crudo de un evento de Stripe a `EventoWebhook` -- `null` si
 * la forma no es la que un evento real de Stripe tiene (nunca lanza: una forma
 * inesperada se trata como "no procesable", ack 200, no un 500).
 */
function normalizeStripeEvent(raw: unknown): EventoWebhook | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== "string" || typeof obj.type !== "string" || typeof obj.created !== "number") return null;

  const data = obj.data;
  if (typeof data !== "object" || data === null) return null;
  const dataObject = (data as Record<string, unknown>).object;
  if (typeof dataObject !== "object" || dataObject === null) return null;
  const record = dataObject as Record<string, unknown>;

  const customerId = record.customer;
  if (typeof customerId !== "string") return null;

  const metadata = record.metadata;
  const tenantIdDelPayload =
    metadata && typeof metadata === "object" && typeof (metadata as Record<string, unknown>).tenant_id === "string"
      ? ((metadata as Record<string, unknown>).tenant_id as string)
      : obj.type.startsWith("invoice.")
        ? tenantDeFactura(record)
        : null;

  return { id: obj.id, tipo: obj.type, creadoUnix: obj.created, tenantIdDelPayload, proveedorCustomerId: customerId, datos: record };
}

/** Estados reales de una `Subscription` de Stripe -> el enum interno de
 *  `core.organization_billing.status` (ver la migración). Un status
 *  desconocido/futuro de Stripe se trata como `pago_pendiente` (nunca `activa`
 *  a ciegas -- fail-closed: mejor mostrarle al owner "revisa tu pago" que
 *  dejarlo creyendo que su suscripción sigue activa cuando Stripe reporta algo
 *  que este código todavía no entiende). */
function mapStripeSubscriptionStatus(status: unknown): OrganizationBillingRow["status"] {
  switch (status) {
    case "active":
    case "trialing":
      return "activa";
    case "canceled":
    case "incomplete_expired":
    case "paused":
      return "cancelada";
    default:
      return "pago_pendiente";
  }
}

interface DerivedBillingState {
  readonly stripeCustomerId: string;
  readonly stripeSubscriptionId: string | null;
  readonly priceId: string | null;
  readonly seats: number;
  readonly status: OrganizationBillingRow["status"];
  readonly currentPeriodEnd: string | null;
}

/** `customer.subscription.{created,updated,deleted}` traen la forma completa
 *  de una `Subscription` -- items/quantity/price/status/current_period_end
 *  SIEMPRE presentes (incluso en `.deleted`: el objeto en `data.object` es la
 *  subscription tal como quedó, con `status: "canceled"`), así que un solo
 *  extractor cubre los 3 tipos. */
function derivarEstadoDeSubscription(record: Record<string, unknown>): DerivedBillingState {
  const items = record.items && typeof record.items === "object" ? (record.items as Record<string, unknown>).data : undefined;
  const first = Array.isArray(items) && items.length > 0 && typeof items[0] === "object" && items[0] !== null ? (items[0] as Record<string, unknown>) : null;
  const price = first?.price && typeof first.price === "object" ? (first.price as Record<string, unknown>) : null;

  const priceId = typeof price?.id === "string" ? price.id : null;
  const seats = typeof first?.quantity === "number" && Number.isFinite(first.quantity) ? first.quantity : 0;
  const currentPeriodEnd = typeof record.current_period_end === "number" ? new Date(record.current_period_end * 1000).toISOString() : null;

  return {
    stripeCustomerId: record.customer as string,
    stripeSubscriptionId: typeof record.id === "string" ? record.id : null,
    priceId,
    seats,
    status: mapStripeSubscriptionStatus(record.status),
    currentPeriodEnd,
  };
}

/** `checkout.session.completed` NO trae items/price/status de la subscription
 *  (esos viven en la propia `Subscription`, que Stripe entrega en un evento
 *  `customer.subscription.created` aparte, casi siempre alrededor del mismo
 *  momento) -- este evento solo confirma que el pago se completó y liga
 *  customer<->subscription. `existing` (la fila YA guardada, si la hay) se
 *  preserva para seats/price/currentPeriodEnd -- nunca se pisan con `0`/`null`
 *  solo porque ESTE evento en particular no los trae. */
function derivarEstadoDeCheckoutCompleted(record: Record<string, unknown>, existing: OrganizationBillingRow | null): DerivedBillingState {
  return {
    stripeCustomerId: record.customer as string,
    stripeSubscriptionId: typeof record.subscription === "string" ? record.subscription : (existing?.stripeSubscriptionId ?? null),
    priceId: existing?.priceId ?? null,
    seats: existing?.seats ?? 0,
    status: "activa",
    currentPeriodEnd: existing?.currentPeriodEnd ?? null,
  };
}

/** Onboarding P0: ¿este evento CONFIRMA un pago real? Solo entonces la organizacion pasa de prueba a activa.
 *  - `checkout.session.completed` con `payment_status: "paid"` (un checkout con prueba de Stripe o sin cobro trae
 *    "no_payment_required" y NO activa: aun no hay pago).
 *  - `customer.subscription.created|updated` con `status: "active"` (Stripe la marca activa tras cobrar; "trialing",
 *    "past_due", "incomplete", etc. NO activan).
 *  `customer.subscription.deleted` nunca activa (y tampoco desactiva: suspender sigue siendo decision humana). */
export function eventoConfirmaPago(tipo: string, datos: Record<string, unknown>): boolean {
  if (tipo === "checkout.session.completed") return datos.payment_status === "paid";
  if (tipo === "customer.subscription.created" || tipo === "customer.subscription.updated") return datos.status === "active";
  return false;
}

/** Activa la organizacion en prueba que acaba de pagar (`core.organization_activate_on_payment`, 0072). Best-effort: el estado de
 *  billing ya quedo guardado y el ledger ya sello el evento, asi que un fallo aqui NO debe convertir el webhook en 500 (Stripe
 *  reintentaria un evento que el ledger ya marco como visto). La prueba sigue operando igual (no hay apagado automatico) y el
 *  superadmin puede activarla a mano con la accion `cambiar_plan`. */
async function activarOrganizacionPagada(deps: AppDeps, organizationId: string): Promise<void> {
  try {
    const resultado = await deps.coreRepo.activateOrganizationOnPayment(organizationId);
    if (resultado === "no_disponible") console.warn("POST /billing/webhook: falta la migracion 0072; la organizacion no se activo sola (activarla con cambiar_plan).");
    if (resultado === "suspendida") console.warn("POST /billing/webhook: pago de una organizacion suspendida; no se reactiva sola (decision del superadmin).");
  } catch (err) {
    console.error("POST /billing/webhook: no se pudo activar la organizacion tras el pago (best-effort):", (err as { code?: unknown })?.code ?? null, err instanceof Error ? err.name : typeof err);
  }
}

/**
 * Núcleo real de `POST /billing/checkout` — extraído sin cambiar su
 * comportamiento (ver `apps/api/tests/billing.spec.ts`, que sigue verde sin
 * modificarse) para que `POST /superadmin/facturacion/organizaciones/:id/checkout`
 * (`routes/superadmin-facturacion.ts`) lo reutilice en vez de duplicar la
 * llamada a `crearCheckoutPerSeat`/el mismo 503 honesto sin credenciales/el
 * mismo mapeo de `OrganizationNotFoundError`/`OrganizationBillingAccessDeniedError`.
 * `callerId` decide la autoridad real DENTRO de `getOrganizationBillingForCheckout`
 * (owner/admin de la organización, o superadmin de plataforma) — el back office
 * de superadmin pasa el id del propio superadmin, que esa función ya acepta.
 */
export async function crearCheckoutDeOrganizacion(deps: AppDeps, callerId: string, organizationId: string, priceId: string, seats: number): Promise<{ url: string }> {
  if (!deps.saasBillingStripeClient) {
    throw Errors.serviceUnavailable(
      "El checkout de suscripción no está disponible en este entorno: no hay STRIPE_SECRET_KEY configurada. Esto es esperado sin credenciales reales de Stripe -- configúrala para habilitarlo.",
    );
  }

  let billing: OrganizationBillingRow;
  try {
    billing = await deps.coreRepo.getOrganizationBillingForCheckout(callerId, organizationId);
  } catch (err) {
    if (err instanceof OrganizationNotFoundError) throw Errors.notFound(err.message);
    if (err instanceof OrganizationBillingAccessDeniedError) throw Errors.forbidden(err.message);
    throw err;
  }

  // Lista permitida (0106): con la migracion aplicada, el `priceId` debe ser uno de los precios fijos del plan de la
  // organizacion (cuota fija o sucursal). Antes llegaba como texto libre. Sin la migracion se conserva el camino anterior.
  if (deps.cobroStripeRepo) {
    const repo = deps.cobroStripeRepo;
    const lista = await deps.engine.withAppSession({ userId: callerId }, (db) => repo(db).preciosParaOrg(callerId, organizationId));
    if (lista.availability === "available") {
      const permitidos = (lista.precios?.precios ?? []).filter((p) => p.componente === "cuota_fija" || p.componente === "sucursal").map((p) => p.priceId);
      if (!permitidos.includes(priceId)) {
        throw Errors.validation("priceId no permitido: el cobro usa solo los precios de Stripe ligados al plan de la organización (configúralos en Planes) o POST /billing/checkout-plan.");
      }
    }
  }

  const appBaseUrl = deps.env.appBaseUrl;
  // URLs de regreso de Stripe: `apps/web` las sirve (`/billing/success`, `/billing/cancel`, shell/BillingRegreso.tsx). Llevan la vertical
  // (no es secreto: es el valor de `core.organization.vertical`) para que la pantalla publica pueda mandar a `/<vertical>/login` sin pedir
  // sesion ni consultar nada; el organization_id ya iba antes. Nunca llevan el slug ni datos de la organizacion.
  const regreso = `organization_id=${encodeURIComponent(organizationId)}&vertical=${encodeURIComponent(billing.vertical)}`;
  return crearCheckoutPerSeat(deps.saasBillingStripeClient, {
    tenantId: organizationId,
    vertical: billing.vertical,
    priceId,
    cantidadSeats: seats,
    customerId: billing.stripeCustomerId ?? undefined,
    successUrl: `${appBaseUrl}/billing/success?${regreso}&session_id={CHECKOUT_SESSION_ID}`,
    cancelUrl: `${appBaseUrl}/billing/cancel?${regreso}`,
  });
}

/** Por que el portal de Stripe no se puede abrir para esta organizacion (estado honesto, nunca una URL inventada). */
export type MotivoPortalNoDisponible = "sin_llave_stripe" | "sin_cliente_stripe" | "solo_administradores";

/** Resuelve el estado del portal de la organizacion para `callerId`: la autoridad real (owner/admin o superadmin) la decide
 *  `getOrganizationBillingForCheckout` en la base, no esta capa. */
async function estadoPortal(deps: AppDeps, callerId: string, organizationId: string): Promise<{ disponible: true; customerId: string; vertical: string } | { disponible: false; motivo: MotivoPortalNoDisponible }> {
  if (!deps.saasBillingPortalClient) return { disponible: false, motivo: "sin_llave_stripe" };
  let billing: OrganizationBillingRow;
  try {
    billing = await deps.coreRepo.getOrganizationBillingForCheckout(callerId, organizationId);
  } catch (err) {
    if (err instanceof OrganizationBillingAccessDeniedError) return { disponible: false, motivo: "solo_administradores" };
    if (err instanceof OrganizationNotFoundError) throw Errors.notFound(err.message);
    throw err;
  }
  if (!billing.stripeCustomerId) return { disponible: false, motivo: "sin_cliente_stripe" };
  return { disponible: true, customerId: billing.stripeCustomerId, vertical: billing.vertical };
}

const MENSAJE_PORTAL: Readonly<Record<MotivoPortalNoDisponible, string>> = {
  sin_llave_stripe: "El portal de facturación no está disponible en este entorno: falta STRIPE_SECRET_KEY. Esto es esperado sin credenciales reales de Stripe.",
  sin_cliente_stripe: "Esta organización todavía no tiene una suscripción en Stripe, así que no hay portal de facturación que abrir.",
  solo_administradores: "Solo el propietario o un administrador de la organización puede abrir el portal de facturación.",
};

const MAX_PORTAL_BODY_BYTES = 1024;

export function billingRoutes(deps: AppDeps): Hono<CoreAuthHonoEnv> {
  const app = new Hono<CoreAuthHonoEnv>();

  app.use("/billing/checkout", authMiddleware(deps.env));

  app.post("/billing/checkout", async (c) => {
    const raw = await readJsonCapped<CheckoutBody>(c.req.raw, MAX_CHECKOUT_BODY_BYTES);
    const organizationId = requireString(raw.organizationId, "organizationId");
    const priceId = requireString(raw.priceId, "priceId");
    const seats = requirePositiveInt(raw.seats, "seats");

    const { url } = await crearCheckoutDeOrganizacion(deps, c.get("userId"), organizationId, priceId, seats);

    return c.json({ url });
  });

  app.use("/billing/uso", authMiddleware(deps.env));
  app.use("/billing/portal", authMiddleware(deps.env));

  // Consumo del mes, topes del plan, fin de prueba y estado del portal de la organizacion de la sesion (o `?organizationId=`).
  // La autoridad real (miembro de la organizacion o superadmin) la decide `core.message_usage_for_org`: otra organizacion -> 403.
  // Es la misma lectura que consume SA-10 para el consumo contra topes (esta tarea no construye esa pantalla).
  app.get("/billing/uso", async (c) => {
    const callerId = c.get("userId");
    const queryOrg = c.req.query("organizationId");
    if (queryOrg !== undefined && !UUID_RE.test(queryOrg)) throw Errors.validation("organizationId: se esperaba un UUID.");
    const organizationId = queryOrg ?? c.get("organizationId");
    if (!organizationId || !UUID_RE.test(organizationId)) throw Errors.validation("organizationId: indica la organizacion (query) o inicia sesion dentro de una.");

    const lectura = await deps.engine.withAppSession({ userId: callerId }, (db) => leerUsoOrganizacion(db, callerId, organizationId));
    if (!lectura.disponible) {
      // Base sin la migracion 0046: vacio honesto, nunca un 500.
      return c.json({ disponible: false, motivo: "El medidor de mensajes todavia no esta disponible en este despliegue (falta aplicar la migracion 0046_planes_topes_prueba_portal)." });
    }
    if (lectura.uso === null) throw Errors.forbidden("No perteneces a esta organización.");

    const portal = await estadoPortal(deps, callerId, organizationId);
    return c.json({
      disponible: true,
      ...lectura.uso,
      portal: portal.disponible ? { disponible: true, motivo: null, explicacion: null } : { disponible: false, motivo: portal.motivo, explicacion: MENSAJE_PORTAL[portal.motivo] },
    });
  });

  // Crea la sesion del Billing Portal de Stripe con el customer de la organizacion. Sin llave o sin customer: 503 honesto.
  app.post("/billing/portal", async (c) => {
    const callerId = c.get("userId");
    const raw = await readJsonCapped<{ organizationId?: unknown }>(c.req.raw, MAX_PORTAL_BODY_BYTES).catch(() => ({}) as { organizationId?: unknown });
    const organizationId = typeof raw.organizationId === "string" ? raw.organizationId : c.get("organizationId");
    if (!organizationId || !UUID_RE.test(organizationId)) throw Errors.validation("organizationId: se esperaba un UUID.");

    const estado = await estadoPortal(deps, callerId, organizationId);
    if (!estado.disponible) {
      if (estado.motivo === "solo_administradores") throw Errors.forbidden(MENSAJE_PORTAL[estado.motivo]);
      throw Errors.serviceUnavailable(MENSAJE_PORTAL[estado.motivo]);
    }
    // El slug vuelve de la misma lectura caller-bound (miembro/superadmin), para volver a la pantalla Plan y uso.
    const lectura = await deps.engine.withAppSession({ userId: callerId }, (db) => leerUsoOrganizacion(db, callerId, organizationId));
    if (lectura.disponible && lectura.uso === null) throw Errors.forbidden("No perteneces a esta organización.");
    // Base sin la migracion 0046: el portal sigue funcionando (no depende del medidor) y vuelve al login de la vertical.
    const volverA = lectura.disponible && lectura.uso ? `${estado.vertical}/${lectura.uso.slug}/plan` : `${estado.vertical}/login`;
    try {
      const { url } = await crearSesionPortalFacturacion(deps.saasBillingPortalClient!, {
        customerId: estado.customerId,
        returnUrl: `${deps.env.appBaseUrl}/${volverA}`,
      });
      return c.json({ url });
    } catch (err) {
      if (err instanceof PortalFacturacionInvalido) throw Errors.validation(err.message);
      console.error("POST /billing/portal: Stripe no pudo crear la sesion:", err instanceof Error ? err.message : String(err));
      throw new ApiError(502, "bad_gateway", "Stripe no pudo abrir el portal de facturación. Revisa que el portal esté configurado en el dashboard de Stripe.");
    }
  });

  app.post("/billing/webhook", async (c) => {
    // Rate-limit evaluado ANTES de verificar la firma (ver comentario de
    // cabecera de este archivo) -- primera línea del handler, antes incluso de
    // comprobar si hay credenciales configuradas: ninguna otra rama de este
    // handler hace trabajo real (leer el body, HMAC, JSON.parse) todavía en
    // este punto. Solo por IP -- a diferencia de otros webhooks de este
    // monorepo (WhatsApp trae phone_number_id), Stripe no manda ningún
    // identificador de tenant en la URL/headers antes de verificar la firma.
    // Discriminador "stripe-billing" -- ver comentario de cabecera de este
    // archivo (bloqueante 2 de la ronda r5): sin él, esta clave colisiona
    // byte a byte con la de `cfdi-webhook.ts`.
    const rateAllowed = await rateLimit(`conversation:inbound-webhook:${requestActor(c.req.raw, "stripe-billing")}`, STRIPE_WEBHOOK_RATE_LIMIT.max, STRIPE_WEBHOOK_RATE_LIMIT.windowMs, {
      category: "conversation:inbound-webhook",
    });
    if (!rateAllowed) throw Errors.tooManyRequests("Demasiadas notificaciones de webhook de Stripe. Intenta de nuevo en unos minutos.");

    if (!deps.saasBillingWebhookSecret) {
      throw Errors.serviceUnavailable(
        "El webhook de suscripción no está disponible en este entorno: no hay STRIPE_WEBHOOK_SECRET configurado. Esto es esperado sin credenciales reales de Stripe -- configúralo para habilitarlo.",
      );
    }

    // Firma HMAC sobre los BYTES/TEXTO CRUDO del body -- nunca sobre un JSON ya
    // parseado/re-serializado (mismo detalle crítico que
    // `restaurantesWhatsAppRoutes`/`verifyMetaSignature` documentan para el
    // webhook de Meta). `readTextCapped` no consume el stream dos veces: el
    // parseo de JSON de abajo corre sobre este MISMO texto, nunca sobre
    // `c.req.json()`.
    const rawBody = await readTextCapped(c.req.raw, MAX_WEBHOOK_BODY_BYTES);

    if (!verificarFirmaWebhookStripe({ payload: rawBody, signatureHeader: c.req.header("stripe-signature") ?? null, secret: deps.saasBillingWebhookSecret })) {
      // Rechazo SIN payload/cabecera de firma guardados (ver el comentario de
      // cabecera de `0018_billing_webhook_registro.sql`) -- este es el ÚNICO
      // `reason` de rechazo alcanzable por cualquiera en internet sin conocer
      // el secreto del webhook, por eso el tope anti-inflado de la migración
      // se acota justo a `result = 'rechazado'`.
      await registrarWebhook(deps, { providerEventId: null, eventType: null, organizationId: null, result: "rechazado", reason: "firma_invalida" });
      throw Errors.unauthorized("Firma de webhook inválida.");
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      await registrarWebhook(deps, { providerEventId: null, eventType: null, organizationId: null, result: "rechazado", reason: "json_invalido" });
      throw Errors.validation("JSON inválido.");
    }

    const evento = normalizeStripeEvent(payload);
    if (!evento || !HANDLED_EVENT_TYPES.has(evento.tipo)) {
      // Forma inesperada, o un tipo de evento que este handler no interpreta
      // (Stripe manda decenas de tipos que no nos interesan) -- ack silencioso,
      // NUNCA un reintento: ninguno de los dos casos se va a resolver
      // reintentando.
      await registrarWebhook(deps, {
        providerEventId: evento?.id ?? looseStringField(payload, "id"),
        eventType: evento?.tipo ?? looseStringField(payload, "type"),
        organizationId: null,
        result: "ignorado",
        reason: "evento_no_reconocido",
      });
      return c.json({ ok: true, procesado: false });
    }

    const tenants: TenantLookup = {
      async getTenantPorId(id) {
        const row = await deps.coreRepo.getOrganizationBillingForWebhook(id);
        if (!row) return null;
        return { tenantId: row.organizationId, proveedorCustomerId: row.stripeCustomerId, ownerEmail: row.ownerEmail };
      },
    };
    // Sin `saasBillingCustomerLookup` configurado (STRIPE_SECRET_KEY ausente en
    // este entorno), el cruce de email del CASO 2 de `verificarTenantDelWebhook`
    // simplemente no tiene datos contra qué cruzar -- esa función YA trata
    // "sin datos suficientes" como "no bloquea" (ver su comentario de cabecera),
    // nunca como fallo de seguridad: el CASO 1 (customer YA registrado debe
    // coincidir) sigue protegiendo sin depender de esto.
    const customers: CustomerLookup = deps.saasBillingCustomerLookup ?? { async getEmailDelCustomer() { return null; } };

    const verificacion = await verificarTenantDelWebhook({
      tenantIdDelPayload: evento.tenantIdDelPayload,
      proveedorCustomerIdDelEvento: evento.proveedorCustomerId,
      tenants,
      customers,
    });
    if (!verificacion.ok) {
      // 409, NUNCA 200: a diferencia de un tipo de evento que no nos interesa,
      // esto SÍ es una señal real (metadata falseada/replay cross-tenant, ver
      // `tenant-verification.ts`) que un reintento de Stripe no va a resolver
      // por sí solo, pero que tampoco se quiere silenciar con un ack -- queda
      // visible en el log de webhooks fallidos de Stripe.
      //
      // `verificacion.motivo` (`@atiende/billing::MotivoRechazo`) es LITERALMENTE
      // el mismo vocabulario que `BillingWebhookLogReason` para estos 4 casos
      // (ver `packages/db/migrations/0018_billing_webhook_registro.sql`) --
      // nunca se traduce/reformula entre el motivo real y lo que queda guardado.
      // `organizationIdCandidate` resuelve a `null` para 'tenant_id_ausente'
      // (no hay id) y 'tenant_no_existe' (existe pero no es un id real -- la
      // propia función SQL de todos modos lo descartaría si no fuera válido),
      // y al id real para 'customer_no_coincide'/'email_no_coincide' (el
      // tenant SÍ existe, solo el customer/email no cruzó).
      await registrarWebhook(deps, {
        providerEventId: evento.id,
        eventType: evento.tipo,
        organizationId: organizationIdCandidate(evento.tenantIdDelPayload),
        result: "rechazado",
        reason: verificacion.motivo,
      });
      throw Errors.conflict(`Webhook rechazado (${verificacion.motivo}): ${verificacion.detalle}`);
    }

    const tenantId = evento.tenantIdDelPayload!; // ya no puede ser null: `verificarTenantDelWebhook` lo hubiera rechazado arriba.
    const organizationId = organizationIdCandidate(tenantId);

    if (evento.tipo.startsWith("invoice.")) {
      // Cada factura es su propia entidad para el ledger (no compite en orden con los eventos de la suscripcion del mismo
      // customer): dedupe por id de evento y orden por factura y tipo.
      let estadoFactura: Awaited<ReturnType<typeof aplicarConLedger<null>>>["estado"];
      try {
        const vertical = (await deps.coreRepo.getOrganizationBillingForWebhook(tenantId))?.vertical ?? "restaurantes";
        // Marca de "visto" y sello de orden en la MISMA transacción que el resto del webhook
        // (`withBillingWebhookTransaction`): si `manejarEventoFactura` lanza, el ROLLBACK borra la marca y el
        // reintento de Stripe vuelve a aplicar el evento en vez de contestarse 'duplicado' y perderlo.
        const r = await deps.coreRepo.withBillingWebhookTransaction((tx) => {
          const ledger: LedgerStore = {
            marcarVisto: (eventId) => tx.markBillingWebhookEventSeen(eventId),
            ordenAplicado: (entidadId) => tx.getBillingEntityOrder(entidadId),
            sellarOrden: (entidadId, creadoUnix) => tx.sealBillingEntityOrder(entidadId, creadoUnix),
          };
          return aplicarConLedger<null>(ledger, {
            eventId: evento.id,
            entidadId: `${evento.proveedorCustomerId}:${typeof evento.datos.id === "string" ? evento.datos.id : "factura"}:${evento.tipo}`,
            creadoUnix: evento.creadoUnix,
            aplicar: async () => {
              await manejarEventoFactura(deps, tenantId, vertical, evento.tipo, evento.datos);
              return null;
            },
          });
        });
        estadoFactura = r.estado;
      } catch (err) {
        await registrarWebhook(deps, { providerEventId: evento.id, eventType: evento.tipo, organizationId, result: "error", reason: "error_interno" });
        throw err;
      }
      await registrarWebhook(deps, { providerEventId: evento.id, eventType: evento.tipo, organizationId, result: estadoFactura === "aplicado" ? "procesado" : "ignorado", reason: estadoFactura });
      return c.json({ ok: true, procesado: true, estado: estadoFactura });
    }

    let resultado: Awaited<ReturnType<typeof aplicarConLedger<OrganizationBillingRow>>>;
    try {
      // Marca de "visto" + upsert del estado + sello de orden en UNA transacción
      // (`withBillingWebhookTransaction`): si cualquiera lanza, el ROLLBACK borra también la
      // marca y el reintento de Stripe (que llega porque respondimos 5xx) se vuelve a aplicar
      // en vez de contestarse 'duplicado' y perder el evento.
      resultado = await deps.coreRepo.withBillingWebhookTransaction((tx) => {
        const ledger: LedgerStore = {
          marcarVisto: (eventId) => tx.markBillingWebhookEventSeen(eventId),
          ordenAplicado: (entidadId) => tx.getBillingEntityOrder(entidadId),
          sellarOrden: (entidadId, creadoUnix) => tx.sealBillingEntityOrder(entidadId, creadoUnix),
        };
        return aplicarConLedger(ledger, {
          eventId: evento.id,
          // La ENTIDAD que el ledger ordena es el customer de Stripe (mismo criterio
          // que `webhook-integration.spec.ts`: "la 'entidad' para el orden es la
          // suscripción/customer") -- dos eventos del mismo customer se comparan
          // entre sí aunque uno sea `checkout.session.completed` y el otro
          // `customer.subscription.updated`.
          entidadId: evento.proveedorCustomerId,
          creadoUnix: evento.creadoUnix,
          aplicar: async () => {
            const estado =
              evento.tipo === "checkout.session.completed"
                ? derivarEstadoDeCheckoutCompleted(evento.datos, await tx.getOrganizationBillingForWebhook(tenantId))
                : derivarEstadoDeSubscription(evento.datos);
            return tx.upsertOrganizationBilling({ organizationId: tenantId, ...estado });
          },
        });
      });
    } catch (err) {
      // El propio `aplicar()` de arriba puede lanzar (p.ej. un error real de
      // Postgres al hacer el upsert) -- se registra como 'error' y se
      // RELANZA tal cual (nunca se cambia el 500/comportamiento real que ya
      // producía este catch antes de que existiera esta bitácora).
      await registrarWebhook(deps, { providerEventId: evento.id, eventType: evento.tipo, organizationId, result: "error", reason: "error_interno" });
      throw err;
    }

    // Onboarding P0: un pago confirmado pasa la prueba a activa (solo desde 'trial'; nunca reactiva una suspendida).
    // Fuera de la transacción del ledger y después de su COMMIT: es best-effort (nunca lanza) e idempotente
    // ('ya_activa'), y un fallo suyo no debe revertir el estado de billing ya aplicado.
    if (resultado.estado === "aplicado" && eventoConfirmaPago(evento.tipo, evento.datos)) await activarOrganizacionPagada(deps, tenantId);

    await registrarWebhook(deps, {
      providerEventId: evento.id,
      eventType: evento.tipo,
      organizationId,
      result: resultado.estado === "aplicado" ? "procesado" : "ignorado",
      reason: resultado.estado,
    });

    return c.json({ ok: true, procesado: true, estado: resultado.estado });
  });

  return app;
}
