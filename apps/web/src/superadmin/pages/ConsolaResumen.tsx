// Resumen de la consola de superadmin (raiz /superadmin): la composicion del Resumen de Likida con las piezas de
// @atiende/ui (PillLink, DataTable, kit de graficas): primero lo que fallo, luego cuatro cifras y las demas en una linea.
// Vive DENTRO de SuperAdminShell: la barra de pagina (icono + "Consola de Atiende", campana y fecha) la pone el shell.
//
// TODA cifra sale de un endpoint que ya existe y cada uno se pide POR SEPARADO; el que falla pinta su error solo en su
// bloque. Fuentes:
//   - tarjetas, pedidos y costo por dia ........................................ GET /superadmin/consola/resumen
//   - costo por agente y tareas automaticas .................................... GET /superadmin/consola/agentes-actividad
//   - tabla de cuentas .......................................................... GET /superadmin/organizaciones/resumen
// Un campo `null` se pinta "—" con su motivo, nunca 0; una serie sin nada que mostrar dice "Sin datos". Un solo `h1` (el saludo).
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  cn,
  AreaChartSimple,
  BarChartSimple,
  Button,
  Card,
  CeldaConBarra,
  ChartCard,
  ConfirmDialog,
  EstadoError,
  EstadoVacio,
  FilaLista,
  Lista,
  PageContainer,
  PageHeader,
  PillLink,
  Plegado,
  RadioSegmentado,
  Rejilla,
  SectionLabel,
  StatusBadge,
  localeActivo,
  notify,
  statusTone,
  traductorActivo,
  useT,
  conPct,
} from "@atiende/ui";
import type { Clave, DataTableColumna } from "@atiende/ui";
import { comun } from "@atiende/ui/i18n/comun";
import { superadminComun } from "@atiende/ui/i18n/superadmin/comun";
import { superadminConsola } from "@atiende/ui/i18n/superadmin/consola";
import { LogIn, Bot, type LucideIcon } from "lucide-react";
import { TriangleAlert, Coins, Banknote, ShoppingBag } from "@atiende/ui/iconos";
import { CifraConsola, LineaDatos } from "../components/CifraConsola.tsx";
import type { DatoLinea } from "../components/CifraConsola.tsx";
import { TablaConsola } from "../components/TablaConsola.tsx";
import { formatoRelativo } from "../../lib/notificaciones-presentacion.ts";
import { primerNombreOCorreo } from "../../lib/greeting.ts";
import { ORG_STATUS_TONES } from "../lib/status-tones.ts";
import { nombreIa } from "../lib/nombres-ia.ts";
import { PARTE_DIARIO } from "../rutas.ts";
import {
  DIAS_SERIE,
  META_MRR_MXN,
  actividadPorGrupo,
  costoPorAgente,
  fetchAgentesActividad,
  fetchConsolaResumen,
  fetchCuentasResumen,
  fechaHoraCorta,
  rutaExiste,
  saludoMexico,
  usd,
  ventanaSerie,
} from "../lib/consola-client.ts";
import { useCarga } from "../lib/use-carga.ts";
import { useTelefono } from "../lib/use-telefono.ts";
import type { Carga } from "../lib/use-carga.ts";
import type { AgentesActividad, CorridaCron, ConsolaResumen, CuentaResumen } from "../lib/consola-client.ts";
import { fetchImpersonacionJson } from "./Impersonacion.tsx";

const MOTIVO_MINIMO = 20;

// Helpers fuera de React (tarjetas, plurales): traducen al idioma activo; la pagina usa `useT` y se repinta al cambiarlo.
const tr = traductorActivo(comun, superadminComun, superadminConsola);

/** Una serie con todos los dias en cero no dibuja una linea ni barras al piso: se entrega vacia y la grafica dice "Sin datos". */
const soloConDatos = <T extends { readonly valor: number }>(serie: readonly T[]): readonly T[] => (serie.some((p) => p.valor > 0) ? serie : []);

interface Medida {
  readonly value: string;
  readonly nota?: string;
  readonly delta?: { readonly pct: number; readonly bueno: boolean } | null;
  readonly avance?: number;
  readonly meta?: string;
}

type Lectura = Medida | { readonly sinDato: string };

/** Lo que dice el resumen de un campo: dato real, "Cargando…", error del bloque o la razon del campo. Nunca un cero inventado. */
function leer(resumen: Carga<ConsolaResumen>, medir: (r: ConsolaResumen) => Lectura): Lectura {
  if (resumen.estado === "cargando") return { sinDato: tr("comun.cargando") };
  if (resumen.estado === "error") return { sinDato: resumen.mensaje };
  return medir(resumen.data);
}

const enLinea = (id: string, etiqueta: string, m: Lectura): DatoLinea => ("sinDato" in m ? { id, etiqueta, valor: null, razon: m.sinDato } : { id, etiqueta, valor: m.value, nota: m.nota });

const nulo = (razon: string | undefined, porDefecto: string): { readonly sinDato: string } => ({ sinDato: razon ?? porDefecto });
const entero = (n: number): string => n.toLocaleString(localeActivo());
/** Plural del catalogo con la cifra ya formateada (`{n}`), igual que antes: `entero(n)` + la forma que toca. */
const plural = (clave: Clave, n: number): string => tr(clave, { count: n, n: entero(n) });

const AGENTE_CORRIDA_TONOS: Readonly<Record<string, "neutral" | "danger">> = { error: "danger" };

// ---- pagina -----------------------------------------------------------------------------------------------------------

export interface ConsolaResumenProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  /** Nombre completo de la sesion; si falta, el saludo cae al correo (nunca "Usuario"). */
  readonly staffFullName?: string;
  readonly staffEmail?: string;
}

export function SuperAdminConsolaResumenPage({ apiBaseUrl, token, staffFullName, staffEmail }: ConsolaResumenProps) {
  const dep = [apiBaseUrl, token] as const;
  const t = useT(comun, superadminComun, superadminConsola);
  const { carga: resumen, recargar: recargarResumen } = useCarga<ConsolaResumen>(() => fetchConsolaResumen(apiBaseUrl, token), dep, t("superadmin.consola.error.resumen"));
  const { carga: agentes, recargar: recargarAgentes } = useCarga<AgentesActividad>(() => fetchAgentesActividad(apiBaseUrl, token), dep, t("superadmin.consola.error.agentes"));
  const { carga: organizaciones, recargar: recargarOrganizaciones } = useCarga<readonly CuentaResumen[]>(() => fetchCuentasResumen(apiBaseUrl, token), dep, t("superadmin.comun.error.organizaciones"));

  const [params, setParams] = useSearchParams();
  const rango = params.get("rango") === "7" ? "7" : "todo";

  const enTelefono = useTelefono();
  const [entrando, setEntrando] = useState<CuentaResumen | null>(null);

  async function entrar(motivo?: string): Promise<void> {
    if (!entrando) return;
    try {
      await fetchImpersonacionJson(apiBaseUrl, token, "/superadmin/impersonacion/sesiones", { method: "POST", body: JSON.stringify({ organizationId: entrando.id, reason: motivo ?? "" }) });
      notify.success(t("superadmin.consola.impersonacionIniciada", { nombre: entrando.name }));
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("superadmin.consola.error.impersonacion"));
      throw err;
    }
  }

  const nombre = primerNombreOCorreo(staffFullName, staffEmail ?? "");

  const lee = (medir: (d: ConsolaResumen) => Lectura) => leer(resumen, medir);
  const cifra = (testid: string, etiqueta: string, icono: LucideIcon, m: Lectura, oscura = false) =>
    "sinDato" in m ? <CifraConsola testid={testid} icono={icono} etiqueta={etiqueta} valor={null} sinDato={m.sinDato} oscura={oscura} /> : <CifraConsola testid={testid} icono={icono} etiqueta={etiqueta} valor={m.value} nota={m.nota} delta={m.delta} avance={m.avance} meta={m.meta} oscura={oscura} />;

  // ---- las cuatro cifras que mandan; el ingreso dice de donde sale (Facturacion lo calcula con otra fuente) ---------------------
  const principales = (
    <div className="kpis">
      {cifra(
        "kpi-mrr",
        t("superadmin.consola.odometro"),
        Banknote,
        lee((d) => {
          const m = d.mrr.valor;
          if (!m) return nulo(d.mrr.razon, t("superadmin.consola.sinDatoMrr"));
          const total = Math.round(m.totalMxn);
          const avance = Math.min(100, Math.round((total / META_MRR_MXN) * 100));
          const sinPrecio = m.organizacionesSinPrecio > 0 ? ` · ${plural("superadmin.consola.sinPrecio", m.organizacionesSinPrecio)}` : "";
          return { value: `$${entero(total)}`, avance, meta: t("superadmin.consola.meta", { pct: conPct(avance) }), nota: `${t("superadmin.consola.kpi.mrrFuente")}${sinPrecio}` };
        }),
        true,
      )}
      {cifra(
        "stat-card",
        t("superadmin.consola.kpi.gastoIa"),
        Coins,
        lee((d) => {
          const g = d.gastoIa.valor;
          if (!g) return nulo(d.gastoIa.razon, t("superadmin.consola.kpi.sinGastoIa"));
          const dl = g.delta7d.valor;
          const partes = t("superadmin.consola.kpi.llmOtros", { llm: usd(g.llmUsd), otros: usd(g.otrosUsd) });
          // pct null = los 7 dias previos no tienen consumo: "sin periodo comparable", nunca un 0 %. Subir un costo no es "bueno".
          if (dl === null) return { value: usd(g.totalUsd), nota: partes };
          return { value: usd(g.totalUsd), delta: dl.pct === null ? null : { pct: Math.round(dl.pct * 10) / 10, bueno: dl.pct <= 0 }, nota: dl.pct === null ? partes : t("superadmin.consola.kpi.vs7d") };
        }),
      )}
      {cifra(
        "stat-card",
        t("superadmin.consola.kpi.operaciones"),
        ShoppingBag,
        lee((d) => {
          const o = d.operaciones.valor;
          return o ? { value: entero(o.total), nota: t("superadmin.consola.kpi.enTotal") } : nulo(d.operaciones.razon, t("superadmin.consola.kpi.sinOperaciones"));
        }),
      )}
      {/* Tres ramas honestas: no se pudo leer / sin conversaciones hoy / porcentaje con su base. */}
      {cifra(
        "stat-card",
        t("superadmin.consola.kpi.sinHumano"),
        Bot,
        lee((d) => {
          const x = d.resueltasSinHumano.valor;
          if (!x) return nulo(d.resueltasSinHumano.razon, t("superadmin.consola.kpi.sinMetrica"));
          if (x.total === 0 || x.porcentaje === null) return { sinDato: t("superadmin.consola.kpi.sinConversacionesHoy") };
          return { value: conPct(x.porcentaje), nota: t("superadmin.consola.kpi.deTotal", { a: entero(x.resueltas), b: entero(x.total) }) };
        }),
      )}
    </div>
  );

  // ---- las demas, en una linea ----------------------------------------------------------------------------------------------
  const secundarias: readonly DatoLinea[] = [
    enLinea("organizaciones", t("superadmin.consola.kpi.cuentas"), lee((d) => {
      const o = d.organizaciones.valor;
      if (!o) return nulo(d.organizaciones.razon, t("superadmin.consola.kpi.sinOrganizaciones"));
      return { value: entero(o.total), nota: o.demo === 0 ? undefined : o.demo === o.total ? t("superadmin.consola.kpi.soloDemo") : t("superadmin.consola.kpi.demo", { n: String(o.demo) }) };
    })),
    enLinea("sucursales", t("superadmin.consola.kpi.sucursales"), lee((d) => (d.sucursales.valor === null ? nulo(d.sucursales.razon, t("superadmin.consola.kpi.sinSucursales")) : { value: entero(d.sucursales.valor) }))),
    enLinea("usuarios", t("superadmin.consola.kpi.usuarios"), lee((d) => {
      const u = d.usuarios.valor;
      return u ? { value: entero(u.total), nota: t("superadmin.consola.kpi.equipo", { staff: entero(u.staff), plataforma: entero(u.superadmins) }) } : nulo(d.usuarios.razon, t("superadmin.consola.kpi.sinUsuarios"));
    })),
    enLinea("whatsapp", t("superadmin.consola.kpi.whatsapp"), lee((d) => (d.conversacionesWa.valor ? { value: entero(d.conversacionesWa.valor.total) } : nulo(d.conversacionesWa.razon, t("superadmin.consola.kpi.sinConversaciones"))))),
    enLinea("voz", t("superadmin.consola.kpi.voz"), lee((d) => (d.vozMinutos.valor === null ? nulo(d.vozMinutos.razon, t("superadmin.consola.kpi.sinVoz")) : { value: `${d.vozMinutos.valor.toLocaleString(localeActivo(), { maximumFractionDigits: 1 })} min` }))),
    enLinea("tokens", t("superadmin.consola.kpi.tokens"), lee((d) => {
      const tk = d.tokens.valor;
      return tk ? { value: entero(tk.total), nota: t("superadmin.consola.kpi.entradaSalida", { entrada: entero(tk.entrada), salida: entero(tk.salida) }) } : nulo(d.tokens.razon, t("superadmin.consola.kpi.sinTokens"));
    })),
  ];

  // ---- lo roto primero ----------------------------------------------------------------------------------------------------------
  const corridas = agentes.estado === "ok" ? (agentes.data.ultimaCorrida.valor ?? []) : [];
  // La que lleva más fallos seguidos manda; las demás fallidas van en la tarjeta de tareas.
  const falla = corridas.filter((c) => c.estado === "error").sort((a, b) => b.fallosConsecutivos - a.fallosConsecutivos)[0];

  // ---- pildoras: solo hacia rutas que existen en rutas.ts ----------------------------------------------------------------
  const acciones = (
    <>
      {rutaExiste("/superadmin/analitica") && <PillLink to="/superadmin/analitica">{t("superadmin.consola.pill.analitica")}</PillLink>}
      {rutaExiste("/superadmin/costos-facturacion") && <PillLink to="/superadmin/costos-facturacion?tab=consumo">{t("superadmin.consola.pill.costos")}</PillLink>}
      <PillLink to={PARTE_DIARIO}>{t("superadmin.consola.pill.parte")}</PillLink>
    </>
  );

  const dias = rango === "7" ? 7 : DIAS_SERIE;
  const etiquetaRango = t("superadmin.consola.rango.ultimos", { d: dias });
  const subtituloCosto = `US$ · ${etiquetaRango}`; // i18n-ignorar: moneda, igual en los dos idiomas

  return (
    <PageContainer padding="none" size="xl" className="[&>*]:min-w-0">
      <PageHeader titulo={`${saludoMexico()}, ${nombre}`} descripcion={t("superadmin.consola.subtitulo")} acciones={acciones} />
      {falla ? <FallaPrincipal corrida={falla} /> : null}
      {principales}
      {resumen.estado === "ok" ? (
        enTelefono ? (
          <Plegado titulo={t("superadmin.consola.masCifras")} cuenta={secundarias.length}>
            <LineaDatos datos={secundarias} aria={t("superadmin.consola.masCifras")} />
          </Plegado>
        ) : (
          <LineaDatos datos={secundarias} aria={t("superadmin.consola.masCifras")} />
        )
      ) : null}
      <Rejilla cols="g21">
        <BloqueOrganizaciones organizaciones={organizaciones} onReintentar={recargarOrganizaciones} onEntrar={setEntrando} />
        <BloqueCorridas agentes={agentes} principal={falla?.cron ?? null} onReintentar={recargarAgentes} />
      </Rejilla>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionLabel>{t("superadmin.consola.actividad")}</SectionLabel>
        <RadioSegmentado
          name="resumen-dias"
          label={t("superadmin.consola.rango.etiqueta")}
          value={rango}
          onChange={(v) => setParams(v === "7" ? { rango: "7" } : {}, { replace: true })}
          opciones={[
            { id: "7", rotulo: t("superadmin.consola.rango.dias", { d: 7 }) },
            { id: "todo", rotulo: t("superadmin.consola.rango.dias", { d: DIAS_SERIE }) },
          ]}
        />
      </div>
      <div className="grid g2">
        <ChartCard titulo={t("superadmin.consola.grafica.operaciones")} subtitulo={etiquetaRango.charAt(0).toUpperCase() + etiquetaRango.slice(1)} tamano="S">
          {resumen.estado === "cargando" && <p className="min-h-[200px] text-xs text-muted-foreground">{t("superadmin.consola.grafica.cargandoOperaciones")}</p>}
          {resumen.estado === "error" && <EstadoError compacto mensaje={resumen.mensaje} onReintentar={recargarResumen} />}
          {resumen.estado === "ok" &&
            (resumen.data.operaciones.valor ? (
              <BarChartSimple
                hi={ventanaSerie(resumen.data.operaciones.valor.serie14d, rango).length - 1}
                datos={soloConDatos(ventanaSerie(resumen.data.operaciones.valor.serie14d, rango).map((p) => ({ dia: p.dia, valor: p.cantidad })))}
                etiquetaValor={(v) => t("superadmin.consola.grafica.nOperaciones", { n: entero(v) })}
                alto={200}
                sinDatos={t("superadmin.consola.grafica.sinDatosDias")}
              />
            ) : (
              <p className="text-xs text-muted-foreground">{resumen.data.operaciones.razon ?? t("superadmin.consola.kpi.sinOperaciones")}</p>
            ))}
        </ChartCard>
        <ChartCard titulo={t("superadmin.consola.grafica.costo")} subtitulo={subtituloCosto} tamano="S">
          {resumen.estado === "cargando" && <p className="min-h-[200px] text-xs text-muted-foreground">{t("superadmin.consola.grafica.cargandoCosto")}</p>}
          {resumen.estado === "error" && <EstadoError compacto mensaje={resumen.mensaje} onReintentar={recargarResumen} />}
          {resumen.estado === "ok" &&
            (resumen.data.gastoIa.valor?.serie14d.valor ? (
              <AreaChartSimple
                datos={soloConDatos(ventanaSerie(resumen.data.gastoIa.valor.serie14d.valor, rango).map((p) => ({ dia: p.dia, valor: p.usd })))}
                etiquetaValor={usd}
                sinDatos={t("superadmin.consola.grafica.sinDatosDias")}
              />
            ) : (
              <p className="text-xs text-muted-foreground">{resumen.data.gastoIa.valor?.serie14d.razon ?? resumen.data.gastoIa.razon ?? t("superadmin.consola.grafica.sinCosto")}</p>
            ))}
        </ChartCard>
      </div>

      <BloqueAgentes agentes={agentes} onReintentar={recargarAgentes} />

      <ConfirmDialog
        open={entrando !== null}
        onOpenChange={(open) => !open && setEntrando(null)}
        titulo={entrando ? t("superadmin.comun.entrarA", { nombre: entrando.name }) : t("superadmin.comun.entrar")}
        descripcion={t("superadmin.consola.entrar.descripcion")}
        confirmar={t("superadmin.comun.entrar")}
        campo={{
          etiqueta: t("superadmin.comun.col.motivo"),
          multilinea: true,
          minLength: MOTIVO_MINIMO,
          maxLength: 500,
          ayuda: t("superadmin.comun.motivoAyuda", { n: MOTIVO_MINIMO }),
          placeholder: t("superadmin.consola.entrar.placeholder"),
        }}
        onConfirm={entrar}
      />
    </PageContainer>
  );
}

// ---- bloques ------------------------------------------------------------------------------------------------------------

/** Cuanto ha costado cada agente: su linea real con enlace a su ficha y, en gris, el resto de los usos. */
function BloqueAgentes({ agentes, onReintentar }: { agentes: Carga<AgentesActividad>; onReintentar: () => void }) {
  const t = useT(superadminComun, superadminConsola);
  const filas = agentes.estado === "ok" ? agentes.data.agentes.valor : null;
  const grupos = filas ? actividadPorGrupo(filas) : [];
  const nombres = new Set(grupos.map((g) => g.grupo.nombre));
  const otros = filas ? costoPorAgente(filas).filter((s) => !nombres.has(s.etiqueta)) : [];
  return (
    <ChartCard titulo={t("superadmin.consola.grafica.costoAgente")} subtitulo={t("superadmin.consola.grafica.historicoUsd")} tamano="S">
      {agentes.estado === "cargando" && <p className="text-xs text-muted-foreground">{t("superadmin.consola.grafica.cargandoAgentes")}</p>}
      {agentes.estado === "error" && <EstadoError compacto mensaje={agentes.mensaje} onReintentar={onReintentar} />}
      {agentes.estado === "ok" && filas === null && <p className="text-xs text-muted-foreground">{agentes.data.agentes.razon ?? t("superadmin.consola.grafica.sinAgentes")}</p>}
      {filas && (
        <Lista>
          {grupos.map(({ grupo, llamadas, costoUsd }) => (
            <FilaLista
              key={grupo.clave}
              to={grupo.ruta}
              titulo={grupo.nombre}
              sub={llamadas > 0 ? t("superadmin.consola.llamadas", { n: entero(llamadas), costo: usd(costoUsd) }) : t("superadmin.consola.sinCorridasRegistradas")}
            />
          ))}
          {otros.map((o) => (
            <li key={o.etiqueta} className="flex items-center justify-between gap-3 py-2.5 text-ui text-muted-foreground">
              <span>{o.etiqueta}</span>
              <span className="tabular-nums">{usd(o.valor)}</span>
            </li>
          ))}
        </Lista>
      )}
    </ChartCard>
  );
}

/** Lo que falló, arriba de todo: qué tarea, hace cuánto, cuántas veces seguidas y a dónde ir. */
function FallaPrincipal({ corrida }: { corrida: CorridaCron }) {
  const t = useT(superadminComun, superadminConsola);
  const cuando = corrida.terminoEn ? formatoRelativo(corrida.terminoEn) : null;
  const seguidos = corrida.fallosConsecutivos > 1 ? t("superadmin.consola.falla.seguidos", { count: corrida.fallosConsecutivos }) : null;
  return (
    <Card data-testid="aviso-falla" className="flex flex-col gap-4 border-destructive/40 p-[18px] sm:flex-row sm:items-center sm:p-6">
      <span aria-hidden="true" className="flex size-12 shrink-0 items-center justify-center rounded-full bg-destructive text-white">
        <TriangleAlert className="size-6" strokeWidth={1.75} />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="m-0 font-display text-xl font-semibold text-foreground" title={corrida.nombre}>{t("superadmin.consola.falla.titulo", { tarea: nombreIa(corrida.cron) })}</h2>
        <p className="m-0 mt-1 text-ui text-muted-foreground">{[cuando, seguidos].filter(Boolean).join(" · ")}</p>
      </div>
      <Button asChild className="max-sm:min-h-11">
        <Link to="/superadmin/operacion?tab=salud">{t("superadmin.consola.falla.revisar")}</Link>
      </Button>
    </Card>
  );
}

/** Tareas automaticas: solo las que no van bien (menos la que ya encabeza la pagina); las demas, plegadas y en orden. */
function BloqueCorridas({ agentes, principal, onReintentar }: { agentes: Carga<AgentesActividad>; principal: string | null; onReintentar: () => void }) {
  const t = useT(superadminComun, superadminConsola);
  const corridas = agentes.estado === "ok" ? agentes.data.ultimaCorrida.valor : null;
  const bien = (corridas ?? []).filter((c) => c.estado === "ok");
  const malas = (corridas ?? []).filter((c) => c.estado !== "ok" && c.cron !== principal);
  return (
    <Card className={cn("p-[18px]", agentes.estado === "cargando" && "min-h-[238px]")} role="region" aria-labelledby="resumen-ultima-corrida">
      <div className="flex items-center justify-between gap-3">
        <SectionLabel id="resumen-ultima-corrida">{t("superadmin.consola.corrida.titulo")}</SectionLabel>
        <Link to="/superadmin/operacion?tab=salud" className="toque text-xs font-medium text-primary underline-offset-2 hover:underline">
          {t("superadmin.consola.corrida.verDetalle")}
        </Link>
      </div>
      <div className="mt-2">
        {agentes.estado === "cargando" && <p className="text-xs text-muted-foreground">{t("superadmin.consola.corrida.cargando")}</p>}
        {agentes.estado === "error" && <EstadoError compacto mensaje={agentes.mensaje} onReintentar={onReintentar} />}
        {agentes.estado === "ok" && corridas === null && <p className="text-xs text-muted-foreground">{agentes.data.ultimaCorrida.razon ?? t("superadmin.consola.corrida.sinDato")}</p>}
        {corridas !== null && corridas.length === 0 && <EstadoVacio compacto titulo={t("superadmin.consola.corrida.vacioTitulo")} mensaje={t("superadmin.consola.corrida.vacio")} />}
        {corridas !== null && corridas.length > 0 && (
          <>
            {malas.length > 0 ? <ul>{malas.map((c) => <FilaCorrida key={c.cron} corrida={c} />)}</ul> : null}
            {bien.length > 0 ? (
              <Plegado titulo={t(principal ? "superadmin.consola.corrida.demas" : "superadmin.consola.corrida.todas")} cuenta={bien.length}>
                <ul>{bien.map((c) => <FilaCorrida key={c.cron} corrida={c} />)}</ul>
              </Plegado>
            ) : null}
          </>
        )}
      </div>
    </Card>
  );
}

function FilaCorrida({ corrida }: { corrida: CorridaCron }) {
  const t = useT(superadminComun, superadminConsola);
  const cuando = fechaHoraCorta(corrida.terminoEn);
  return (
    <li className="flex items-center justify-between gap-3 border-t border-border py-2">
      <span className="min-w-0">
        <span className="block truncate text-ui text-foreground" title={corrida.nombre}>{nombreIa(corrida.cron)}</span>
        <span className="block text-xs text-muted-foreground">{cuando ?? t("superadmin.consola.sinCorridasRegistradas")}</span>
      </span>
      {cuando !== null && corrida.estado !== "ok" && (
        <StatusBadge tone={AGENTE_CORRIDA_TONOS[corrida.estado] ?? "neutral"}>
          {corrida.estado === "error" ? t("superadmin.consola.corrida.fallo") : corrida.estado}
        </StatusBadge>
      )}
    </li>
  );
}

function CeldaCuenta({ campo, formato }: { campo: { readonly valor: number | null; readonly razon: string | null }; formato: (n: number) => string }) {
  if (campo.valor === null) {
    return (
      <span className="text-muted-foreground" title={campo.razon ?? undefined}>
        —
      </span>
    );
  }
  return <span className="tabular-nums">{formato(campo.valor)}</span>;
}

/** Todas las cuentas de un vistazo, con lo que si se mide por cuenta. */
function BloqueOrganizaciones({ organizaciones, onReintentar, onEntrar }: { organizaciones: Carga<readonly CuentaResumen[]>; onReintentar: () => void; onEntrar: (o: CuentaResumen) => void }) {
  const t = useT(superadminComun, superadminConsola);
  const filas = organizaciones.estado === "ok" ? organizaciones.data : [];
  const estado = (o: CuentaResumen) => <StatusBadge tone={statusTone(ORG_STATUS_TONES, o.status)}>{t(`superadmin.comun.estadoOrg.${o.status}`)}</StatusBadge>;
  const entrar = (o: CuentaResumen) => (
    <Button variant="outline" size="sm" className="gap-1.5" aria-label={t("superadmin.comun.entrarA", { nombre: o.name })} onClick={() => onEntrar(o)}>
      <LogIn className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
      {t("superadmin.comun.entrar")}
    </Button>
  );
  const medida = (campo: CuentaResumen["pedidos30d"], texto: (n: number) => string) => (campo.valor === null ? "—" : texto(campo.valor));
  const costoMayor = Math.max(0, ...filas.map((o) => o.costoIa30dUsd.valor ?? 0));
  const columnas: readonly DataTableColumna<CuentaResumen>[] = [
    { id: "cuenta", encabezado: t("superadmin.comun.col.organizacion"), principal: true, valorOrden: (o) => o.name, celda: (o) => <span className="block max-w-[260px] truncate font-medium text-foreground lg:max-w-[420px]" title={o.name}>{o.name}</span> },
    {
      id: "estado",
      encabezado: t("superadmin.comun.col.estado"),
      valorOrden: (o) => o.status,
      celda: estado,
    },
    { id: "pedidos", encabezado: t("superadmin.consola.cuentas.col.pedidos"), alinear: "right", valorOrden: (o) => o.pedidos30d.valor, celda: (o) => <span data-col="pedidos"><CeldaCuenta campo={o.pedidos30d} formato={entero} /></span> },
    {
      id: "costo",
      encabezado: t("superadmin.consola.cuentas.col.costoIa"),
      alinear: "right",
      valorOrden: (o) => o.costoIa30dUsd.valor,
      celda: (o) => (
        <span data-col="costo-ia" title={o.costoIa30dUsd.razon ?? undefined}>
          <CeldaConBarra valor={o.costoIa30dUsd.valor} max={costoMayor} texto={usd(o.costoIa30dUsd.valor ?? 0)} />
        </span>
      ),
    },
    { id: "acciones", encabezado: <span className="sr-only">{t("superadmin.comun.entrar")}</span>, etiqueta: "", alinear: "right", celda: entrar },
  ];
  return (
    <Card data-cuerpo="" className="p-[18px]" role="region" aria-labelledby="resumen-organizaciones">
      <SectionLabel id="resumen-organizaciones">{t("superadmin.consola.cuentas.titulo")}</SectionLabel>
      <div className="mt-2">
        {organizaciones.estado === "cargando" && <p className="text-xs text-muted-foreground">{t("superadmin.comun.cargandoOrganizaciones")}</p>}
        {organizaciones.estado === "error" && <EstadoError compacto mensaje={organizaciones.mensaje} onReintentar={onReintentar} />}
        {organizaciones.estado === "ok" && (
          <TablaConsola
            telefono={(o) => ({
              titulo: o.name,
              marca: o.status === "active" ? null : estado(o),
              sub: `${medida(o.pedidos30d, (n) => t("superadmin.consola.grafica.nOperaciones", { n: entero(n) }))} · ${medida(o.costoIa30dUsd, usd)} · ${t("superadmin.consola.rango.dias", { d: 30 })}`,
              fin: entrar(o),
            })}
            etiqueta={t("superadmin.consola.cuentas.titulo")}
            columnas={columnas}
            filas={filas}
            obtenerId={(o) => o.id}
            atributosFila={(o) => ({ "data-cuenta": o.slug })}
            paginacion={filas.length > 10 ? { tamano: 10 } : false}
            vacio={{ titulo: t("superadmin.consola.orgs.vacioTitulo"), mensaje: t("superadmin.consola.orgs.vacio") }}
          />
        )}
      </div>
    </Card>
  );
}
