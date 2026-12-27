// Fixtures de la API SIMULADA para el barrido de la fase 5 (QA final del rediseño): las lecturas del back office (/superadmin/*) que el
// barrido pidio sin fixture (bitacoras de denegaciones, impersonacion y seguridad, contratos, valoraciones del Copiloto, costo y margen,
// facturacion, integraciones, MFA, equipo y WhatsApp de una organizacion, planes, privacidad, P&L, salud y supresion) y el estado publico
// del widget de demo. La forma copia los tipos de apps/web/src/superadmin/{pages,components,lib}/* y la respuesta de
// apps/api/src/routes/superadmin-*.ts. Solo existe en la API simulada de e2e: jamas se usa contra el backend ni la base reales.
// Datos sinteticos: las tres cuentas de superadmin.ts, correos @example.test (enmascarados donde la API real los enmascara), IP de
// documentacion (RFC 5737) e identificadores de Stripe obviamente ficticios. Donde la API real no tendria fuente en este entorno (P&L,
// credenciales de Meta, agente de la demo, minutos de voz, tipo de cambio) se responde la variante honesta que el cliente ya contempla.
import { PLANTILLAS_META, cuerpoCreacionMeta, vistaPrevia } from "../../../../api/src/mensajeria/plantillas-meta.ts";
import { conStatus, fallo } from "../respuestas.ts";
import { orgDe, propiedadDe } from "../personas.ts";
import type { Peticion, Ruta } from "../tipos.ts";

const DIA_MS = 24 * 60 * 60 * 1000;
const ms = (iso: string): number => Date.parse(iso);

// Mismas cuentas que CUENTAS de superadmin.ts (la de las personas de prueba y dos mas).
const ORG_FARO = orgDe("restaurantes");
const ORG_MARY = { id: "00000000-0000-4000-8000-00000000c002", nombre: "Cocina Economica Dona Mary", slug: "cocina-dona-mary" };
const ORG_ERMITA = { id: "00000000-0000-4000-8000-00000000c003", nombre: "Pizzeria La Ermita", slug: "pizzeria-la-ermita" };
const PROP = propiedadDe("restaurantes");
const ORGS = [ORG_FARO, ORG_MARY, ORG_ERMITA] as const;
const orgPorId = (id: string) => ORGS.find((o) => o.id === id) ?? null;

const SUPERADMIN_ID = "plataforma-superadmin";
const SUPERADMIN_CORREO = "superadmin@example.test";

// ── Bitacora de denegaciones (GET /superadmin/authz-auditoria) ──────────────────────────────────────────────────────────────────────────
const DENEGACIONES = [
  { id: "authz-3", actorUserId: "restaurantes-admin", actorIp: "203.0.113.24", organizationId: ORG_FARO.id, action: "superadmin.read", route: "/superadmin/consola/resumen", method: "GET", decision: "denied", reason: "insufficient_role", metadata: {}, occurredAtMs: ms("2026-09-30T16:12:00.000Z") },
  { id: "authz-2", actorUserId: "restaurantes-staff", actorIp: "203.0.113.24", organizationId: ORG_FARO.id, action: "superadmin.read", route: "/superadmin/organizations", method: "GET", decision: "denied", reason: "insufficient_role", metadata: {}, occurredAtMs: ms("2026-09-29T21:40:00.000Z") },
  { id: "authz-1", actorUserId: null, actorIp: "198.51.100.7", organizationId: null, action: "superadmin.read", route: "/superadmin/salud", method: "GET", decision: "denied", reason: "rate_limited", metadata: {}, occurredAtMs: ms("2026-09-28T09:05:00.000Z") },
] as const;

// ── Contrato por cliente (GET /superadmin/contratos y /estimacion; apps/api/src/routes/superadmin-contratos.ts) ─────────────────────────
// Solo Taqueria El Faro tiene contrato (el de su ficha 360: contrato-1 v1). Las demas no: la estimacion dice `sin_contrato`, nunca un cero.
const VERSION_FARO = {
  id: "contrato-1-v1",
  contractId: "contrato-1",
  organizationId: ORG_FARO.id,
  version: 1,
  vigenteDesde: "2026-03-10",
  vigenteHasta: null,
  baseCentavos: 159_800,
  porSucursalCentavos: 49_900,
  sucursalesIncluidas: 1,
  bolsaMinutos: 300,
  excedenteCentavosMinuto: 250,
  instalacionCentavos: 0,
  descuentoBp: 0,
  descuentoFijoCentavos: 0,
  motivo: "Alta del contrato con las condiciones acordadas al cerrar el piloto.",
  creadoPor: SUPERADMIN_ID,
  creadoPorCorreo: SUPERADMIN_CORREO,
  creadoEnMs: ms("2026-03-10T15:00:00.000Z"),
};
const SUPUESTOS_CONTRATO = [
  "Subtotal antes de IVA, en MXN, en centavos enteros. Es una estimacion: no cobra ni emite ninguna factura.",
  "La instalacion no entra en la estimacion mensual (se factura por hito).",
  "El numero de sucursales es el de HOY: no hay historial de altas y bajas por dia.",
  "Con un cambio de condiciones a mitad de mes, el recurrente se prorratea por dias vigentes de cada version; la bolsa de minutos se prorratea igual y el excedente se cobra a la tarifa de la ultima version vigente del mes.",
];
const MES_RE = /^(\d{4})-(0[1-9]|1[0-2])$/u;
const diasDelMes = (mes: string): number => new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).getUTCDate();
/** Division entera con redondeo mitad hacia arriba (mismo criterio que packages/billing/src/contrato.ts para positivos). */
const divRedondeada = (n: number, d: number): number => Math.floor((2 * n + d) / (2 * d));

/** Estimacion del mes con UNA version sin fin; los minutos de voz no estan medidos en este entorno (`null`), asi que el total es `null`. */
function estimacionFaro(mes: string) {
  const dias = diasDelMes(mes);
  const inicioContrato = VERSION_FARO.vigenteDesde.slice(0, 7);
  if (mes < inicioContrato) return estimacionSinContrato(mes);
  const desde = mes === inicioContrato ? VERSION_FARO.vigenteDesde : `${mes}-01`;
  const diasSeg = dias - Number(desde.slice(8, 10)) + 1;
  const mensual = VERSION_FARO.baseCentavos; // 1 sucursal activa = sucursales incluidas: sin extra ni descuentos.
  const recurrente = divRedondeada(mensual * diasSeg, dias);
  return {
    mes,
    diasDelMes: dias,
    moneda: "MXN",
    estado: "estimado",
    segmentos: [{ contractId: VERSION_FARO.contractId, version: 1, desde, hasta: `${mes}-${String(dias).padStart(2, "0")}`, dias: diasSeg, brutoMensualCentavos: mensual, sucursalesExtra: 0, descuentoPorcentualCentavos: 0, descuentoFijoCentavos: 0, mensualCentavos: mensual, proporcionalCentavos: recurrente }],
    recurrenteCentavos: recurrente,
    bolsaMinutos: divRedondeada(VERSION_FARO.bolsaMinutos * diasSeg, dias),
    minutosUsados: null,
    minutosExcedentes: null,
    tarifaExcedenteCentavosMinuto: VERSION_FARO.excedenteCentavosMinuto,
    excedenteCentavos: null,
    totalCentavos: null,
    razonTotal: "Los minutos de voz del mes no estan medidos todavia: solo se conoce el recurrente.",
    supuestos: SUPUESTOS_CONTRATO,
  };
}
function estimacionSinContrato(mes: string) {
  return {
    mes, diasDelMes: diasDelMes(mes), moneda: "MXN", estado: "sin_contrato", segmentos: [], recurrenteCentavos: null, bolsaMinutos: null, minutosUsados: null,
    minutosExcedentes: null, tarifaExcedenteCentavosMinuto: null, excedenteCentavos: null, totalCentavos: null,
    razonTotal: "No hay un contrato vigente en este mes: no se inventa una cifra.", supuestos: SUPUESTOS_CONTRATO,
  };
}

// ── Valoraciones del Copiloto (GET /superadmin/copiloto/valoraciones) ──────────────────────────────────────────────────────────────────
const sinMotivos = { dato_incorrecto: 0, incompleta: 0, no_entendio: 0, otro: 0, sin_motivo: 0 };
const FILAS_VALORACIONES = [
  { vertical: "restaurantes", organizacionId: ORG_FARO.id, organizacion: ORG_FARO.nombre, utiles: 14, noUtiles: 3, motivos: { ...sinMotivos, dato_incorrecto: 2, incompleta: 1 } },
  { vertical: "restaurantes", organizacionId: ORG_MARY.id, organizacion: ORG_MARY.nombre, utiles: 5, noUtiles: 1, motivos: { ...sinMotivos, no_entendio: 1 } },
];

// ── Costo y margen (GET /superadmin/costos/resumen; apps/api/src/routes/superadmin-costos.ts) ──────────────────────────────────────────
// Sin tipo de cambio capturado: el costo en MXN y el margen son `null` con su razon; el costo en USD si se muestra. La Ermita no tiene plan.
const TOPE_LLM_MICRO_USD = 100_000_000;
function filaCosto(o: { id: string; nombre: string; slug: string }, plan: boolean, c: { llm: number; voz: number; whatsapp: number }, eventos: number) {
  const total = c.llm + c.voz + c.whatsapp;
  return {
    organizationId: o.id, nombre: o.nombre, slug: o.slug, vertical: "restaurantes", orgStatus: o.id === ORG_ERMITA.id ? "trial" : "active",
    planId: plan ? "plan-restaurantes" : null, planNombre: plan ? "Plan restaurantes" : null,
    costoMicroUsd: { ...c, telefonia: 0, otros: 0, total }, costoUsd: Math.round(total / 10_000) / 100, costoMxn: null,
    eventosTotal: eventos, eventosEstimados: Math.round(eventos / 3),
    ingresoMxn: plan ? 1598 : null, ingresoRazon: plan ? null : "sin_plan", margenMxn: null, margenPct: null,
    llmUsoPct: Math.round((c.llm / TOPE_LLM_MICRO_USD) * 10_000) / 100, consumo: [], alertas: [],
    riesgo: plan ? "bajo" : "desconocido",
  };
}
function costosResumen(mes: string) {
  // Orden de la API real: riesgo (desconocido antes que bajo) y luego mayor costo.
  const organizaciones = [
    filaCosto(ORG_ERMITA, false, { llm: 1_200_000, voz: 0, whatsapp: 0 }, 40),
    filaCosto(ORG_FARO, true, { llm: 9_800_000, voz: 900_000, whatsapp: 300_000 }, 310),
    filaCosto(ORG_MARY, true, { llm: 6_400_000, voz: 0, whatsapp: 200_000 }, 190),
  ];
  return {
    disponible: true,
    mes,
    tipoCambio: null,
    umbralMargenPct: 30,
    resumen: { organizaciones: 3, costoUsd: 18.8, costoMxn: null, ingresoMxn: 3196, organizacionesSinIngreso: 1, margenMxn: null, margenPct: null, enRiesgoAlto: 0, enRiesgoMedio: 0 },
    organizaciones,
    supuestos: [
      "El LLM sale de core.llm_usage_daily; voz, WhatsApp, telefonia, SMS, correo y storage salen de core.usage_cost_event. Ningun evento se cuenta dos veces.",
      "El ingreso es el esperado segun el plan asignado (base + asientos facturables x precio por asiento), no lo cobrado por Stripe.",
      "No hay tipo de cambio configurado: el costo en MXN y el margen no se calculan hasta capturar uno.",
      "Los costos de voz, WhatsApp y telefonia son estimados hasta conciliarlos con la factura del proveedor.",
    ],
  };
}

// ── Facturacion SaaS (GET /superadmin/facturacion/*; apps/api/src/routes/superadmin-facturacion.ts) ────────────────────────────────────
// Precio por asiento de restaurantes (SEAT_RESTAURANTES): 799 MXN, 1 incluido. Identificadores de Stripe obviamente ficticios.
const PRECIO_SEAT = 799;
function filaFacturacion(o: { id: string; nombre: string; slug: string }, f: { orgStatus: string; createdAt: string; billingStatus: string; seats: number; staffCount: number; stripe: string | null; currentPeriodEnd: string | null; ultimoEvento: string | null }) {
  const facturables = Math.max(f.staffCount - 1, 0);
  return {
    organizationId: o.id, vertical: "restaurantes", name: o.nombre, slug: o.slug, orgStatus: f.orgStatus, createdAt: f.createdAt,
    billingStatus: f.billingStatus, seats: f.seats, staffCount: f.staffCount,
    priceId: f.stripe ? "price_FICTICIOE2E799" : null,
    stripeCustomerId: f.stripe ? `cus_FICTICIOE2E${f.stripe}` : null,
    stripeSubscriptionId: f.stripe ? `sub_FICTICIOE2E${f.stripe}` : null,
    currentPeriodEnd: f.currentPeriodEnd, ultimoEventoAplicadoAt: f.ultimoEvento,
    precioConocido: true, seatLabel: "agente de voz", precioPorSeatMxn: PRECIO_SEAT, seatsFacturablesSegunReal: facturables,
    descuadreAsientos: f.seats - facturables,
    mrrMxn: f.billingStatus === "activa" ? f.seats * PRECIO_SEAT : null,
  };
}
function organizacionesFacturacion() {
  return [
    filaFacturacion(ORG_FARO, { orgStatus: "active", createdAt: "2026-03-10T15:00:00.000Z", billingStatus: "activa", seats: 3, staffCount: 4, stripe: "001", currentPeriodEnd: "2026-10-30T00:00:00.000Z", ultimoEvento: "2026-09-30T00:05:00.000Z" }),
    filaFacturacion(ORG_MARY, { orgStatus: "active", createdAt: "2026-05-14T15:00:00.000Z", billingStatus: "pago_pendiente", seats: 5, staffCount: 6, stripe: "002", currentPeriodEnd: "2026-10-14T00:00:00.000Z", ultimoEvento: "2026-09-29T12:10:00.000Z" }),
    filaFacturacion(ORG_ERMITA, { orgStatus: "trial", createdAt: "2026-09-02T15:00:00.000Z", billingStatus: "sin_suscripcion", seats: 0, staffCount: 2, stripe: null, currentPeriodEnd: null, ultimoEvento: null }),
  ];
}
const WEBHOOKS_RECIENTES = [
  { eventId: "evt_FICTICIOE2E003", processedAt: "2026-09-30T00:05:00.000Z" },
  { eventId: "evt_FICTICIOE2E002", processedAt: "2026-09-29T12:10:00.000Z" },
  { eventId: "evt_FICTICIOE2E001", processedAt: "2026-09-01T00:04:00.000Z" },
];
const BITACORA_WEBHOOKS = [
  { id: "wh-5", providerEventId: "evt_FICTICIOE2E003", eventType: "customer.subscription.updated", organizationId: ORG_FARO.id, organizationName: ORG_FARO.nombre, organizationSlug: ORG_FARO.slug, result: "procesado", reason: "aplicado", createdAt: "2026-09-30T00:05:00.000Z" },
  { id: "wh-4", providerEventId: "evt_FICTICIOE2E003", eventType: "customer.subscription.updated", organizationId: ORG_FARO.id, organizationName: ORG_FARO.nombre, organizationSlug: ORG_FARO.slug, result: "ignorado", reason: "duplicado", createdAt: "2026-09-30T00:05:30.000Z" },
  { id: "wh-3", providerEventId: "evt_FICTICIOE2E002", eventType: "invoice.payment_failed", organizationId: ORG_MARY.id, organizationName: ORG_MARY.nombre, organizationSlug: ORG_MARY.slug, result: "procesado", reason: "aplicado", createdAt: "2026-09-29T12:10:00.000Z" },
  { id: "wh-2", providerEventId: null, eventType: null, organizationId: null, organizationName: null, organizationSlug: null, result: "rechazado", reason: "firma_invalida", createdAt: "2026-09-15T08:00:00.000Z" },
  { id: "wh-1", providerEventId: "evt_FICTICIOE2E001", eventType: "checkout.session.completed", organizationId: ORG_FARO.id, organizationName: ORG_FARO.nombre, organizationSlug: ORG_FARO.slug, result: "procesado", reason: "aplicado", createdAt: "2026-09-01T00:04:00.000Z" },
].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** Entero de la query con default y piso; texto invalido -> default (la API real responde 400; aqui basta con no romper la pagina). */
function enteroQuery(q: URLSearchParams, nombre: string, def: number, min: number): number {
  const n = Number(q.get(nombre) ?? "");
  return q.get(nombre) !== null && Number.isInteger(n) && n >= min ? n : def;
}

// ── Impersonacion (GET /superadmin/impersonacion/sesiones y /bitacora): ninguna sesion activa (coincide con /impersonacion/activa) ──────
const INICIO_IMP = ms("2026-09-29T17:00:00.000Z");
const MOTIVO_IMP = "Revisar con la dueña por qué no le llegan los avisos de pedidos programados.";
const SESIONES_IMP = [
  { id: "imp-1", organizationId: ORG_MARY.id, reason: MOTIVO_IMP, actorEmail: SUPERADMIN_CORREO, startedAtMs: INICIO_IMP, expiresAtMs: INICIO_IMP + 15 * 60_000, activa: false, remainingMs: 0 },
];
const BITACORA_IMP = [
  { id: "impa-2", sessionId: "imp-1", eventType: "end", organizationId: ORG_MARY.id, actorEmail: SUPERADMIN_CORREO, reason: null, occurredAtMs: INICIO_IMP + 9 * 60_000, seq: 2, hash: "hash-ficticio-e2e-0002" },
  { id: "impa-1", sessionId: "imp-1", eventType: "start", organizationId: ORG_MARY.id, actorEmail: SUPERADMIN_CORREO, reason: MOTIVO_IMP, occurredAtMs: INICIO_IMP, seq: 1, hash: "hash-ficticio-e2e-0001" },
];

// ── Integraciones (GET /superadmin/integraciones): solo nombres de variables, jamas valores ──────────────────────────────────────────────
// Coherente con el resto de la API simulada: sin llave de LLM (la demo dice «sin agente») y sin llave de credenciales de Meta por organizacion.
const INTEGRACIONES = [
  { id: "database", nombre: "Base de datos (Supabase Postgres)", configurada: true, faltantes: [], habilita: "El motor Postgres completo. Sin esto la API no arranca." },
  { id: "whatsapp-meta", nombre: "WhatsApp / Meta", configurada: true, faltantes: [], habilita: "Verificación del webhook entrante de WhatsApp y envío saliente real vía Graph API." },
  { id: "whatsapp-credenciales-por-organizacion", nombre: "WhatsApp — credenciales de Meta por organización (llave de cifrado)", configurada: false, faltantes: ["WHATSAPP_CREDENTIALS_KEY"], habilita: "Varias apps de Meta a la vez, con sus credenciales cifradas en reposo. Opcional: sin la llave todo sigue con las credenciales de plataforma." },
  { id: "resend-correo", nombre: "Resend (correo transaccional)", configurada: true, faltantes: [], habilita: "Envío real de correo: drena el canal de correo de la cola de mensajería." },
  { id: "stripe", nombre: "Stripe (suscripción SaaS de Atiende)", configurada: true, faltantes: [], habilita: "Checkout y webhook de la suscripción SaaS de Atiende a sus organizaciones clientes." },
  { id: "llm-openrouter", nombre: "Proveedor LLM — OpenRouter (primario y único por defecto)", configurada: false, faltantes: ["OPENROUTER_API_KEY"], habilita: "Entra a la escalera del gateway de LLM. Sin llave, el Copiloto responde en modo sin IA y los agentes de WhatsApp no contestan." },
  { id: "sentry", nombre: "Sentry (alertas, opcional)", configurada: false, faltantes: ["SENTRY_DSN"], habilita: "Eventos de error a Sentry. Sin DSN queda apagado." },
  { id: "redis-ratelimit", nombre: "Rate limiting distribuido (Upstash Redis)", configurada: false, faltantes: ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"], habilita: "Límites de tasa compartidos entre instancias. Sin estas variables cada instancia cuenta en memoria." },
];

// ── Seguridad (GET /superadmin/mfa/estado y /superadmin/seguridad/bitacora) ────────────────────────────────────────────────────────────
const ACTOR_SUPERADMIN = { nombre: "Persona de Plataforma", correo: "p***@example.test" };
const EVENTOS_SEGURIDAD = [
  { id: "seg-4", seq: 4, area: "mfa", evento: "mfa_verified", actorUserId: SUPERADMIN_ID, actor: ACTOR_SUPERADMIN, targetUserId: SUPERADMIN_ID, organizationId: null, ocurrioEnMs: ms("2026-09-30T15:58:00.000Z") },
  { id: "seg-3", seq: 3, area: "mfa", evento: "mfa_failed", actorUserId: SUPERADMIN_ID, actor: ACTOR_SUPERADMIN, targetUserId: SUPERADMIN_ID, organizationId: null, ocurrioEnMs: ms("2026-09-30T15:57:00.000Z") },
  { id: "seg-2", seq: 2, area: "mfa", evento: "mfa_activated", actorUserId: SUPERADMIN_ID, actor: ACTOR_SUPERADMIN, targetUserId: SUPERADMIN_ID, organizationId: null, ocurrioEnMs: ms("2026-03-01T16:02:00.000Z") },
  { id: "seg-1", seq: 1, area: "mfa", evento: "mfa_enroll_started", actorUserId: SUPERADMIN_ID, actor: ACTOR_SUPERADMIN, targetUserId: SUPERADMIN_ID, organizationId: null, ocurrioEnMs: ms("2026-03-01T16:00:00.000Z") },
];

// ── Equipo de una organizacion (GET /superadmin/organizaciones/:id/invitaciones): correos ENMASCARADOS como la API real ─────────────────
const propiedadesNuevas = (p: Peticion) => p.estado.obtener<{ id: string; nombre: string; estado: string }[]>(`superadmin.propiedades.${p.params["orgId"]}`, () => []);
const segundosFactoresQuitados = (p: Peticion, param: string) => p.estado.obtener<string[]>(`superadmin.segundoFactorQuitado.${p.params[param]}`, () => []);
function equipoDe(orgId: string) {
  const ahora = Date.now();
  if (orgId === ORG_FARO.id) {
    const miembro = (rol: string, platformRole: string, propertyIds: string[] | null) => ({ userId: `restaurantes-${rol}`, correo: `${rol[0]}***@example.test`, rol, platformRole, propertyIds, altaEn: "2026-03-10T15:00:00.000Z", segundoFactorActivo: rol === "admin", esSuperadmin: false });
    return {
      vertical: "restaurantes",
      miembros: [miembro("owner", "owner", null), miembro("admin", "admin", null), miembro("staff", "member", null), miembro("repartidor", "member", [PROP.id])],
      invitaciones: [{ id: "inv-1", correo: "m***@example.test", rol: "staff", platformRole: "member", propertyIds: [PROP.id], creadaEn: new Date(ahora - DIA_MS).toISOString(), venceEn: new Date(ahora + 6 * DIA_MS).toISOString(), vencida: false }],
      sucursales: [{ id: PROP.id, nombre: PROP.nombre, estado: "active" }],
    };
  }
  const o = orgPorId(orgId);
  if (!o) return null;
  return {
    vertical: "restaurantes",
    miembros: [{ userId: `dueno-${o.slug}`, correo: "d***@example.test", rol: "owner", platformRole: "owner", propertyIds: null, altaEn: o.id === ORG_MARY.id ? "2026-05-14T15:00:00.000Z" : "2026-09-02T15:00:00.000Z" }],
    invitaciones: [],
    sucursales: [{ id: `${o.id.slice(0, 24)}5c000001`, nombre: "Sucursal Matriz", estado: "active" }],
  };
}

// ── Planes (GET /superadmin/planes y /planes/asignaciones; apps/api/src/routes/superadmin-planes.ts) ───────────────────────────────────
const CATALOGO_PLANES = { verticales: ["restaurantes"], metricas: ["llm_costo_micro_usd_mes", "minutos_voz_mes", "mensajes_mes", "sucursales", "asientos"], acciones: ["avisar", "cobrar", "pausar"] };
const PLANES = [
  { id: "plan-restaurantes", nombre: "Plan restaurantes", vertical: "restaurantes", precioBaseMxn: 1598, precioAsientoMxn: 199, asientosIncluidos: 5, activo: true, limites: [], organizaciones: 2, actualizadoEnMs: ms("2026-05-01T15:00:00.000Z") },
];
const ASIGNACIONES = [
  { id: "asig-1", organizationId: ORG_MARY.id, organizacion: ORG_MARY.nombre, planId: "plan-restaurantes", motivo: "Pasa del piloto al plan de restaurantes acordado con la dueña.", estado: "executed", creadoPor: SUPERADMIN_ID, creadoEnMs: ms("2026-05-20T16:00:00.000Z"), venceEnMs: ms("2026-05-20T16:15:00.000Z"), confirmadoPor: SUPERADMIN_ID, confirmadoEnMs: ms("2026-05-20T16:03:00.000Z"), resultado: null },
];

// ── Privacidad de plataforma (GET /superadmin/privacidad/*; apps/api/src/routes/superadmin-privacidad.ts) ─────────────────────────────
// Plazos de referencia de la API real: 20 dias para responder, 15 para ejecutar, "por vencer" a 5 dias. Las fechas de las solicitudes se
// calculan contra la hora de la peticion para que el plazo sea siempre el mismo; sin telefono, correo ni nombre del titular.
const PLAZOS = { respuestaDias: 20, ejecucionDias: 15, porVencerDias: 5 };
function solicitudesArco(ahora: number) {
  const fila = (org: { id: string; nombre: string }, id: string, derecho: string, canal: string, estado: string, abiertaHaceDias: number, abierta: boolean) => {
    const abiertaEnMs = ahora - abiertaHaceDias * DIA_MS;
    const vence = abiertaEnMs + PLAZOS.respuestaDias * DIA_MS;
    const restanteMs = vence - ahora;
    const dias = Math.trunc(restanteMs / DIA_MS) || 0;
    const plazo = !abierta
      ? { estado: "cerrada", diasRestantes: null, venceEnMs: null }
      : { estado: restanteMs < 0 ? "vencida" : restanteMs <= PLAZOS.porVencerDias * DIA_MS ? "por_vencer" : "en_plazo", diasRestantes: dias, venceEnMs: vence };
    return {
      organizacionId: org.id, organizacion: org.nombre, vertical: "restaurantes", id, referencia: id.replace(/-/g, "").slice(0, 8).toUpperCase(),
      derecho, canal, estado, estadoOriginal: estado, abiertaEnMs, respuestaVenceEnMs: vence, ejecucionVenceEnMs: null,
      resueltaEnMs: abierta ? null : abiertaEnMs + 6 * DIA_MS, abierta, plazo,
    };
  };
  return [
    fila(ORG_FARO, "a1c0e2e0-0000-4000-8000-000000000001", "acceso", "whatsapp", "abierta", 17, true),
    fila(ORG_MARY, "a2c0e2e0-0000-4000-8000-000000000002", "cancelacion", "correo", "en_proceso", 3, true),
    fila(ORG_FARO, "a3c0e2e0-0000-4000-8000-000000000003", "rectificacion", "whatsapp", "resuelta", 40, false),
  ];
}
const PURGAS = [
  { seq: 2, organizacionId: ORG_MARY.id, organizacion: ORG_MARY.nombre, claseDato: "restaurantes_whatsapp_conversaciones", estado: "bloqueada", retencionDias: 180, corteEnMs: ms("2026-04-02T06:00:00.000Z"), filasAfectadas: 0, filasAnonimizadas: 0, filasProtegidas: 0, motivoBloqueo: "Hay un bloqueo de purga activo sobre la organización.", ocurrioEnMs: ms("2026-09-29T06:00:00.000Z") },
  { seq: 1, organizacionId: ORG_FARO.id, organizacion: ORG_FARO.nombre, claseDato: "restaurantes_whatsapp_conversaciones", estado: "ok", retencionDias: 180, corteEnMs: ms("2026-04-02T06:00:00.000Z"), filasAfectadas: 42, filasAnonimizadas: 42, filasProtegidas: 3, motivoBloqueo: null, ocurrioEnMs: ms("2026-09-29T06:00:00.000Z") },
];

// ── Salud operativa (GET /superadmin/salud[/crons|/colas]): mismos crons que la consola; tiempos relativos a la peticion ─────────────────
const ERROR_PROMOVER = "timeout de la base al promover pedidos programados";
function cronsSalud(ahora: number) {
  const enMin = (min: number | null) => (min === null ? null : new Date(ahora + min * 60_000).toISOString());
  const latido = (cronName: string, haceMin: number, durMs: number, status: "ok" | "error", fallos: number, siguienteMin: number, esperadaHaceMin: number | null = null) => ({
    cronName,
    estado: status === "error" ? "error" : esperadaHaceMin !== null ? "vencido" : "ok",
    esperadaEn: enMin(esperadaHaceMin === null ? null : -esperadaHaceMin),
    siguienteEn: enMin(siguienteMin),
    heartbeat: {
      cronName,
      lastStartedAt: new Date(ahora - haceMin * 60_000 - durMs).toISOString(),
      lastFinishedAt: new Date(ahora - haceMin * 60_000).toISOString(),
      lastStatus: status,
      lastError: status === "error" ? ERROR_PROMOVER : null,
      lastDurationMs: durMs,
      consecutiveFailures: fallos,
    },
  });
  return [
    latido("/internal/restaurantes/cierres-dia", 6 * 60, 12_000, "ok", 0, 18 * 60),
    latido("/internal/restaurantes/promover-programados", 15, 900, "error", 2, 3),
    latido("/internal/restaurantes/email-dispatch", 52, 1_400, "ok", 0, 8, 37),
    latido("/internal/superadmin/resumen-diario", 3 * 60, 11_000, "ok", 0, 21 * 60),
  ];
}
function colasSalud(ahora: number) {
  return [
    { queueName: "whatsapp", pendingCount: 2, processingCount: 0, sentCount: 1240, failedCount: 3, deadCount: 0, oldestPendingSeconds: 90, lastSentAt: new Date(ahora - 2 * 60_000).toISOString() },
    { queueName: "email", pendingCount: 0, processingCount: 0, sentCount: 85, failedCount: 0, deadCount: 0, oldestPendingSeconds: null, lastSentAt: new Date(ahora - 5 * 60 * 60_000).toISOString() },
  ];
}

// ── Supresion (GET /superadmin/supresion): solo conteos por motivo y origen, sin valores ni hashes ──────────────────────────────────────
const GRUPOS_SUPRESION = [
  { tipo: "telefono", motivo: "baja", origen: "whatsapp", total: 7, ultimoEnMs: ms("2026-09-30T14:20:00.000Z") },
  { tipo: "correo", motivo: "rebote", origen: "resend", total: 2, ultimoEnMs: ms("2026-09-22T10:00:00.000Z") },
  { tipo: "telefono", motivo: "no_contactar", origen: "superadmin", total: 1, ultimoEnMs: ms("2026-08-15T18:30:00.000Z") },
];
function conteosPor(clave: "motivo" | "origen") {
  const m = new Map<string, number>();
  for (const g of GRUPOS_SUPRESION) m.set(g[clave], (m.get(g[clave]) ?? 0) + g.total);
  return [...m.entries()].map(([k, total]) => ({ clave: k, total })).sort((a, b) => b.total - a.total || a.clave.localeCompare(b.clave));
}

const mesQuery = (q: URLSearchParams): string => {
  const mes = q.get("mes") ?? "";
  return MES_RE.test(mes) ? mes : new Date().toISOString().slice(0, 7);
};

export const rutasSuperadminQa5: readonly Ruta[] = [
  // «Generar ahora» del parte diario: este entorno no tiene la tabla del resumen (la lista ya viene vacia), asi que responde el 503
  // honesto de la API real sin la migracion; la pantalla muestra su error y no finge que se genero algo.
  {
    metodo: "POST",
    patron: "/superadmin/resumen/generar",
    manejador: () => fallo(503, "El resumen diario automático todavía no está disponible en este entorno -- falta aplicar una migración pendiente."),
  },
  {
    metodo: "GET",
    patron: "/superadmin/authz-auditoria",
    manejador: (p) => {
      const limit = enteroQuery(p.query, "limit", 50, 1);
      const offset = enteroQuery(p.query, "offset", 0, 0);
      return { available: true, entries: DENEGACIONES.slice(offset, offset + limit), hasMore: offset + limit < DENEGACIONES.length };
    },
  },
  {
    metodo: "GET",
    patron: "/superadmin/contratos",
    manejador: (p) => {
      const orgId = p.query.get("organizationId");
      return { disponible: true, versiones: orgId === null || orgId === ORG_FARO.id ? [VERSION_FARO] : [] };
    },
  },
  {
    metodo: "GET",
    patron: "/superadmin/contratos/estimacion",
    manejador: (p) => {
      const orgId = p.query.get("organizationId") ?? "";
      if (!orgPorId(orgId)) return fallo(404, "La organización no existe.");
      const mes = mesQuery(p.query);
      const faro = orgId === ORG_FARO.id;
      return { disponible: true, mes, diasDelMes: diasDelMes(mes), organizationId: orgId, insumos: { sucursalesActivas: 1, minutosVoz: null, eventosVoz: 0 }, estimacion: faro ? estimacionFaro(mes) : estimacionSinContrato(mes) };
    },
  },
  {
    metodo: "GET",
    patron: "/superadmin/copiloto/valoraciones",
    manejador: (p) => ({
      disponible: true,
      dias: enteroQuery(p.query, "dias", 30, 1),
      total: { utiles: 19, noUtiles: 4, motivos: { ...sinMotivos, dato_incorrecto: 2, incompleta: 1, no_entendio: 1 } },
      filas: FILAS_VALORACIONES,
    }),
  },
  { metodo: "GET", patron: "/superadmin/costos/resumen", manejador: (p) => costosResumen(mesQuery(p.query)) },
  {
    metodo: "GET",
    patron: "/superadmin/facturacion/organizaciones",
    manejador: (p) => {
      const estado = p.query.get("estado");
      return { organizaciones: organizacionesFacturacion().filter((o) => estado === null || o.billingStatus === estado) };
    },
  },
  {
    metodo: "GET",
    patron: "/superadmin/facturacion/resumen",
    manejador: () => {
      const orgs = organizacionesFacturacion();
      return {
        totalOrganizaciones: orgs.length,
        conteoPorEstado: { sin_suscripcion: 1, activa: 1, pago_pendiente: 1, cancelada: 0 },
        morosos: 1,
        mrrMxn: 3 * PRECIO_SEAT,
        organizacionesActivasConPrecioDesconocido: 0,
        proximasRenovaciones: orgs.filter((o) => o.billingStatus === "activa" && o.currentPeriodEnd !== null),
        webhooks: { totalProcesados: WEBHOOKS_RECIENTES.length, ultimoProcesadoAt: WEBHOOKS_RECIENTES[0]!.processedAt },
      };
    },
  },
  {
    metodo: "GET",
    patron: "/superadmin/facturacion/webhooks-recientes",
    manejador: (p) => ({ eventos: WEBHOOKS_RECIENTES.slice(0, enteroQuery(p.query, "limit", 20, 1)), total: WEBHOOKS_RECIENTES.length }),
  },
  {
    metodo: "GET",
    patron: "/superadmin/facturacion/webhooks-bitacora",
    manejador: (p) => {
      const result = p.query.get("result");
      const orgId = p.query.get("organizationId");
      const eventType = p.query.get("eventType");
      const filas = BITACORA_WEBHOOKS.filter((f) => (result === null || f.result === result) && (orgId === null || f.organizationId === orgId) && (eventType === null || f.eventType === eventType));
      const limit = enteroQuery(p.query, "limit", 20, 1);
      const offset = enteroQuery(p.query, "offset", 0, 0);
      return { disponible: true, rows: filas.slice(offset, offset + limit), total: filas.length };
    },
  },
  { metodo: "GET", patron: "/superadmin/impersonacion/sesiones", manejador: () => ({ available: true, sessions: SESIONES_IMP }) },
  { metodo: "GET", patron: "/superadmin/impersonacion/bitacora", manejador: () => ({ available: true, entries: BITACORA_IMP }) },
  { metodo: "GET", patron: "/superadmin/integraciones", manejador: () => ({ integraciones: INTEGRACIONES }) },
  { metodo: "GET", patron: "/superadmin/mfa/estado", manejador: () => ({ disponible: true, obligatoria: true, inscrito: true, pendiente: false, bloqueadoHastaMs: null }) },
  {
    metodo: "GET",
    patron: "/superadmin/seguridad/bitacora",
    manejador: (p) => ({ disponible: true, eventos: EVENTOS_SEGURIDAD.slice(0, enteroQuery(p.query, "limit", 50, 1)) }),
  },
  {
    metodo: "GET",
    patron: "/superadmin/organizaciones/:orgId/invitaciones",
    manejador: (p) => {
      const equipo = equipoDe(String(p.params["orgId"]));
      const quitados = segundosFactoresQuitados(p, "orgId");
      return equipo ? { disponible: true, mensaje: null, ...equipo, miembros: equipo.miembros.map((m) => (quitados.includes(m.userId) ? { ...m, segundoFactorActivo: false } : m)), sucursales: [...equipo.sucursales, ...propiedadesNuevas(p)] } : fallo(404, "Organización no encontrada.");
    },
  },
  // Salida de emergencia del segundo factor (migracion 0117).
  {
    metodo: "POST",
    patron: "/superadmin/organizaciones/:organizationId/miembros/:userId/quitar-segundo-factor",
    manejador: (p) => {
      const c = (p.cuerpo ?? {}) as { motivo?: string };
      if ((c.motivo ?? "").trim().length < 20) return conStatus(400, { code: "validation_error", message: "motivo obligatorio (mínimo 20 caracteres)." });
      segundosFactoresQuitados(p, "organizationId").push(String(p.params["userId"]));
      return { ok: true, userId: p.params["userId"] };
    },
  },
  // Alta asistida de sucursal (apps/api/src/routes/alta-sucursal.ts): nace inactiva.
  {
    metodo: "POST",
    patron: "/superadmin/organizaciones/:organizationId/propiedades",
    manejador: (p) => {
      const c = (p.cuerpo ?? {}) as { nombre?: string; motivo?: string };
      if ((c.motivo ?? "").trim().length < 20) return conStatus(400, { code: "validation_error", message: "motivo obligatorio (20 a 500 caracteres)." });
      const nuevas = p.estado.obtener<{ id: string; nombre: string; estado: string }[]>(`superadmin.propiedades.${p.params["organizationId"]}`, () => []);
      const id = `00000000-0000-4000-9000-${String(nuevas.length + 1).padStart(12, "0")}`;
      nuevas.push({ id, nombre: String(c.nombre ?? "").trim(), estado: "inactive" });
      return conStatus(201, { propertyId: id, slug: null, status: "inactive" });
    },
  },
  // Sin WHATSAPP_CREDENTIALS_KEY en este entorno (ver /superadmin/integraciones): aviso honesto y sin controles, igual que la API real.
  {
    metodo: "GET",
    patron: "/superadmin/organizaciones/:orgId/whatsapp-meta",
    manejador: () => ({ disponible: false, motivo: "sin_llave", mensaje: "Las credenciales de Meta por organización no están activas en este despliegue: falta configurar WHATSAPP_CREDENTIALS_KEY en la API.", credenciales: [], numeros: [] }),
  },
  // Los textos son los del catalogo real; sin llave no hay estado en Meta (igual que la API).
  {
    metodo: "GET",
    patron: "/superadmin/organizaciones/:orgId/whatsapp-meta/plantillas",
    manejador: () => ({
      estado: "sin_llave",
      cuentas: [],
      plantillas: PLANTILLAS_META.map((p) => ({
        nombre: p.nombre, categoria: p.categoria, titulo: p.categoria === "AUTHENTICATION" ? "Código de acceso" : p.encabezado, cuando: p.cuando,
        vistaPrevia: vistaPrevia(p), variables: p.variables, cuerpoMeta: cuerpoCreacionMeta(p), activaEnAtiende: false, enMeta: [],
      })),
    }),
  },
  { metodo: "GET", patron: "/superadmin/planes", manejador: () => ({ disponible: true, catalogo: CATALOGO_PLANES, planes: PLANES }) },
  { metodo: "GET", patron: "/superadmin/planes/asignaciones", manejador: () => ({ disponible: true, asignaciones: ASIGNACIONES }) },
  {
    metodo: "GET",
    patron: "/superadmin/privacidad/resumen",
    manejador: () => {
      const abiertas = solicitudesArco(Date.now()).filter((s) => s.abierta);
      const fila = (o: { id: string; nombre: string }, aviso: number | null, aceptaciones: number, bloqueos: number) => {
        const purga = PURGAS.find((x) => x.organizacionId === o.id) ?? null;
        return {
          organizacionId: o.id, organizacion: o.nombre, vertical: "restaurantes",
          arcoAbiertas: abiertas.filter((s) => s.organizacionId === o.id).length,
          arcoVencidas: abiertas.filter((s) => s.organizacionId === o.id && s.plazo.estado === "vencida").length,
          avisoVersion: aviso, avisoAceptaciones: aceptaciones, bloqueosActivos: bloqueos,
          ultimaPurgaEnMs: purga?.ocurrioEnMs ?? null, ultimaPurgaEstado: purga?.estado ?? null,
        };
      };
      return { disponible: true, plazos: PLAZOS, total: 3, organizaciones: [fila(ORG_FARO, 2, 37, 0), fila(ORG_MARY, 1, 12, 1), fila(ORG_ERMITA, null, 0, 0)] };
    },
  },
  {
    metodo: "GET",
    patron: "/superadmin/privacidad/arco",
    manejador: (p) => {
      const bandera = (k: string) => ["1", "true"].includes(p.query.get(k) ?? "");
      const soloVencidas = bandera("vencidas");
      const soloAbiertas = bandera("abiertas") || soloVencidas;
      const filas = solicitudesArco(Date.now()).filter((s) => (!soloAbiertas || s.abierta) && (!soloVencidas || s.plazo.estado === "vencida"));
      const limite = enteroQuery(p.query, "limite", 50, 1);
      const desde = enteroQuery(p.query, "desde", 0, 0);
      return { disponible: true, plazos: PLAZOS, total: filas.length, solicitudes: filas.slice(desde, desde + limite) };
    },
  },
  {
    metodo: "GET",
    patron: "/superadmin/privacidad/purgas",
    manejador: (p) => ({ disponible: true, purgas: PURGAS.slice(0, enteroQuery(p.query, "limite", 50, 1)), siguienteAntesDeSeq: null }),
  },
  // P&L: sus formulas (packages/billing/src/pyl.ts) no se replican en la API simulada; se responde la variante "no disponible" de la API real.
  {
    metodo: "GET",
    patron: "/superadmin/pyl",
    manejador: (p) => ({ disponible: false, mes: mesQuery(p.query), mensaje: "El P&L por vertical y cliente todavía no está disponible en este despliegue (falta aplicar la migración 0030_superadmin_cfo_dashboard)." }),
  },
  {
    metodo: "GET",
    patron: "/superadmin/salud",
    manejador: () => {
      const ahora = Date.now();
      const crons = cronsSalud(ahora);
      const colas = colasSalud(ahora);
      return {
        alertas: [{ severidad: "critica", titulo: "Cron con error: /internal/restaurantes/promover-programados", detalle: ERROR_PROMOVER, href: "/superadmin/salud/crons" }, { severidad: "alta", titulo: "Cron vencido: /internal/restaurantes/email-dispatch", detalle: "Sin latido en 52 min.", href: "/superadmin/salud/crons" }],
        resumen: {
          crons: { total: crons.length, ok: crons.filter((c) => c.estado === "ok").length, vencido: crons.filter((c) => c.estado === "vencido").length, sinLatido: 0, error: crons.filter((c) => c.estado === "error").length },
          colas: { total: colas.length, muertos: colas.reduce((s, c) => s + c.deadCount, 0), pendientes: colas.reduce((s, c) => s + c.pendingCount, 0) },
        },
      };
    },
  },
  { metodo: "GET", patron: "/superadmin/salud/crons", manejador: () => ({ crons: cronsSalud(Date.now()), ahora: new Date().toISOString() }) },
  { metodo: "GET", patron: "/superadmin/salud/mensajes-muertos", manejador: () => ({ disponible: true, hayMas: false, mensajes: [] }) },
  { metodo: "GET", patron: "/superadmin/salud/colas", manejador: () => ({ colas: colasSalud(Date.now()) }) },
  {
    metodo: "GET",
    patron: "/superadmin/supresion",
    manejador: () => ({ disponible: true, total: GRUPOS_SUPRESION.reduce((s, g) => s + g.total, 0), porMotivo: conteosPor("motivo"), porOrigen: conteosPor("origen"), grupos: GRUPOS_SUPRESION }),
  },
  // Widget publico de demo (apps/api/src/routes/verticals/restaurantes/demo-widget.ts): la API simulada no tiene proveedor LLM, asi que la
  // demo de Taqueria El Faro se declara "sin agente" (nunca respuestas inventadas); las otras cuentas no son demo y un slug ajeno es 404.
  {
    metodo: "GET",
    patron: "/v1/restaurantes/demo/:slug/estado",
    publica: true,
    manejador: (p) => {
      const slug = String(p.params["slug"]);
      const org = ORGS.find((o) => o.slug === slug);
      if (!org) return fallo(404, "Restaurante no encontrado.");
      const limites = { mensajes_por_sesion: 40, caracteres_por_mensaje: 600 };
      if (org.id !== ORG_FARO.id) {
        return { disponible: false, motivo: "no_es_demo", mensaje: "Esta demostración no está disponible.", restaurante: null, sucursales: [], sucursal_predeterminada: null, limites };
      }
      return {
        disponible: false,
        motivo: "sin_agente",
        mensaje: "La demostración no está disponible por ahora. Inténtalo más tarde.",
        restaurante: { slug: org.slug, nombre: org.nombre },
        sucursales: [{ slug: "centro", nombre: PROP.nombre }],
        sucursal_predeterminada: null,
        limites,
      };
    },
  },
];
