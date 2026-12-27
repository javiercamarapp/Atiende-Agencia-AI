// Fixtures del back office de plataforma (/superadmin/*). Solo la persona `plataforma-superadmin` ve estas rutas.
// La plataforma solo opera restaurantes: tres cuentas sinteticas (la de las personas de prueba y dos mas).
import { SWITCHABLE_AGENT_ROLES, SWITCHABLE_CRONS } from "../../../../api/src/platform-switches.ts";
import { fallo } from "../respuestas.ts";
import { orgDe } from "../personas.ts";
import type { Ruta } from "../tipos.ts";

interface CuentaMock {
  readonly id: string;
  readonly nombre: string;
  readonly slug: string;
  readonly status: "trial" | "active" | "suspended";
  readonly createdAt: string;
  readonly staffCount: number;
}

const CUENTAS: readonly CuentaMock[] = [
  { ...orgDe("restaurantes"), status: "active", createdAt: "2026-03-10T15:00:00.000Z", staffCount: 4 },
  { id: "00000000-0000-4000-8000-00000000c002", nombre: "Cocina Economica Dona Mary", slug: "cocina-dona-mary", status: "active", createdAt: "2026-05-14T15:00:00.000Z", staffCount: 6 },
  { id: "00000000-0000-4000-8000-00000000c003", nombre: "Pizzeria La Ermita", slug: "pizzeria-la-ermita", status: "trial", createdAt: "2026-09-02T15:00:00.000Z", staffCount: 2 },
];

function organizaciones() {
  return CUENTAS.map((c) => ({ id: c.id, vertical: "restaurantes", name: c.nombre, slug: c.slug, status: c.status, createdAt: c.createdAt, staffCount: c.staffCount }));
}

// Consola de superadmin (SA-L-05/SA-L-06): misma forma que apps/api/src/routes/superadmin-consola.ts. Solo existe en la API
// simulada de e2e; en produccion la respuesta sale de las funciones core.get_consola_*_for_superadmin.
const HOY_CONSOLA = "2026-09-30";
function diasConsola(): string[] {
  const out: string[] = [];
  for (let i = 13; i >= 0; i--) out.push(new Date(Date.UTC(2026, 8, 30 - i)).toISOString().slice(0, 10));
  return out;
}
function resumenConsola() {
  const dias = diasConsola();
  const serie = dias.map((dia, i) => ({ dia, cantidad: 6 + (i % 4) }));
  const total = serie.reduce((a, x) => a + x.cantidad, 0);
  return {
    disponible: true,
    generadoEn: "2026-09-30T18:00:00.000Z",
    hoy: HOY_CONSOLA,
    organizaciones: { valor: { total: CUENTAS.length, demo: 1, porVertical: [{ vertical: "restaurantes", total: CUENTAS.length, demo: 1 }] } },
    gastoIa: {
      valor: {
        totalUsd: 41.82, llmUsd: 36.1, otrosUsd: 5.72,
        porCategoria: [{ categoria: "voz", usd: 3.9 }, { categoria: "whatsapp", usd: 1.82 }],
        serie14d: { valor: dias.map((dia, i) => ({ dia, usd: 1.5 + i * 0.1 })) },
        delta7d: { valor: { actualUsd: 14.7, previoUsd: 12.6, deltaUsd: 2.1, pct: 16.67 } },
      },
    },
    tokens: { valor: { total: 5_400_000, entrada: 4_100_000, salida: 1_300_000 } },
    operaciones: {
      valor: { total, porVertical: [{ vertical: "restaurantes", total, serie14d: serie }], serie14d: serie, verticalesSinFuente: [] },
    },
    vozMinutos: { valor: 318.5 },
    sucursales: { valor: 5 },
    usuarios: { valor: { total: 13, staff: 12, superadmins: 1 } },
    conversacionesWa: { valor: { total: 120, porVertical: [{ vertical: "restaurantes", total: 120 }] } },
    resueltasSinHumano: { valor: { dia: HOY_CONSOLA, resueltas: 18, total: 24, porcentaje: 75, nota: "medido solo en restaurantes" } },
    mrr: { valor: { totalMxn: 48_900, organizacionesConPrecio: 2, organizacionesSinPrecio: 1 } },
    politicaMrr: { requiereStepUp: false, recursoBitacora: "resumen_mrr", desglosePorCliente: false },
  };
}

/** Relativo a la peticion: una fecha fija haria leer «hace 88 días» en una tarea que corre cada cinco minutos. */
const haceMin = (min: number): string => new Date(Date.now() - min * 60_000).toISOString();

function agentesConsola() {
  return {
    disponible: true,
    hoy: HOY_CONSOLA,
    agentes: {
      valor: [
        { vertical: "restaurantes", role: "restaurantes:whatsapp_agent", historico: { llamadas: 1840, costoUsd: 21.4, fallbacks: 12 }, ultimos30Dias: { llamadas: 610, costoUsd: 7.2, fallbacks: 3 } },
        { vertical: "restaurantes", role: "restaurantes:data_chat", historico: { llamadas: 420, costoUsd: 4.1, fallbacks: 30 }, ultimos30Dias: { llamadas: 150, costoUsd: 0.61, fallbacks: 30 } },
      ],
    },
    ultimaCorrida: {
      valor: [
        { cron: "/internal/restaurantes/cierres-dia", vertical: "restaurantes", nombre: "Cierre del día", estado: "ok", terminoEn: haceMin(6 * 60), duracionMs: 12_000, fallosConsecutivos: 0, tareas: "no medido" },
        { cron: "/internal/restaurantes/promover-programados", vertical: "restaurantes", nombre: "Promoción de pedidos programados", estado: "error", terminoEn: haceMin(15), duracionMs: 900, fallosConsecutivos: 2, tareas: "no medido" },
        { cron: "/internal/superadmin/resumen-diario", vertical: "plataforma", nombre: "Parte diario", estado: "ok", terminoEn: haceMin(3 * 60), duracionMs: 11_000, fallosConsecutivos: 0, tareas: "no medido" },
      ],
    },
    notas: ["«tareas x/y» no se mide: el latido de cron no registra tareas; la bitácora de corridas real es SA-L-07."],
  };
}

// Fichas de agente (SA-L-09) y Model Ops (SA-L-10): misma forma que apps/api/src/routes/superadmin-agentes-fichas.ts. Solo existe en la
// API simulada de e2e; en produccion sale de las funciones core.get_fichas_*_for_superadmin (0049) y de core.llm_usage_daily.
function serieFicha(): Array<{ dia: string; llamadas: number; costoUsd: number }> {
  return Array.from({ length: 7 }, (_, i) => ({ dia: new Date(Date.UTC(2026, 8, 24 + i)).toISOString().slice(0, 10), llamadas: 3 + i * 2, costoUsd: Math.round((0.05 + i * 0.02) * 100) / 100 }));
}
function fichaBase(ficha: string, nombre: string, roles: string[], llamadas: number, totalUsd: number) {
  return {
    disponible: true,
    ficha,
    nombre,
    nombreConfirmado: false,
    generadoEn: "2026-09-30T18:00:00.000Z",
    hoy: HOY_CONSOLA,
    roles,
    gastado: { valor: { totalUsd, llmUsd: totalUsd, vozUsd: null } },
    llamadas: { valor: llamadas },
    fallbacks: { valor: { total: Math.round(llamadas / 50), tasaPct: 2 } },
    costoPorModelo: {
      valor: [
        { proveedor: "openai", modelo: "openai/gpt-6-luna", llamadas: Math.round(llamadas * 0.2), fallbacks: 1, costoUsd: Math.round(totalUsd * 0.1 * 100) / 100, tokensEntrada: 52_000, tokensSalida: 14_000 },
        { proveedor: "deepinfra", modelo: "deepseek/deepseek-v4.1-flash", llamadas: Math.round(llamadas * 0.05), fallbacks: 0, costoUsd: Math.round(totalUsd * 0.02 * 100) / 100, tokensEntrada: 9_000, tokensSalida: 3_000 },
      ],
    },
    serie7d: { valor: serieFicha() },
  };
}
function fichaWhatsapp() {
  return {
    ...fichaBase("whatsapp", "Agente de WhatsApp y voz", ["restaurantes:whatsapp_agent", "restaurantes:whatsapp_agent_escalated"], 1840, 21.4),
    gastado: { valor: { totalUsd: 25.3, llmUsd: 21.4, vozUsd: 3.9 } },
    conversaciones: { valor: 120 },
    minutosVoz: { valor: 318.5 },
    escalamiento: { valor: { escaladas: 96, total: 1840, tasaPct: 5.2 } },
    porVertical: {
      valor: [{ vertical: "restaurantes", llamadas: 1840, costoLlmUsd: 21.4, escaladas: 96, conversaciones: { valor: 120 }, minutosVoz: { valor: 318.5 }, costoVozUsd: { valor: 3.9 } }],
    },
  };
}
function modelOps() {
  const escalera = (modelos: string[]) => modelos.map((modelo, i) => ({ orden: i + 1, modelo, razonamiento: "low", proveedores: i === 0 ? ["openai", "azure"] : ["deepinfra", "together"] }));
  const rol = (role: string, llamadas: number, costo: number, fallback: number | null) => ({
    role,
    vertical: role.slice(0, role.indexOf(":")),
    modelo: "openai/gpt-6-luna",
    proveedores: ["openai", "azure"],
    escalera: escalera(["openai/gpt-6-luna", "deepseek/deepseek-v4.1-flash"]),
    carril: llamadas > 0 ? { valor: ["interactive"] } : { valor: null },
    llamadas30d: { valor: llamadas },
    costo30dUsd: { valor: costo },
    tasaFallbackPct: fallback === null ? { valor: null, codigo: "sin_llamadas", razon: "Sin llamadas en el periodo: no hay base para calcular la tasa." } : { valor: fallback },
    circuitBreaker: { valor: null, codigo: "breaker_no_legible", razon: "No legible: el circuit breaker vive en memoria de cada instancia (o en Upstash) y este endpoint no lo consulta." },
  });
  return {
    disponible: true,
    generadoEn: "2026-09-30T18:00:00.000Z",
    hoy: HOY_CONSOLA,
    desde: "2026-09-01",
    fichas: [rol("restaurantes:whatsapp_agent", 610, 7.2, 2.1), rol("restaurantes:data_chat", 150, 0.61, 20), rol("restaurantes:transcripcion", 0, 0, null)],
    porAgente: { valor: [{ role: "restaurantes:whatsapp_agent", costoUsd: 7.2 }, { role: "restaurantes:data_chat", costoUsd: 0.61 }] },
    porModelo: { valor: [{ modelo: "openai/gpt-6-luna", costoUsd: 5.8 }, { modelo: "deepseek/deepseek-v4.1-flash", costoUsd: 2.01 }] },
    notas: ["Esta pantalla no versiona prompts ni cambia modelos: el modelo de cada rol se cambia con LLM_MODELS_JSON (ver docs/LLM-GATEWAY.md) y se despliega como configuración."],
  };
}

const AGENTES_PANEL = [
  { id: "restaurantes:whatsapp_agent", nombre: "Agente de WhatsApp de restaurantes", vertical: "restaurantes", canal: "whatsapp", disparador: "Mensaje entrante de un comensal", estado: "vivo", modelo: "deepseek/deepseek-v4.1-flash", ultimaCorrida: { en: "2026-09-30T17:20:00.000Z", estado: "ok" }, exito30d: { corridas: 3, ok: 2, porcentaje: 66.7 }, costo30dUsd: 0.02, llamadas30d: 2, presupuestoDiaUsd: null, insumos: "fuera de alcance" },
];

const CORRIDAS_AGENTES = [
  { id: "run-1", agente: "restaurantes:whatsapp_agent", vertical: "restaurantes", organizationId: null, disparo: "whatsapp", estado: "ok", tareasHechas: null, tareasTotal: null, costoUsd: null, error: null, iniciadoEn: "2026-09-30T17:20:00.000Z", terminadoEn: "2026-09-30T17:20:02.000Z", duracionMs: 2000 },
  { id: "run-2", agente: "/internal/restaurantes/promover-programados", vertical: "restaurantes", organizationId: null, disparo: "cron", estado: "fallo", tareasHechas: null, tareasTotal: null, costoUsd: null, error: "timeout de la base al promover pedidos programados", iniciadoEn: "2026-09-30T17:45:00.000Z", terminadoEn: "2026-09-30T17:45:01.000Z", duracionMs: 900 },
];


// Organizaciones / Clientes y Ficha 360 (SA-L-20 / SA-07): misma forma que apps/api/src/routes/superadmin-organizaciones-ficha.ts. Solo existe en la
// API simulada de e2e; en produccion sale de las funciones core.get_orgs_metricas_for_superadmin / get_org_ficha_for_superadmin.
const campoOrg = <T,>(valor: T) => ({ valor, razon: null });
const sinDatoOrg = (razon: string) => ({ valor: null, razon });

/** Sin logos: la API simulada no sirve imágenes y un logo que no carga cae al monograma. */
const CARAS = [
  { sucursales: { total: 3, logos: [] }, pideMano: null },
  { sucursales: { total: 7, logos: [] }, pideMano: "pago_pendiente" },
  { sucursales: { total: 1, logos: [] }, pideMano: "sin_plan" },
] as const;

function filasResumenOrg() {
  return organizaciones().map((o, i) => ({
    id: o.id, nombre: o.name, slug: o.slug, vertical: o.vertical, estado: o.status, creadaEn: o.createdAt, staff: o.staffCount,
    plan: i < 2 ? campoOrg({ id: "plan-restaurantes", nombre: "Plan restaurantes" }) : sinDatoOrg("Sin plan asignado: no hay ingreso esperado contra el cual calcular el margen."),
    ...CARAS[i],
    operaciones30d: campoOrg(140 - i * 45),
    costoIa30dUsd: campoOrg(Math.round((12 - i * 3.4) * 100) / 100),
    onboarding: campoOrg({ hechos: 6 - i * 2, total: 6, noMedibles: 0 }),
  }));
}

function fichaOrg(id: string) {
  const o = organizaciones().find((x) => x.id === id);
  if (!o) return null;
  return {
    disponible: true, mensaje: null, mes: "2026-09", ventanaDias: 30,
    organizacion: { id: o.id, nombre: o.name, slug: o.slug, vertical: o.vertical, estado: o.status, creadaEn: o.createdAt },
    sucursales: CARAS[CUENTAS.findIndex((x) => x.id === id)]?.sucursales,
    uso: { operaciones30d: campoOrg(52), conversaciones30d: campoOrg(130), minutosVoz30d: campoOrg(8.5) },
    costo: { llm30dUsd: campoOrg(9.8), eventos30dUsd: campoOrg(1.2), costoPorEventoUsd: campoOrg(0.4) },
    membresias: { porRol: [{ rol: "owner / staff", cantidad: 1 }, { rol: "member / staff", cantidad: 3 }], ultimosAccesos: campoOrg([{ rol: "member", ultimoAcceso: "2026-09-30T16:00:00.000Z" }]) },
    errores: {
      outboxMuerto: campoOrg(0),
      denegaciones30d: { valor: 0, razon: null, ultimas: [] },
      crons: sinDatoOrg("Sin fuente por organización: los crons se miden para toda la plataforma (ver Salud operativa)."),
    },
    facturacion: { plan: { id: "plan-restaurantes", nombre: "Plan restaurantes" }, cobro: { estado: "activa", periodoHasta: "2026-10-30T00:00:00.000Z", asientos: 3 }, contrato: { contractId: "contrato-1", version: 1 } },
    onboarding: [
      { paso: "staff_invitado", titulo: "Staff invitado", estado: "hecho", razon: null, razonTexto: null },
      { paso: "primera_operacion", titulo: "Primera operación real", estado: "hecho", razon: null, razonTexto: null },
      { paso: "plan_asignado", titulo: "Plan asignado", estado: "pendiente", razon: null, razonTexto: null },
    ],
  };
}

// Consumo de IA (SA-L-22): misma forma que apps/api/src/routes/superadmin-llm-usage.ts (gasto-api/*). Solo existe en la API simulada de e2e.
const RANGO_GASTO = { from: "2026-09-01", to: HOY_CONSOLA };
function consumoIa() {
  const cero = { costMicroUsd: 0, callCount: 0, fallbackCallCount: 0 };
  return {
    hoy: HOY_CONSOLA,
    desde: "2026-09-01",
    disponible: true,
    roles: [
      { role: "restaurantes:data_chat", grupo: "restaurantes", hoy: { costMicroUsd: 4200, callCount: 12, fallbackCallCount: 3 }, ventana: { costMicroUsd: 61000, callCount: 150, fallbackCallCount: 30 }, techoTurnosDia: 400, maxTurnosOrganizacionHoy: 12, pctTecho: 3 },
      { role: "restaurantes:whatsapp_agent", grupo: "restaurantes", hoy: { costMicroUsd: 1900, callCount: 8, fallbackCallCount: 0 }, ventana: { costMicroUsd: 72000, callCount: 610, fallbackCallCount: 4 }, techoTurnosDia: null, maxTurnosOrganizacionHoy: 8, pctTecho: null },
      { role: "restaurantes:transcripcion", grupo: "restaurantes", hoy: cero, ventana: cero, techoTurnosDia: null, maxTurnosOrganizacionHoy: 0, pctTecho: null },
    ],
    insights: [
      { codigo: "rol_con_fallbacks", severidad: "atencion", titulo: "El rol restaurantes:data_chat cae a su modelo de respaldo 20 % de las veces", detalle: "30 de 150 llamadas usaron respaldo en la ventana (umbral 10 %).", role: "restaurantes:data_chat" },
      { codigo: "rol_sin_techo", severidad: "info", titulo: "El rol restaurantes:whatsapp_agent no tiene techo diario", detalle: "610 llamadas y US$0.0720 en la ventana sin un tope de turnos por día; solo lo acotan el presupuesto del gateway y el tope mensual.", role: "restaurantes:whatsapp_agent" },
    ],
  };
}

/** Gasto de IA por cuenta (GET /superadmin/gasto-api/organizaciones): la ultima cuenta no registra uso en el rango. */
function gastoApiOrganizaciones() {
  return CUENTAS.slice(0, 2).map((c, i) => ({ organizationId: c.id, organizationName: c.nombre, organizationSlug: c.slug, vertical: "restaurantes", tokensIn: 1200 * (i + 1), tokensOut: 400 * (i + 1), costMicroUsd: 1_500_000 * (i + 1), callCount: 40 * (i + 1), monthlyCapMicroUsd: 100_000_000, alertThresholdPct: 80, spendThisMonthMicroUsd: 1_500_000 * (i + 1), pctTopeUsado: 1.5 * (i + 1) }));
}

export const rutasSuperadmin: readonly Ruta[] = [
  { metodo: "GET", patron: "/superadmin/impersonacion/activa", manejador: () => ({ available: true, session: null }) },
  // Parte diario (/superadmin/parte-diario): sin resumenes generados todavia; la pagina pinta su vacio honesto.
  { metodo: "GET", patron: "/superadmin/resumen", manejador: () => ({ disponible: true, resumenes: [] }) },
  { metodo: "GET", patron: "/superadmin/consola/resumen", manejador: () => resumenConsola() },
  { metodo: "GET", patron: "/superadmin/gasto-api/consumo-ia", manejador: () => consumoIa() },
  { metodo: "GET", patron: "/superadmin/gasto-api/resumen", manejador: () => ({ range: RANGO_GASTO, usage: { tokensIn: 21_000, tokensOut: 7_000, costMicroUsd: 31_500_000, callCount: 840, fallbackCallCount: 38 }, platformBudget: { monthlyCapMicroUsd: 1_000_000_000, alertThresholdPct: 80, spendThisMonthMicroUsd: 31_500_000 } }) },
  { metodo: "GET", patron: "/superadmin/gasto-api/organizaciones", manejador: () => ({ range: RANGO_GASTO, organizaciones: gastoApiOrganizaciones() }) },
  { metodo: "GET", patron: "/superadmin/gasto-api/desglose", manejador: () => ({ range: RANGO_GASTO, desglose: [{ vertical: "restaurantes", providerId: "openrouter:deepseek", model: "deepseek/deepseek-v4.1-flash", tokensIn: 12_000, tokensOut: 4_000, costMicroUsd: 9_000_000, callCount: 500 }] }) },
  { metodo: "GET", patron: "/superadmin/gasto-api/por-rol", manejador: () => ({ range: RANGO_GASTO, disponible: true, filas: [] }) },
  { metodo: "GET", patron: "/superadmin/consola/agentes-actividad", manejador: () => agentesConsola() },
  { metodo: "GET", patron: "/superadmin/organizations", manejador: () => ({ organizations: organizaciones() }) },
  { metodo: "GET", patron: "/superadmin/organizaciones/resumen", manejador: () => ({ disponible: true, mensaje: null, ventanaDias: 30, organizaciones: filasResumenOrg() }) },
  { metodo: "GET", patron: "/superadmin/organizaciones/margen", manejador: () => ({
      disponible: true, mes: "2026-09", mensaje: null,
      margenes: Object.fromEntries(organizaciones().map((o, i) => [o.id, i % 2 === 0 ? campoOrg({ mxn: 1498 - i * 100, pct: 93.7 - i, ingresoMxn: 1598 }) : sinDatoOrg("Sin plan asignado: no hay ingreso esperado contra el cual calcular el margen.")])),
    }) },
  { metodo: "GET", patron: "/superadmin/organizaciones/acciones", manejador: () => ({ disponible: true, acciones: [] }) },
  { metodo: "GET", patron: "/superadmin/organizaciones/:id/ficha", manejador: (p) => fichaOrg(String(p.params["id"])) ?? fallo(404, "Organización no encontrada.") },
  { metodo: "GET", patron: "/superadmin/agentes", manejador: (p) => {
      const sw = p.estado.obtener("sa.interruptores", () => [] as Array<Record<string, unknown>>);
      return {
        disponible: true,
        generadoEn: "2026-09-30T18:00:00.000Z",
        hoy: HOY_CONSOLA,
        interruptoresDisponible: true,
        agentes: AGENTES_PANEL.map((a) => {
          const fila = sw.find((x) => x.scope === "agente" && x.target === a.id);
          return { ...a, interruptor: fila ? { bloqueado: fila.bloqueado === true, motivo: fila.motivo ?? null, actualizadoEnMs: fila.actualizadoEnMs ?? null } : { bloqueado: false, motivo: null, actualizadoEnMs: null } };
        }),
        notas: [],
      };
    } },
  { metodo: "GET", patron: "/superadmin/agentes/corridas", manejador: () => ({ disponible: true, corridas: CORRIDAS_AGENTES }) },
  { metodo: "GET", patron: "/superadmin/agentes/:ficha", manejador: (p) => {
      const ficha = p.params["ficha"] ?? "";
      return ficha === "whatsapp" ? fichaWhatsapp() : fallo(404, "Ficha de agente no encontrada.");
    } },
  { metodo: "GET", patron: "/superadmin/model-ops", manejador: () => modelOps() },
  { metodo: "GET", patron: "/superadmin/interruptores", manejador: (p) => ({
      disponible: true,
      catalogo: { globales: ["llm", "crons"], agentes: SWITCHABLE_AGENT_ROLES, crons: SWITCHABLE_CRONS },
      interruptores: p.estado.obtener("sa.interruptores", () => [] as unknown[]),
    }) },
  { metodo: "PUT", patron: "/superadmin/interruptores", manejador: (p) => {
      const c = (p.cuerpo ?? {}) as { scope?: string; target?: string; bloqueado?: boolean; motivo?: string };
      if (!c.scope || !c.target || (c.motivo ?? "").length < 20) return fallo(400, "Datos invalidos");
      const lista = p.estado.obtener("sa.interruptores", () => [] as Array<Record<string, unknown>>);
      const i = lista.findIndex((x) => x.scope === c.scope && x.target === c.target);
      const fila = { scope: c.scope, target: c.target, bloqueado: c.bloqueado === true, motivo: c.motivo, actualizadoPor: "superadmin@example.test", actualizadoEnMs: Date.now() };
      if (i >= 0) lista[i] = fila;
      else lista.push(fila);
      return { ok: true };
    } },
];
