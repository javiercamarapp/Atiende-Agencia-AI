// R-01 -- seed de la cuenta demo "Los Taquitos de PM": plan, validaciones, salvaguardas de la CLI,
// sincronia de assertions.sql y consistencia de las evals del agente contra el motor REAL de pedidos
// (el menu sembrado + la promocion 2x1 del lunes). Postgres real: scripts/verify-restaurantes-seed-pm/.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createOrder } from "../src/orders.ts";
import { estaAbiertoAhora, horaLegible } from "../src/horarios.ts";
import { InMemoryRestaurantesRepository } from "../src/in-memory-repository.ts";
import { PromotionError } from "../src/errors.ts";
import {
  buildPmSeedPlan,
  COMPORTAMIENTO_MAX,
  type PmSeedData,
  PmSeedError,
  renderPmSeedDoBlock,
  renderPmSeedPlpgsql,
  renderSchemaPreflightSql,
  slugify,
  validarArchivosAgente,
  validarComportamientoVoz,
} from "../src/seed/pm-demo.ts";
import { SUPABASE_ROOT_CAS } from "@atiende/db";
import { assertPuedeAplicar, describirObjetivo, opcionesConexionSeed, parseSeedArgs, SeedTargetError } from "../src/seed/target-safety.ts";
import { construirAssertions } from "../../../scripts/verify-restaurantes-seed-pm/generar-assertions.ts";
import { loadSeedInputs } from "../../../scripts/seed-pm-demo/seed-pm-demo.ts";
import { dataConP5Aprobado } from "./support/pm-seed-p5.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { data, agent } = loadSeedInputs();
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

describe("buildPmSeedPlan", () => {
  const plan = buildPmSeedPlan(data, agent);

  it("modela las 7 sucursales: T1, T3 y T7 activas; T5 inactiva fuera de temporada; T2 y T8 con catalogo provisional pero inactivas; T4 Galerias sin pedidos", () => {
    expect(plan.branches).toHaveLength(7);
    expect(plan.branches.filter((b) => b.status === "active").map((b) => b.slug).sort()).toEqual(["garcia-lavin", "pensiones", "prol-montejo"]);
    expect(plan.branches.map((b) => [b.id, b.catalogSize])).toEqual([["T1", 278], ["T2", 265], ["T3", 265], ["T4", 0], ["T5", 264], ["T7", 278], ["T8", 278]]);
    expect(plan.branches.find((b) => b.slug === "galerias")).toMatchObject({ status: "inactive", catalogSize: 0, phone: "999 941 9612", lat: null, lng: null });
    expect(plan.branches.find((b) => b.slug === "playa")).toMatchObject({ status: "inactive", phone: "969 688 4195", address: "C. 19 x 22 y 24, Chicxulub, Progreso" });
    expect(plan.branches.find((b) => b.slug === "garcia-lavin")!.name).toBe("García Lavín (Victory Platz)");
  });

  it("279 productos (237 + 40 fracciones de kilo + Extra Salsa y Extra Piña); los 42 de alcohol son no_domicilio y solo ellos", () => {
    expect(plan.products).toHaveLength(279);
    expect(plan.products.filter((p) => p.noDomicilio)).toHaveLength(42);
    expect(plan.products.find((p) => p.name === "Heineken")!.noDomicilio).toBe(true);
    expect(plan.products.find((p) => p.name === "Taco Al Pastor (individual)")!.noDomicilio).toBe(false);
    // Cervezas mezcla con y sin alcohol: la marca va por producto, no por categoria.
    const cervezas = plan.products.filter((p) => p.categorySlug === "cervezas");
    expect(cervezas.some((p) => p.noDomicilio) && cervezas.some((p) => !p.noDomicilio)).toBe(true);
  });

  it("catalogo por sucursal: T1 278, T2 265, T3 265, T5 264, T7 278 y T8 278 (lista T1-2026 en todas; T2 y T3 sin comida regional ni flautas; T5 solo lo impreso)", () => {
    expect(plan.summary.productsByBranch).toEqual({ T1: 278, T2: 265, T3: 265, T4: 0, T5: 264, T7: 278, T8: 278 });
    expect(plan.summary.branchProducts).toBe(278 + 265 + 265 + 264 + 278 + 278);
  });

  it("politica PM: franja 12:00-01:00 todos los dias, minimo a domicilio $200, propina nunca (R22 #1)", () => {
    expect(plan.policy).toEqual({
      horario: [{ dias: [0, 1, 2, 3, 4, 5, 6], abre: "12:00", cierra: "01:00", ultimoPedidoDomicilio: "23:15", ultimoPedidoRecoger: "00:30" }], // ultimo pedido fijo por tipo (Javier, 24-oct-2026)
      pedidoMinimoDomicilio: 200,
      pedidoMinimoRecoger: null,
      propinaPolitica: "nunca",
    });
  });

  it("horario por sucursal (verificado 23-oct-2026 con sitio oficial y ficha de Google): T1 (lun-jue) y T2 (lun-vie) desde las 18:00, T3 desde las 18:00, T4 12:00-21:00; T7 y T8 usan el general", () => {
    const porId = Object.fromEntries(plan.branches.map((b) => [b.id, b.horario]));
    expect(porId.T1).toEqual([
      { dias: [1, 2, 3, 4, 5], abre: "18:00", cierra: "01:00", ultimoPedidoDomicilio: "23:15", ultimoPedidoRecoger: "00:30" }, // viernes de Google (el sitio dice 12:00): PENDIENTE de confirmar con T1 (R22 #5)
      { dias: [0, 6], abre: "12:00", cierra: "01:00", ultimoPedidoDomicilio: "23:15", ultimoPedidoRecoger: "00:30" },
    ]);
    expect(porId.T2).toEqual([
      { dias: [1, 2, 3, 4, 5], abre: "18:00", cierra: "00:00", ultimoPedidoDomicilio: "22:15", ultimoPedidoRecoger: "23:30" },
      { dias: [0, 6], abre: "12:00", cierra: "00:00", ultimoPedidoDomicilio: "22:15", ultimoPedidoRecoger: "23:30" },
    ]);
    expect(porId.T3).toEqual([{ dias: [0, 1, 2, 3, 4, 5, 6], abre: "18:00", cierra: "00:00", ultimoPedidoDomicilio: "22:15", ultimoPedidoRecoger: "23:30" }]);
    expect(porId.T4).toEqual([{ dias: [0, 1, 2, 3, 4, 5, 6], abre: "12:00", cierra: "21:00", ultimoPedidoRecoger: "20:30" }]); // T4 no reparte: solo recoger
    // T5 (de temporada, inactiva, solo recoger): horario PROPIO de temporada (18:00-01:00, R22 #5) SIN horas de ultimo pedido, a proposito, para no heredar las del general (23:15 / 00:30).
    expect(porId.T5).toEqual([{ dias: [0, 1, 2, 3, 4, 5, 6], abre: "18:00", cierra: "01:00" }]);
    // T7/T8 (ya coinciden con el general): sin horario propio, heredan el general con sus horas de ultimo pedido.
    for (const id of ["T7", "T8"]) expect(porId[id]).toBeUndefined();
  });

  it("T1: viernes 14:00 cerrada (R22 #5: 18:00 de Google), sabado 14:00 abierta, lunes 14:00 cerrada, lunes 19:00 abierta y el turno del domingo cruza a lunes 00:30", () => {
    const zona = "America/Merida"; // UTC-6
    const t1 = plan.branches.find((b) => b.id === "T1")!.horario!;
    const abierto = (utc: string) => estaAbiertoAhora(t1, new Date(utc), zona).abierto;
    expect(abierto("2026-10-23T20:00:00Z")).toBe(false); // viernes 23-oct 14:00 (antes abierta con el 12:00 del sitio)
    expect(abierto("2026-10-24T20:00:00Z")).toBe(true); // sabado 24-oct 14:00
    expect(abierto("2026-10-26T20:00:00Z")).toBe(false); // lunes 26-oct 14:00
    expect(abierto("2026-10-27T01:00:00Z")).toBe(true); // lunes 19:00
    expect(abierto("2026-10-26T06:30:00Z")).toBe(true); // domingo 25 -> lunes 00:30
    expect(abierto("2026-10-26T07:00:00Z")).toBe(false); // lunes 01:00
  });

  it("T3 a las 14:00 de un martes esta cerrada y a las 18:30 abierta; T2 un sabado a las 13:00 abierta y un martes a las 13:00 cerrada", () => {
    const zona = "America/Merida";
    const t2 = plan.branches.find((b) => b.id === "T2")!.horario!;
    const t3 = plan.branches.find((b) => b.id === "T3")!.horario!;
    // Merida es UTC-6 todo el año. 2026-10-20 es martes; 2026-10-24 es sabado.
    expect(estaAbiertoAhora(t3, new Date("2026-10-20T20:00:00Z"), zona).abierto).toBe(false);
    expect(estaAbiertoAhora(t3, new Date("2026-10-21T00:30:00Z"), zona).abierto).toBe(true);
    expect(estaAbiertoAhora(t2, new Date("2026-10-24T19:00:00Z"), zona).abierto).toBe(true);
    expect(estaAbiertoAhora(t2, new Date("2026-10-20T19:00:00Z"), zona).abierto).toBe(false);
  });

  it("bordes de medianoche (cierre 00:00 y cierre 01:00): T3 martes 23:59 abierta y 00:00 cerrada; T2 domingo 23:30 abierta y lunes 00:00 cerrada; T1 lunes 00:30 abierta (turno del domingo) y 01:00 cerrada", () => {
    const zona = "America/Merida"; // UTC-6 todo el año
    const h = (id: string) => plan.branches.find((b) => b.id === id)!.horario!;
    const abierto = (id: string, utc: string) => estaAbiertoAhora(h(id), new Date(utc), zona);
    // 2026-10-20 es martes.
    expect(abierto("T3", "2026-10-21T05:59:00Z")).toMatchObject({ abierto: true, cierraA: "00:00" });
    expect(abierto("T3", "2026-10-21T06:00:00Z").abierto).toBe(false);
    // 2026-10-25 es domingo.
    expect(abierto("T2", "2026-10-26T05:30:00Z")).toMatchObject({ abierto: true, cierraA: "00:00" });
    expect(abierto("T2", "2026-10-26T06:00:00Z").abierto).toBe(false);
    // T1: el turno del domingo (12:00-01:00) cruza a lunes; el del lunes abre a las 18:00.
    expect(abierto("T1", "2026-10-26T06:30:00Z")).toMatchObject({ abierto: true, cierraA: "01:00" });
    expect(abierto("T1", "2026-10-26T07:00:00Z").abierto).toBe(false);
  });

  it("al cliente un cierre 00:00 se le dice «12:00 a. m. (medianoche)», nunca «00:00»; el resto de las horas no cambia", () => {
    expect(horaLegible("00:00")).toBe("12:00 a. m. (medianoche)");
    expect(horaLegible("01:00")).toBe("01:00");
    expect(horaLegible("18:00")).toBe("18:00");
  });

  it("el SQL del seed siembra el horario propio de la sucursal y cae al general si no lo tiene", () => {
    const sql = renderPmSeedPlpgsql(plan);
    expect(sql).toContain("coalesce(b.horario, v->'policy'->'horario')");
    expect(sql).toContain('"deTemporada" boolean, horario jsonb)');
  });

  it("con --demo la organizacion nace 'active' (no es una prueba); sin --demo conserva 'trial' como siempre", () => {
    const sql = renderPmSeedPlpgsql(plan);
    expect(sql).toContain("insert into core.organization (vertical, name, slug, status)");
    expect(sql).toContain("case when v->'demo' is not null and v->'demo' <> 'null'::jsonb then 'active' else 'trial' end");
  });

  it("un horario propio invalido (abre = cierra) aborta el plan", () => {
    const d = clone(data) as unknown as { sucursales: Array<Record<string, unknown>> };
    d.sucursales.find((b) => b.id === "T3")!.horario = [{ dias: [1], abre: "18:00", cierra: "18:00" }];
    expect(() => buildPmSeedPlan(d as unknown as PmSeedData, agent)).toThrow(/Pensiones: horario invalido.*no pueden ser iguales/);
  });

  it("se cargan el 2x1 del lunes y el combo de cortesia del martes: solo recoger y solo en T2, T3 y T4 (R22 #4)", () => {
    expect(plan.promotions).toEqual([
      expect.objectContaining({ code: "LUNES2X1PM", type: "bogo", daysOfWeek: [1], channels: ["recoger"], productNames: ["Taco Al Pastor (individual)"], branchIds: ["T2", "T3", "T4"], courtesyProductNames: null, courtesyQuantity: null }),
      expect.objectContaining({
        code: "MARTESNACHOSPM",
        type: "cortesia",
        daysOfWeek: [2],
        channels: ["recoger"],
        productNames: ["Nachos de Pastor"],
        courtesyProductNames: ["Agua de Jamaica", "Horchata", "Té"],
        courtesyQuantity: 2,
        branchIds: ["T2", "T3", "T4"],
        autoApply: true,
      }),
    ]);
    expect(plan.summary.skippedPromotions).toEqual([]);
  });

  it("zonas: solo puntos de sucursales con coordenadas reales (T3 y T4 no tienen; las de T5 son aproximadas); nada inventado", () => {
    expect(plan.zones.map((z) => z.name).sort()).toEqual(["Francisco de Montejo", "García Lavín (Victory Platz)", "Prolongación Montejo", "Victory Altabrisa"]);
  });

  it("el comportamiento de voz cabe en el tope de la migracion 025 y la voz no se habilita", () => {
    expect(plan.voice.comportamiento.length).toBeLessThanOrEqual(COMPORTAMIENTO_MAX);
    expect(plan.voice.comportamiento).toMatch(/REGLAS DURAS/);
    expect(plan.voice.greetings).toHaveLength(3);
    expect(plan.voice.greetings.every((g) => !/buenas tardes/i.test(g.mensajeInicial))).toBe(true);
    expect(renderPmSeedPlpgsql(plan)).toMatch(/false, v->'voice'->>'voiceId'/);
  });

  it("el plan es determinista", () => {
    expect(JSON.stringify(buildPmSeedPlan(data, agent))).toBe(JSON.stringify(plan));
  });
});

describe("buildPmSeedPlan -- rechaza datos que rompen el modelo", () => {
  type Mutable = { sucursales: Array<Record<string, unknown>>; productos: Array<Record<string, unknown>>; promociones: Array<Record<string, unknown>>; organizacion: Record<string, unknown>; horario_general: Record<string, unknown>; reglas: Record<string, unknown> };
  const sucursal = (d: Mutable, id: string) => d.sucursales.find((b) => b.id === id)!;
  const casos: Array<[string, (d: Mutable) => void, RegExp]> = [
    ["menos de 7 sucursales", (d) => { d.sucursales.pop(); }, /7 sucursales/],
    ["T4 activa", (d) => { sucursal(d, "T4").activa = true; }, /T4.*inactiva/],
    ["sucursal activa sin catalogo suficiente", (d) => { sucursal(d, "T5").activa = true; for (const p of d.productos.slice(0, 150)) { delete (p.precios_por_sucursal as Record<string, number>).T5; delete (p.fuente_precio as Record<string, string>).T5; } }, /al menos 150 productos/],
    ["slug duplicado", (d) => { sucursal(d, "T2").slug = "altabrisa"; }, /duplicada/],
    ["lat sin lng", (d) => { sucursal(d, "T1").lng = null; }, /juntas/],
    ["producto con precio 0", (d) => { (d.productos[0]!.precios_por_sucursal as Record<string, number>).T1 = 0; }, /precio invalido/],
    ["producto duplicado", (d) => { d.productos[1]!.nombre = d.productos[0]!.nombre; }, /duplicado/],
    ["categoria desconocida", (d) => { d.productos[0]!.categoria = "Inventada"; }, /categoria desconocida/],
    ["promocion a domicilio", (d) => { d.promociones[0]!.canales = ["domicilio"]; }, /no aplican a domicilio/],
    ["promocion sobre producto inexistente", (d) => { d.promociones[0]!.productos = ["Fantasma"]; }, /no existe en el menu/],
    ["codigo de promocion invalido", (d) => { d.promociones[0]!.codigo = "mal codigo"; }, /invalido/],
    ["zona horaria invalida", (d) => { d.organizacion.zona_horaria = "Marte/Olimpo"; }, /Zona horaria/],
    ["horario con abre = cierra", (d) => { d.horario_general.cierra = "12:00"; }, /no pueden ser iguales/],
    ["minimo invalido", (d) => { d.reglas.pedido_minimo_domicilio = -5; }, /pedido_minimo_domicilio/],
    ["sin alcohol marcado", (d) => { for (const p of d.productos) p.es_alcohol = false; }, /alcohol/],
  ];
  it.each(casos)("%s", (_nombre, mutar, mensaje) => {
    const copia = clone(data);
    mutar(copia as unknown as Mutable);
    expect(() => buildPmSeedPlan(copia, agent)).toThrow(PmSeedError);
    expect(() => buildPmSeedPlan(copia, agent)).toThrow(mensaje);
  });
});

describe("archivos del agente (tools, evals) y comportamiento de voz generado", () => {
  it("son coherentes: 6 herramientas y 68 casos", () => {
    const r = validarArchivosAgente(agent);
    expect(r.herramientas).toEqual(["buscar_ultimo_pedido", "asignar_sucursal", "consultar_menu", "cotizar", "crear_comanda", "escalar"]);
    expect(r.casos).toBe(68);
  });

  it("rechaza herramientas duplicadas, casos duplicados y una lista de herramientas vacia", () => {
    const tools = (agent.tools as unknown[]).slice();
    expect(() => validarArchivosAgente({ ...agent, tools: [...tools, tools[0]] })).toThrow(/duplicada/);
    const evals = clone(agent.evals) as { casos: Array<{ id: string }> };
    evals.casos[1]!.id = evals.casos[0]!.id;
    expect(() => validarArchivosAgente({ ...agent, evals })).toThrow(/duplicado/);
    expect(() => validarArchivosAgente({ ...agent, tools: [] })).toThrow(/lista no vacia/);
  });

  it("el comportamiento de voz se genera del perfil de WhatsApp y respeta el tope de la migracion 025", () => {
    const plan = buildPmSeedPlan(data, agent);
    expect(plan.voice.comportamiento.length).toBeLessThanOrEqual(COMPORTAMIENTO_MAX);
    expect(plan.voice.comportamiento).toContain("# FLUJO DE TOMA DE PEDIDO");
    expect(plan.voice.comportamiento).toContain("# ESCALACIÓN A HUMANO");
  });

  it("validarComportamientoVoz exige que el combo del martes lo aplique cotizar_pedido, rechaza tratarlo como no cargado y respeta el tope", () => {
    const ok = "H13. Combo del martes (nachos de pastor con 2 aguas, solo recoger): lo aplica cotizar_pedido; diga lo que devuelve.";
    expect(() => validarComportamientoVoz(ok)).not.toThrow();
    expect(() => validarComportamientoVoz(`${ok} El combo del martes la confirma la sucursal al recoger.`)).toThrow(/todavia trata el combo del martes como no cargado/);
    expect(() => validarComportamientoVoz(`${ok} No lo prometa ni lo aplique.`)).toThrow(/todavia trata el combo del martes/);
    expect(() => validarComportamientoVoz("Hoy no hay promociones.")).toThrow(/lo aplica cotizar_pedido/);
    expect(() => validarComportamientoVoz(`${ok}${"x".repeat(COMPORTAMIENTO_MAX)}`)).toThrow(/maximo/);
  });
});

describe("SQL del seed", () => {
  const plan = buildPmSeedPlan(data, agent);

  it("es acotado a la organizacion y no contiene operaciones destructivas (el unico delete es la reconciliacion de branch_products)", () => {
    const sql = renderPmSeedPlpgsql(plan);
    expect(sql).not.toMatch(/\btruncate\b|\bdrop\b|\balter\b|\bgrant\b|password_hash/i);
    expect(sql.match(/\bdelete\b/gi)).toHaveLength(1);
    expect(sql).toMatch(/delete from restaurantes\.branch_products bp/);
    expect(sql).toMatch(/ya existe en otra vertical/);
    // La voz no se vuelve a deshabilitar ni habilitar al re-ejecutar; los usos de la promocion no se reinician.
    expect(sql).not.toMatch(/set[^;]*habilitado/i);
    expect(sql).not.toMatch(/times_used|is_active = excluded/);
  });

  it("el bloque DO usa dollar-quoting propio y el correo del dueño solo enlaza a un usuario existente", () => {
    expect(renderPmSeedDoBlock(plan)).toMatch(/^do \$seed_pm\$[\s\S]*\$seed_pm\$;$/);
    const conDueno = renderPmSeedPlpgsql(plan, { ownerEmail: "Dueno@Ejemplo.com" });
    expect(conDueno).toMatch(/lower\(email\) = 'dueno@ejemplo\.com'/);
    expect(conDueno).toMatch(/no se crea membresia/);
    expect(renderPmSeedPlpgsql(plan)).not.toMatch(/core\.membership/);
    expect(() => renderPmSeedPlpgsql(plan, { ownerEmail: "x'; drop table core.organization; --@a.com" })).toThrow(/ownerEmail invalido/);
  });

  it("los datos con comillas, $ o saltos de linea viajan dentro del JSON sin romper el SQL", () => {
    const copia = clone(data) as unknown as { productos: Array<Record<string, unknown>>; promociones: unknown[] };
    copia.productos[0] = { ...copia.productos[0]!, nombre: "Taco 'del Rey'", descripcion: "linea1\nlinea2 \\ barra" };
    copia.promociones = [];
    (copia as unknown as { agente_whatsapp: { promociones: string } }).agente_whatsapp.promociones = "sin promociones por ahora";
    const sql = renderPmSeedPlpgsql(buildPmSeedPlan(copia as unknown as typeof data, agent));
    expect(sql).toContain("Taco 'del Rey'");
    const conDelimitador = clone(data) as unknown as { productos: Array<Record<string, unknown>> };
    conDelimitador.productos[0] = { ...conDelimitador.productos[0]!, descripcion: "intento $pm$ cierre" };
    expect(() => renderPmSeedPlpgsql(buildPmSeedPlan(conDelimitador as unknown as typeof data, agent))).toThrow(/delimitador/);
  });

  it("el preflight pide las migraciones 022, 023, 025 y 027", () => {
    const sql = renderSchemaPreflightSql();
    for (const m of ["022_zona_horaria_branch_detail", "023_modelo_pm", "025_voz_config", "027_promociones_2x1"]) expect(sql).toContain(m);
  });

  it("assertions.sql del verify esta sincronizado con el seed (regenerar con generar-assertions.ts)", () => {
    const committed = readFileSync(path.join(HERE, "../../../scripts/verify-restaurantes-seed-pm/assertions.sql"), "utf8");
    expect(committed).toBe(construirAssertions());
  });

  it("slugify quita acentos y signos", () => {
    expect(slugify("Tacos Suizos")).toBe("tacos-suizos");
    expect(slugify("Boyo-Hamburguesas")).toBe("boyo-hamburguesas");
    expect(slugify("Francés Suizo")).toBe("frances-suizo");
    expect(() => slugify("***")).toThrow(PmSeedError);
  });
});

describe("salvaguardas de la CLI", () => {
  it("describe la base sin exponer usuario ni contraseña", () => {
    const t = describirObjetivo("postgresql://postgres:supersecreto@db.abc.supabase.co:6543/postgres");
    expect(t).toMatchObject({ host: "db.abc.supabase.co", port: "6543", database: "postgres", isLocal: false });
    expect(t.label).not.toMatch(/supersecreto|postgres:/);
    expect(t.label).toMatch(/REMOTA/);
  });

  it("localhost, 127.0.0.1, ::1 y socket local son locales", () => {
    for (const url of ["postgresql://u@localhost/db", "postgres://u@127.0.0.1:5433/db", "postgresql://u@[::1]/db", "postgresql:///db?host=/tmp/pgsock"]) {
      expect(describirObjetivo(url).isLocal, url).toBe(true);
    }
  });

  it("una base remota siempre va por TLS, con o sin sslmode en la URL, y con certificado se comprueba el servidor", () => {
    const remota = "postgresql://u@db.prod.example.com:5432/postgres";
    expect(opcionesConexionSeed(remota)).toEqual({ connectionString: remota, ssl: { rejectUnauthorized: false } });
    expect(opcionesConexionSeed(`${remota}?sslmode=require`)).toEqual({ connectionString: remota, ssl: { rejectUnauthorized: false } });
    const pem = "-----BEGIN CERTIFICATE-----\\nAA\\n-----END CERTIFICATE-----";
    expect(opcionesConexionSeed(remota, pem).ssl).toEqual({ ca: pem.replace(/\\n/g, "\n"), rejectUnauthorized: true });
    for (const debil of ["disable", "allow", "prefer", "no-verify", "verify-full"]) expect(() => opcionesConexionSeed(`${remota}?sslmode=${debil}`), debil).toThrow(SeedTargetError);
    expect(() => opcionesConexionSeed(remota, "no es un certificado")).toThrow(/PEM/);
    expect(opcionesConexionSeed("postgresql://u@127.0.0.1/db").ssl).toBeUndefined();
  });

  it("una base de Supabase se comprueba con sus raices publicas aunque la URL solo pida require", () => {
    const supa = "postgresql://u:p@aws-0-us-east-1.pooler.supabase.com:5432/postgres";
    for (const url of [supa, `${supa}?sslmode=require`, `${supa}?sslmode=verify-full`]) {
      expect(opcionesConexionSeed(url)).toEqual({ connectionString: supa, ssl: { ca: SUPABASE_ROOT_CAS, rejectUnauthorized: true } });
    }
  });

  it("un host remoto en la consulta de la URL no pasa por local", () => {
    expect(describirObjetivo("postgresql://u@localhost/db?host=db.prod.example.com")).toMatchObject({ host: "db.prod.example.com", isLocal: false });
  });

  it("sin URL, con URL basura o con otro protocolo se rechaza (y no lee DATABASE_URL)", () => {
    expect(() => describirObjetivo(undefined)).toThrow(/SEED_DATABASE_URL/);
    expect(() => describirObjetivo("   ")).toThrow(SeedTargetError);
    expect(() => describirObjetivo("no es una url")).toThrow(/no es una URL/);
    expect(() => describirObjetivo("mysql://u@h/db")).toThrow(/postgresql/);
  });

  it("sin --apply nunca escribe; local escribe con --apply; remota exige --confirm-host exacto", () => {
    const local = describirObjetivo("postgresql://u@127.0.0.1/db");
    const remota = describirObjetivo("postgresql://u:p@db.prod.example.com/postgres");
    expect(() => assertPuedeAplicar(local, { apply: false, confirmHost: null })).toThrow(/dry-run/);
    expect(() => assertPuedeAplicar(local, { apply: true, confirmHost: null })).not.toThrow();
    expect(() => assertPuedeAplicar(remota, { apply: true, confirmHost: null })).toThrow(/--confirm-host=db\.prod\.example\.com/);
    expect(() => assertPuedeAplicar(remota, { apply: true, confirmHost: "otro.host.com" })).toThrow(/no coincide/);
    expect(() => assertPuedeAplicar(remota, { apply: true, confirmHost: "DB.PROD.EXAMPLE.COM" })).not.toThrow();
  });

  it("parsea banderas y rechaza las desconocidas", () => {
    expect(parseSeedArgs([])).toEqual({ apply: false, confirmHost: null, ownerEmail: null, help: false, demo: false });
    expect(parseSeedArgs(["--apply", "--confirm-host=h", "--owner-email=a@b.co"])).toEqual({ apply: true, confirmHost: "h", ownerEmail: "a@b.co", help: false, demo: false });
    expect(() => parseSeedArgs(["--force"])).toThrow(/desconocido/);
  });
});

// ---- Evals del agente vs. el motor real de pedidos ---------------------------------------------------
type EvalCaso = {
  id: string;
  contexto: { dia: string; sucursal_contexto: string };
  esperado: { comanda?: { tipo: string; sucursal: string; total_mxn?: number | null; items: Array<{ producto: string; piezas: number }> } };
};

function seedRepoDesdePlan(datos: PmSeedData = data) {
  const plan = buildPmSeedPlan(datos, agent);
  const repo = new InMemoryRestaurantesRepository();
  const organizationId = randomUUID();
  repo.seedOrganization({ id: organizationId, slug: plan.organization.slug, name: plan.organization.name });
  const categoryIds = new Map<string, string>();
  for (const c of plan.categories) {
    const id = randomUUID();
    categoryIds.set(c.slug, id);
    repo.seedCategory({ id, organizationId, name: c.name, slug: c.slug, displayOrder: c.displayOrder });
  }
  const productIds = new Map<string, string>();
  for (const p of plan.products) {
    const id = randomUUID();
    productIds.set(p.name, id);
    repo.seedProduct({ id, organizationId, categoryId: categoryIds.get(p.categorySlug)!, name: p.name, description: p.description, searchKeywords: [], price: p.price, isPopular: p.isPopular, displayOrder: p.displayOrder });
    if (p.noDomicilio) repo.seedNoDomicilio({ productIds: [id] });
  }
  const propertyBySlug = new Map<string, string>();
  for (const b of plan.branches) {
    const propertyId = randomUUID();
    propertyBySlug.set(b.slug, propertyId);
    repo.seedBranch({ propertyId, organizationId, name: b.name, slug: b.slug, status: b.status, phone: b.phone, address: b.address, lat: b.lat, lng: b.lng });
    if (b.catalogSize === 0) continue;
    for (const p of plan.products) {
      const price = p.branchPrices[b.id];
      if (price !== undefined) repo.seedBranchProduct({ propertyId, productId: productIds.get(p.name)!, price, isAvailable: true });
    }
    repo.seedBranchPolicy(propertyId, { pedidoMinimoDomicilio: plan.policy.pedidoMinimoDomicilio, propinaPolitica: "nunca" });
  }
  return { plan, repo, organizationId, propertyBySlug, productIds };
}

describe("evals del agente vs. el motor real de pedidos (menu sembrado + 2x1 del lunes)", () => {
  afterEach(() => vi.useRealTimers());

  it("el seed deja el menu consultable por sucursal: Pensiones no tiene comida regional y Galerias no tiene nada", async () => {
    const { repo, propertyBySlug } = seedRepoDesdePlan();
    const pensiones = await repo.listAvailableProductsForBranch(propertyBySlug.get("pensiones")!);
    const prolongacion = await repo.listAvailableProductsForBranch(propertyBySlug.get("prol-montejo")!);
    expect(pensiones.some((p) => p.name === "Sopa de Lima")).toBe(false);
    expect(prolongacion.some((p) => p.name === "Sopa de Lima")).toBe(true);
    expect(await repo.listAvailableProductsForBranch(propertyBySlug.get("galerias")!)).toEqual([]);
  });

  it("cada comanda esperada por las evals existe en el menu y su total coincide con el motor de pedidos", async () => {
    const casos = (agent.evals as { casos: EvalCaso[] }).casos.filter((c) => c.esperado.comanda?.items?.length);
    expect(casos.length).toBeGreaterThan(20);
    const idPorBranch = new Map(data.sucursales.map((b) => [b.id, b.slug]));
    // Las evals de T2, T7 y T8 corren contra el FIXTURE donde Javier ya contesto P5; con los datos reales esas sucursales no tienen catalogo.
    const diasJs: Record<string, number> = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, "miércoles": 3, jueves: 4, viernes: 5, sabado: 6, "sábado": 6 };
    const discrepancias: string[] = [];

    for (const caso of casos) {
      const comanda = caso.esperado.comanda!;
      const { repo, organizationId, plan } = seedRepoDesdePlan(dataConP5Aprobado(data));
      await repo.createPromotion(organizationId, {
        code: "LUNES2X1PM",
        name: plan.promotions[0]!.name,
        type: "bogo",
        value: 1,
        daysOfWeek: plan.promotions[0]!.daysOfWeek,
        channels: ["recoger"],
        productIds: [...(await repo.listProducts(organizationId))].filter((p) => p.name === "Taco Al Pastor (individual)").map((p) => p.id),
      });
      const slug = idPorBranch.get(comanda.sucursal)!;
      const esLunesRecoger = caso.contexto.dia.toLowerCase() === "lunes" && comanda.tipo === "recoger";
      const pastor = comanda.items.find((i) => i.producto === "Taco Al Pastor (individual)");
      const aplicaPromo = esLunesRecoger && !!pastor && pastor.piezas >= 2;
      // Hora fija: lunes 14:00 en Merida para los casos de lunes; martes para el resto no importa (sin promo).
      vi.useFakeTimers();
      vi.setSystemTime(new Date(Date.UTC(2026, 8, 28, 20, 0, 0) + ((((diasJs[caso.contexto.dia.toLowerCase()] ?? 1) - 1 + 7) % 7) * 24 * 3600 * 1000)));
      const products = await repo.listProducts(organizationId);
      const items = [];
      let faltante = false;
      for (const it of comanda.items) {
        const product = products.find((p) => p.name === it.producto);
        if (!product) {
          discrepancias.push(`${caso.id}: el producto "${it.producto}" no existe en el menu sembrado`);
          faltante = true;
          continue;
        }
        items.push({ productId: product.id, requestedQuantity: it.piezas, ...(/^Tacos? /i.test(it.producto) ? { tortilla: "maiz" as const } : {}) });
      }
      if (faltante) continue;
      try {
        const order = await createOrder(repo, {
          organizationId,
          branchSlug: slug,
          customerName: "Cliente Eval",
          customerPhone: "9995550101",
          customerAddress: comanda.tipo === "domicilio" ? "Calle 7 #210 x 4 y 6, Vista Alegre" : undefined,
          canal: comanda.tipo === "recoger" ? "recoger" : "domicilio",
          items,
          source: "web",
          ...(aplicaPromo ? { promoCode: "LUNES2X1PM" } : {}),
        });
        if (typeof comanda.total_mxn === "number" && Math.abs(order.total - comanda.total_mxn) > 0.01) {
          discrepancias.push(`${caso.id}: total esperado ${comanda.total_mxn}, el motor calcula ${order.total}`);
        }
      } catch (err) {
        if (err instanceof PromotionError) discrepancias.push(`${caso.id}: ${err.message}`);
        else discrepancias.push(`${caso.id}: el motor rechazo la comanda esperada -> ${(err as Error).message}`);
      }
      vi.useRealTimers();
    }
    // HALLAZGO REAL de este seed: en 11 casos las evals del experto usan `piezas` como numero de ORDENES
    // para productos que se venden por orden de N (gringas/mestizas de 2, alambres/suizos de 5) mientras que
    // para los tacos de bistec (orden de 3) lo usan como PIEZAS (L05: 6 piezas = 2 ordenes = $388). El motor de
    // pedidos es consistente (siempre piezas), asi que esos casos no pueden coincidir hasta que el experto
    // unifique la semantica. Se fija la lista exacta: si el motor o el menu cambian y aparece OTRA
    // discrepancia, este test falla; si el experto corrige las evals, falla pidiendo vaciar la lista.
    const SEMANTICA_PIEZAS_AMBIGUA_EN_EVALS = ["C04", "C08", "C09", "C11", "C13", "C20", "L03", "L17", "L22", "L25", "L46"];
    // Con T3 en la lista T1-2026 (correccion CR01, 3-oct-2026) las 5 evals de Pensiones (C01, C10, L14, L30, L39), que esperan el total con los
    // precios de T1-2026, YA cuadran con el motor: el 2x1 del lunes en T3 cobra lo mismo que en cualquier sucursal. Si T3 volviera a una lista distinta, fallarian aqui.
    for (const id of ["C01", "C10", "L14", "L30", "L39"]) expect(casos.find((c) => c.id === id)!.esperado.comanda!.sucursal, id).toBe("T3");
    expect(discrepancias.map((d) => d.split(":")[0]).sort()).toEqual([...SEMANTICA_PIEZAS_AMBIGUA_EN_EVALS].sort());
    // Todos los demas casos (incluidos los 2x1 del lunes: L02 y C06; L30 y los de T3 incluidos) cuadran al centavo con el motor real.
    expect(casos.length - discrepancias.length).toBeGreaterThanOrEqual(20);
  });
});
