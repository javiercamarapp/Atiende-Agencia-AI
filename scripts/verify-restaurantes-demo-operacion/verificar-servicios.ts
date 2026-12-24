// Verificacion MANUAL (no la corre el gate) de la operacion ficticia con el codigo REAL del sistema contra un Postgres LOCAL ya sembrado (base + operacion) y con
// un dueno en `demo-cadena`:
//   1. Lecturas: los repositorios y servicios que alimentan cada pantalla, en la sesion del dueno (RLS y permisos reales). Falla si alguna sale vacia.
//   2. Tareas programadas: los mismos barridos del tick /internal/restaurantes/promover-programados (sesion de sistema), con el reloj de ahora y adelantado,
//      y al final comprueba que no quedo NADA por enviar.
//   VERIFY_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/base npx vite-node scripts/verify-restaurantes-demo-operacion/verificar-servicios.ts
import { openManagedPostgres } from "../../packages/db/src/managed-postgres-engine.ts";
import * as d from "../../packages/domain-restaurantes/src/index.ts";
import { PostgresCfoRepository } from "../../packages/domain-restaurantes/src/cfo/repositorio-postgres.ts";
import { ServicioCfo } from "../../packages/domain-restaurantes/src/cfo/servicio.ts";
import { armarResumenCobros } from "../../packages/domain-restaurantes/src/cobros/resumen.ts";
import { barrerAvisosReparto, barrerVigilanciaAgente, leerMetricasReparto, listarRepartidoresExternos } from "../../packages/domain-restaurantes/src/reparto/fase1.ts";
import { barrerSilencioWhatsapp } from "../../packages/domain-restaurantes/src/alertas-duenio/silencio.ts";
import { getChannelKpis, getCustomerKpis, getSalesKpis, getSalesTrendKpis } from "../../packages/domain-restaurantes/src/kpis.ts";
import { calcularIndicadores } from "../../packages/domain-restaurantes/src/reportes-ops/calculo.ts";
import { describirObjetivo } from "../../packages/domain-restaurantes/src/seed/target-safety.ts";
import { encolarComandasDePromovidos } from "../../packages/domain-restaurantes/src/softrestaurant/index.ts";
import { softRestaurantComandaDeps } from "../../apps/api/src/routes/verticals/restaurantes/softrestaurant-wiring.ts";
import type { TenantDbSession } from "../../packages/core-tenancy/src/index.ts";

const url = process.env.VERIFY_DATABASE_URL;
if (!describirObjetivo(url).isLocal) throw new Error("Solo contra una base local.");
const engine = openManagedPostgres({ connectionString: url!, ssl: false, statementTimeoutMs: 120_000 });
let fallas = 0;
const ok = (nombre: string, si: boolean, dato: unknown = ""): void => {
  if (!si) fallas += 1;
  console.log(`${si ? "OK   " : "FALLA"} ${nombre}: ${typeof dato === "string" ? dato : JSON.stringify(dato)}`);
};
const dia = (n: number): string => new Date(Date.now() - n * 86_400_000 - 6 * 3_600_000).toISOString().slice(0, 10);
const pesos = (c: number | null | undefined): string => (c == null ? "sin dato" : `$${Math.round(c / 100).toLocaleString("es-MX")}`);

async function lecturas(org: string, owner: string, sucursales: readonly { id: string; name: string; slug: string }[]): Promise<void> {
  const ver = async (nombre: string, f: (db: TenantDbSession) => Promise<{ si: boolean; dato: unknown }>): Promise<void> => {
    try {
      const r = await engine.withAppSession({ userId: owner }, f);
      ok(nombre, r.si, r.dato);
    } catch (err) {
      ok(nombre, false, err instanceof Error ? err.message : String(err));
    }
  };
  const s = sucursales.find((x) => x.slug === "mty-obispado")!.id;
  const repoDe = (db: TenantDbSession) => new d.PostgresRestaurantesRepository(db);
  const ahora = new Date();
  for (const p of ["today", "7", "30", "90"] as const) await ver(`Inicio ventas (${p})`, async (db) => { const r = await getSalesKpis(repoDe(db), org, null, p, ahora, "America/Mexico_City"); return { si: r.orders > 0, dato: r }; });
  await ver("Inicio tendencia", async (db) => { const r = await getSalesTrendKpis(repoDe(db), org, null, "30", ahora, null); return { si: JSON.stringify(r).length > 100, dato: JSON.stringify(r).slice(0, 160) }; });
  await ver("Inicio canales", async (db) => { const r = await getChannelKpis(repoDe(db), org, null, "30", ahora); return { si: JSON.stringify(r).includes("whatsapp"), dato: JSON.stringify(r).slice(0, 260) }; });
  await ver("Clientes: indicadores", async (db) => { const r = await getCustomerKpis(repoDe(db), org); return { si: r !== null, dato: JSON.stringify(r).slice(0, 260) }; });
  await ver("Clientes: lista y ficha", async (db) => { const repo = repoDe(db); const l = (await repo.listCustomers(org, { limit: 20 } as never)) as unknown as { items?: { id: string }[]; customers?: { id: string }[] }; const xs = l.items ?? l.customers ?? []; const f = xs[0] ? await repo.getCustomerFicha(org, xs[0].id) : null; return { si: xs.length === 20 && f !== null, dato: { filas: xs.length, ficha: JSON.stringify(f).slice(0, 200) } }; });
  await ver("Pedidos: lista", async (db) => { const r = (await repoDe(db).listOrders(org, { propertyIds: null, limit: 50 } as never)) as unknown as { orders?: unknown[]; items?: unknown[] }; return { si: (r.orders ?? r.items ?? []).length === 50, dato: Object.keys(r) }; });
  await ver("Pedidos programados", async (db) => { const r = (await repoDe(db).listScheduledOrders(org, { propertyIds: null, limit: 20 })) as unknown as { orders?: unknown[]; items?: unknown[] }; return { si: (r.orders ?? r.items ?? []).length >= 1, dato: (r.orders ?? r.items ?? []).length }; });
  await ver("Aprobaciones pendientes", async (db) => { const r = await new d.PostgresAutopilotoRepository(db).listarSolicitudes(org, { estado: "pendiente", propertyIds: null, limite: 50 }); return { si: r.valor.length === 4, dato: r.valor.map((x) => x.tipo) }; });
  await ver("Agregados por validar", async (db) => { const r = await new d.PostgresAgregadosRepository(db).listar(org, { propertyIds: null, limite: 100 }); return { si: JSON.stringify(r.valor).includes('"pendiente"'), dato: r.valor.length }; });
  await ver("En vivo: mapa de la sucursal", async (db) => { const r = await new d.PostgresMapasRepository(db).operacionEnVivo(org, s); const v = (r as unknown as { valor: { pedidos: unknown[]; repartidores: { ubicacion: unknown }[] } }).valor; return { si: v.pedidos.length > 2 && v.repartidores.some((x) => x.ubicacion !== null), dato: { pedidos: v.pedidos.length, repartidores: v.repartidores.length } }; });
  await ver("En vivo: resumen", async (db) => { const r = await new d.PostgresMapasRepository(db).resumenEnVivo(org, null); return { si: JSON.stringify(r).length > 200, dato: JSON.stringify(r).slice(0, 200) }; });
  await ver("Mapa de calor", async (db) => { const r = (await new d.PostgresMapasRepository(db).calorEntregas(org, { desde: dia(30), hasta: dia(0), decimales: 2, propertyIds: null })) as unknown as { valor: unknown[] }; return { si: r.valor.length > 10, dato: r.valor.length }; });
  await ver("Carga de cocina", async (db) => ({ si: true, dato: await new d.PostgresMapasRepository(db).cargaCocina(org, s) }));
  await ver("Reparto: externos y metricas", async (db) => { const e = await listarRepartidoresExternos(db, org); const m = await leerMetricasReparto(db, { organizationId: org, propertyId: s, desde: new Date(Date.now() - 7 * 86_400_000) }); return { si: e.repartidores.length === 6, dato: JSON.stringify(m).slice(0, 260) }; });
  await ver("Indicadores de operacion y metas", async (db) => { const r = new d.PostgresReportesOpsRepository(db); const a = await r.indicadores(org, null, dia(6), dia(0)); const b = await r.indicadores(org, null, dia(13), dia(7)); const m = await r.leerMetas(org); const i = calcularIndicadores((a as unknown as { valor: never }).valor, (b as unknown as { valor: never }).valor, (m as unknown as { valor: never }).valor); return { si: i.indicadores.every((x) => x.valor !== null && x.meta !== null), dato: i.indicadores.map((x) => [x.clave, x.valor, x.meta]) }; });
  for (const estado of ["pendiente", "tomada", null] as const) await ver(`Conversaciones (${estado ?? "todas"}) en alguna sucursal`, async (db) => { const r = new d.PostgresConversacionesRepository(db); let n = 0; for (const x of sucursales) n += (await r.listarBandeja(org, x.id, { estado, limit: 100 }) as unknown as { valor: { items: unknown[] } }).valor.items.length; return { si: estado === null ? n > 200 : n === (estado === "pendiente" ? 2 : 1), dato: n }; });
  await ver("Conversacion: detalle legible", async (db) => { const r = new d.PostgresConversacionesRepository(db); const b = (await r.listarBandeja(org, s, { canal: "whatsapp", limit: 1 }) as unknown as { valor: { items: { conversationId: string }[] } }).valor.items[0]!; const x = (await r.detalle(org, s, "whatsapp", b.conversationId) as unknown as { valor: { mensajes: unknown[] } }).valor; return { si: x.mensajes.length >= 3, dato: JSON.stringify(x.mensajes.slice(0, 2)).slice(0, 240) }; });
  await ver("Llamadas por devolver y turnos", async (db) => { const r = new d.PostgresConversacionesRepository(db); let n = 0; let t = 0; for (const x of sucursales) { n += (await r.listarCallbacks(org, x.id, true) as unknown as { valor: unknown[] }).valor.length; t += (await r.listarTurnos(org, x.id) as unknown as { valor: unknown[] }).valor.length; } return { si: n === 5 && t >= 12, dato: { abiertas: n, turnos: t } }; });
  await ver("WhatsApp: indicadores", async (db) => { const r = (await new d.PostgresWhatsappKpiRepository(db).getKpisDiarios(org, s, dia(29), dia(0)) as unknown as { valor: { conversaciones: number; pedidos: number }[] }).valor; return { si: r.some((x) => x.conversaciones > 0), dato: { conversaciones: r.reduce((a, x) => a + x.conversaciones, 0), pedidos: r.reduce((a, x) => a + x.pedidos, 0) } }; });
  await ver("Voz: indicadores y llamadas", async (db) => { const k = (await new d.PostgresVozKpiRepository(db).getKpisDiarios(org, s, dia(29), dia(0)) as unknown as { valor: { llamadas: number }[] }).valor; const c = (await new d.PostgresVozRepository(db).listConversaciones(org, s, { limit: 5, offset: 0 } as never) as unknown as { valor: { total: number } }).valor; return { si: k.some((x) => x.llamadas > 0) && c.total > 0, dato: { llamadas30d: k.reduce((a, x) => a + x.llamadas, 0), total: c.total } }; });
  await ver("Cierres", async (db) => { const r = new d.PostgresCierreRepository(db); const a = (await r.listar(org, s, "dia", 60) as unknown as { valor: unknown[] }).valor.length; const b = (await r.listar(org, s, "semana", 20) as unknown as { valor: unknown[] }).valor.length; return { si: a === 60 && b >= 11, dato: { dias: a, semanas: b } }; });
  await ver("Conciliacion (30 dias)", async (db) => { const l = await new d.PostgresCobrosRepository(db).leer(org, null, dia(29), dia(0)); const r = armarResumenCobros((l as unknown as { valor: never }).valor, dia(29), dia(0)); const malos = r.dias.filter((x) => x.diferenciaCierreCentavos !== null && x.diferenciaCierreCentavos !== 0); return { si: r.plataformas.length === 2 && malos.length === 1, dato: { cobrado: pesos(r.totales.cobradoCentavos), plataformas: r.plataformas.map((p) => [p.plataforma, p.filas, pesos(p.netoCentavos)]), cierresConDiferencia: malos.map((x) => [x.dia, pesos(x.diferenciaCierreCentavos)]), sinCierre: r.dias.filter((x) => x.cierreCentavos === null).map((x) => x.dia).filter((x, i, a) => a.indexOf(x) === i) } }; });
  await ver("Automatizaciones", async (db) => { const r = await new d.PostgresPropuestasRepository(db).listar(org, ["pendiente"], 50); return { si: (r ?? []).length >= 3, dato: (r ?? []).map((x) => x.titulo) }; });
  const ids = sucursales.map((x) => x.id);
  const cfo = async (nombre: string, f: (x: ServicioCfo, q: never) => Promise<unknown>, prueba: (v: string) => boolean = (v) => v.length > 300): Promise<void> =>
    ver(`Estadisticas: ${nombre}`, async (db) => {
      const errores: string[] = [];
      const x = new ServicioCfo({ repo: new PostgresCfoRepository(db), organizationId: org, alcance: { propertyIds: ids, todas: true, organizacionCompleta: true }, propertyIdsSql: null, sucursales: sucursales.map((y) => ({ propertyId: y.id, nombre: y.name, slug: y.slug, activa: true })), ahora, onError: (b: string, e: unknown) => errores.push(`${b}: ${String(e)}`) } as never);
      const v = JSON.stringify(await f(x, { desde: dia(29), hasta: dia(1), comparar: "periodo_anterior", granularidad: "semana" } as never));
      return { si: errores.length === 0 && prueba(v), dato: errores.length > 0 ? errores : `${v.length} bytes` };
    });
  await cfo("resumen", (x, q) => x.resumen(q));
  await cfo("ventas (cascada cuadra)", (x, q) => x.ventasVista(q), (v) => !/"descuadreCentavos":-?[1-9]/.test(v));
  await cfo("estado de resultados completo", async (x, q) => { const r = (await x.estadoResultados(q)).estadoResultados; for (const c of r.acumulado.columnas) console.log(`      ${c.nombre}: ventas ${pesos(c.titular.cifra.valor)} (${c.titular.origen}), EBITDA ${pesos(c.ebitda.valor)}, falta ${JSON.stringify(c.incompleto)}`); return r; });
  await cfo("sucursales", (x, q) => x.sucursalesVista(q));
  await cfo("clientes", (x, q) => x.clientesVista(q));
  await cfo("analisis de clientes", (x, q) => x.analisisClientesVista(q));
  await cfo("platillos (sin el envio)", (x, q) => x.productosVista(q), (v) => v.length > 5000 && !v.includes("Envío a domicilio"));
  await cfo("patrones", (x, q) => x.patronesVista(q));
  await cfo("operacion", (x, q) => x.operacionVista(q));
  await cfo("cuadre con SoftRestaurant (1 dia en rojo)", (x, q) => x.cuadreSr(q), (v) => { const f = (JSON.parse(v) as { filas: { semaforo: string }[] }).filas; const n = f.filter((y) => y.semaforo === "rojo").length; console.log(`      ${f.length} dias-sucursal, ${n} en rojo`); return f.length > 100 && n >= 1 && n <= 2; });
}

async function barridos(org: string): Promise<void> {
  for (const adelanto of [0, 25, 90, 60 * 13, 60 * 80]) {
    const ahora = new Date(Date.now() + adelanto * 60_000);
    const correr = async (nombre: string, f: (db: TenantDbSession) => Promise<unknown>): Promise<void> => {
      try {
        const r = await engine.withAppSession({ userId: null }, f);
        console.log(`      +${adelanto} min ${nombre}: ${JSON.stringify(r)?.slice(0, 170)}`);
      } catch (err) {
        ok(`barrido ${nombre}`, false, err instanceof Error ? err.message : String(err));
      }
    };
    const deps = (db: TenantDbSession) => { const repo = new d.PostgresRestaurantesRepository(db); return { auto: new d.PostgresAutopilotoRepository(db), repo, db, encolarComandas: (o: never) => encolarComandasDePromovidos(softRestaurantComandaDeps({}, db, repo), o) } as never; };
    await correr("promover programados + comandas", async (db) => { const repo = new d.PostgresRestaurantesRepository(db); const r = await d.promoverProgramadosTodasLasOrganizaciones(repo, { now: ahora }); const c = await encolarComandasDePromovidos(softRestaurantComandaDeps({}, db, repo), r.promovidos); const p = await repo.listPromotedOrdersWithoutComanda({ hours: 24, limit: 100 }); const c2 = await encolarComandasDePromovidos(softRestaurantComandaDeps({}, db, repo), p, { cualquierEstadoVivo: true }); await d.avisarProgramadosPromovidos(repo, db, r.promovidos); return { promovidos: r.promovidos.length, c, c2 }; });
    await correr("avisos operativos", (db) => d.barrerAvisosOperativos(db, { now: ahora }));
    await correr("avisos urgentes", (db) => d.barrerAvisosUrgentesSinResolver(db, ahora));
    await correr("avisos por correo", (db) => d.barrerAvisosPorCorreo(db, ahora));
    await correr("borradores de mercadotecnia", (db) => d.generarBorradoresMarketing(db, ahora));
    await correr("silencio de WhatsApp", (db) => barrerSilencioWhatsapp(db, { now: ahora }));
    await correr("propuestas", (db) => d.detectarPropuestas(db, ahora));
    await correr("avisos de reparto", (db) => barrerAvisosReparto(db, { now: ahora }));
    await correr("vigilancia del agente", (db) => barrerVigilanciaAgente(db, { now: ahora }));
    await correr("aprobaciones vencidas", (db) => d.escalarSolicitudesVencidas(deps(db), ahora));
    await correr("estados sin clic", (db) => d.aplicarEstadosSinClic(deps(db), ahora));
    await correr("tomas vencidas", (db) => d.devolverHandoffsVencidos(deps(db), ahora));
    await correr("tomas sin atender", (db) => d.escalarHandoffsSinTomar(deps(db), ahora));
    await correr("agotados", (db) => d.reponerAgotadosDelDia(deps(db), ahora));
    await correr("agregados (SLA)", (db) => d.barrerAgregadosSla({ agregados: new d.PostgresAgregadosRepository(db), repo: new d.PostgresRestaurantesRepository(db), db }, ahora));
    await correr("alertas de voz", (db) => d.evaluarAlertasVozDelSistema(db));
    const c = await engine.admin.query<{ m: number; p: number }>("select (select count(*)::int from restaurantes.messaging_outbox where organization_id = $1) as m, (select count(*)::int from restaurantes.pos_comanda_outbox where organization_id = $1 and estado not in ('confirmada', 'capturada_manual')) as p", [org]);
    ok(`+${adelanto} min: nada por enviar`, c.rows[0]!.m === 0 && c.rows[0]!.p === 0, c.rows[0]);
  }
}

async function main(): Promise<void> {
  const base = (await engine.admin.query<{ org: string; owner: string | null }>("select o.id as org, (select m.user_id from core.membership m where m.organization_id = o.id and m.vertical_role = 'owner' limit 1) as owner from core.organization o where o.slug = 'demo-cadena'")).rows[0];
  if (!base?.owner) throw new Error("Falta la organizacion demo-cadena o su dueno en esta base.");
  const sucursales = (await engine.admin.query<{ id: string; name: string; slug: string }>("select p.id, p.name, b.slug from core.property p join restaurantes.branch_detail b on b.property_id = p.id where p.organization_id = $1 order by p.name", [base.org])).rows;
  await lecturas(base.org, base.owner, sucursales);
  await barridos(base.org);
  await engine.stop();
  console.log(fallas === 0 ? "\nTODO OK" : `\n${fallas} FALLAS`);
  process.exit(fallas === 0 ? 0 : 1);
}
void main();
