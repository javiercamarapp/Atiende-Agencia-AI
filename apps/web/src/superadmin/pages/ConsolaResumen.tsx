// Resumen de la consola de superadmin (raiz /superadmin): la composicion del Resumen de Likida con las piezas de
// @atiende/ui (StatCard, PillLink, DataTable, kit de graficas).
// Vive DENTRO de SuperAdminShell: la barra de pagina (icono + "Consola de Atiende", campana y fecha) la pone el shell.
//
// TODA cifra sale de un endpoint que ya existe y cada uno se pide POR SEPARADO; el que falla pinta su error solo en su
// bloque. Fuentes:
//   - tarjetas, pedidos y costo por dia ........................................ GET /superadmin/consola/resumen
//   - costo por agente y tareas automaticas .................................... GET /superadmin/consola/agentes-actividad
//   - tabla de cuentas .......................................................... GET /superadmin/organizaciones/resumen
// Un campo `null` se pinta "—" con su motivo, nunca 0; una serie sin nada que mostrar dice "Sin datos". Un solo `h1` (el saludo).
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AreaChartSimple,
  BarChartSimple,
  Button,
  Card,
  ChartCard,
  CifraTexto,
  ConfirmDialog,
  DataTable,
  Dona,
  EstadoError,
  EstadoVacio,
  PageContainer,
  PageHeader,
  PillLink,
  Progreso,
  RadioSegmentado,
  SectionLabel,
  StatCard,
  StatusBadge,
  localeActivo,
  notify,
  statusTone,
  traductorActivo,
  useT,
} from "@atiende/ui";
import type { Clave, DataTableColumna } from "@atiende/ui";
import { comun } from "@atiende/ui/i18n/comun";
import { superadminComun } from "@atiende/ui/i18n/superadmin/comun";
import { superadminConsola } from "@atiende/ui/i18n/superadmin/consola";
import {
  BadgeDollarSign,
  Building2,
  Bot,
  ChevronRight,
  Cpu,
  LogIn,
  MessageCircle,
  MessagesSquare,
  Phone,
  Store,
  Users,
  Workflow,
} from "lucide-react";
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
import type { AgentesActividad, CorridaCron, ConsolaResumen, CuentaResumen } from "../lib/consola-client.ts";
import { fetchImpersonacionJson } from "./Impersonacion.tsx";

const MOTIVO_MINIMO = 20;

// Helpers fuera de React (tarjetas, plurales): traducen al idioma activo; la pagina usa `useT` y se repinta al cambiarlo.
const tr = traductorActivo(comun, superadminComun, superadminConsola);

// ---- carga independiente por bloque ---------------------------------------------------------------------------------

type Carga<T> = { readonly estado: "cargando" } | { readonly estado: "ok"; readonly data: T } | { readonly estado: "error"; readonly mensaje: string };

function useCarga<T>(cargar: () => Promise<T>, dependencias: readonly unknown[], mensajeVacio: string): { carga: Carga<T>; recargar: () => void } {
  const [carga, setCarga] = useState<Carga<T>>({ estado: "cargando" });
  const [intento, setIntento] = useState(0);
  useEffect(() => {
    let cancelado = false;
    setCarga({ estado: "cargando" });
    cargar()
      .then((data) => {
        if (!cancelado) setCarga({ estado: "ok", data });
      })
      .catch((err) => {
        if (!cancelado) setCarga({ estado: "error", mensaje: err instanceof Error && err.message ? err.message : mensajeVacio });
      });
    return () => {
      cancelado = true;
    };
    // `cargar` se recrea en cada render: la identidad de la carga la fijan `dependencias`.
  }, [intento, ...dependencias]);
  return { carga, recargar: () => setIntento((n) => n + 1) };
}

/** Una serie con todos los dias en cero no dibuja una linea ni barras al piso: se entrega vacia y la grafica dice "Sin datos". */
const soloConDatos = <T extends { readonly valor: number }>(serie: readonly T[]): readonly T[] => (serie.some((p) => p.valor > 0) ? serie : []);

interface Medida {
  readonly value: string;
  readonly nota?: string;
  readonly delta?: { readonly pct: number; readonly bueno: boolean } | null;
  readonly deltaNota?: string;
}

type Icono = typeof Building2;

/** Una `StatCard` a partir del resumen: dato real, "Cargando…", error del bloque o "—" + razon del campo. Nunca un cero inventado. */
function tarjeta(resumen: Carga<ConsolaResumen>, clave: string, icon: Icono, label: string, medir: (r: ConsolaResumen) => Medida | { readonly sinDato: string }) {
  if (resumen.estado === "cargando") return <StatCard key={clave} variante="neutra" icon={icon} label={label} value="—" sinDato={tr("comun.cargando")} />;
  if (resumen.estado === "error") return <StatCard key={clave} variante="neutra" icon={icon} label={label} value="—" sinDato={tr("superadmin.comun.noSePudoCargar", { mensaje: resumen.mensaje })} />;
  const m = medir(resumen.data);
  if ("sinDato" in m) return <StatCard key={clave} variante="neutra" icon={icon} label={label} value="—" sinDato={m.sinDato} />;
  return <StatCard key={clave} variante="neutra" icon={icon} label={label} value={m.value} nota={m.nota} delta={m.delta} deltaNota={m.deltaNota} />;
}

const nulo = (razon: string | undefined, porDefecto: string): { readonly sinDato: string } => ({ sinDato: razon ?? porDefecto });
const entero = (n: number): string => n.toLocaleString(localeActivo());
/** Plural del catalogo con la cifra ya formateada (`{n}`), igual que antes: `entero(n)` + la forma que toca. */
const plural = (clave: Clave, n: number): string => tr(clave, { count: n, n: entero(n) });

const AGENTE_CORRIDA_TONOS: Readonly<Record<string, "success" | "danger">> = { ok: "success", error: "danger" };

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

  // ---- MRR contra la meta --------------------------------------------------------------------------------
  const mrr = resumen.estado === "ok" ? resumen.data.mrr : null;
  const mrrMxn = mrr?.valor ? Math.round(mrr.valor.totalMxn) : null;
  const sinPrecio = mrr?.valor?.organizacionesSinPrecio ?? 0;
  const sinDatoMrr =
    resumen.estado === "error" ? t("superadmin.comun.noSePudoCargar", { mensaje: resumen.mensaje }) : resumen.estado === "cargando" ? t("comun.cargando") : (mrr?.razon ?? t("superadmin.consola.sinDatoMrr"));
  const avance = mrrMxn === null ? null : Math.min(100, Math.round((mrrMxn / META_MRR_MXN) * 100));
  const destacado = (
    <div key="mrr" className="kpi dark h-full" data-testid="kpi-mrr">
      <span className="kpi-l">{t("superadmin.consola.odometro")}</span>
      <b className="kpi-v">{mrrMxn === null ? <span className="sd">—</span> : <CifraTexto texto={`$${entero(mrrMxn)}`} />}</b>
      {avance === null ? null : <Progreso valor={avance} etiqueta={t("superadmin.consola.odometro")} />}
      <span className="kpi-s">{mrrMxn === null ? sinDatoMrr : `${avance} % ${t("superadmin.consola.movilMeta")}${sinPrecio > 0 ? ` · ${plural("superadmin.consola.sinPrecio", sinPrecio)}` : ""}`}</span>
    </div>
  );

  // ---- MRR y 9 StatCards ----------------------------------------------------------------------------------------------------
  const kpis: ReactNode[] = [
    destacado,
    tarjeta(resumen, "organizaciones", Building2, t("superadmin.comun.organizaciones"), (d) => {
      const o = d.organizaciones.valor;
      if (!o) return nulo(d.organizaciones.razon, t("superadmin.consola.kpi.sinOrganizaciones"));
      return { value: entero(o.total), nota: o.demo === 0 ? undefined : o.demo === o.total ? t("superadmin.consola.kpi.soloDemo") : t("superadmin.consola.kpi.demo", { n: String(o.demo) }) };
    }),
    tarjeta(resumen, "gasto-ia", BadgeDollarSign, t("superadmin.consola.kpi.gastoIa"), (d) => {
      const g = d.gastoIa.valor;
      if (!g) return nulo(d.gastoIa.razon, t("superadmin.consola.kpi.sinGastoIa"));
      const dl = g.delta7d.valor;
      // pct null = los 7 dias previos no tienen consumo: "sin periodo comparable", nunca un 0 %. Subir un costo no es "bueno".
      const delta = dl === null ? undefined : dl.pct === null ? null : { pct: Math.round(dl.pct * 10) / 10, bueno: dl.pct <= 0 };
      return { value: usd(g.totalUsd), delta, deltaNota: t("superadmin.consola.kpi.vs7d"), nota: delta === undefined ? t("superadmin.consola.kpi.llmOtros", { llm: usd(g.llmUsd), otros: usd(g.otrosUsd) }) : undefined };
    }),
    tarjeta(resumen, "tokens", Cpu, t("superadmin.consola.kpi.tokens"), (d) => {
      const tk = d.tokens.valor;
      if (!tk) return nulo(d.tokens.razon, t("superadmin.consola.kpi.sinTokens"));
      return { value: entero(tk.total), nota: t("superadmin.consola.kpi.entradaSalida", { entrada: entero(tk.entrada), salida: entero(tk.salida) }) };
    }),
    tarjeta(resumen, "operaciones", Workflow, t("superadmin.consola.kpi.operaciones"), (d) => {
      const o = d.operaciones.valor;
      if (!o) return nulo(d.operaciones.razon, t("superadmin.consola.kpi.sinOperaciones"));
      return { value: entero(o.total), nota: t("superadmin.consola.kpi.enTotal") };
    }),
    tarjeta(resumen, "voz", Phone, t("superadmin.consola.kpi.voz"), (d) => {
      const v = d.vozMinutos.valor;
      if (v === null) return nulo(d.vozMinutos.razon, t("superadmin.consola.kpi.sinVoz"));
      return { value: `${v.toLocaleString(localeActivo(), { maximumFractionDigits: 1 })} min`, nota: t("superadmin.consola.kpi.vozNota") };
    }),
    tarjeta(resumen, "sucursales", Store, t("superadmin.consola.kpi.sucursales"), (d) => {
      const s = d.sucursales.valor;
      if (s === null) return nulo(d.sucursales.razon, t("superadmin.consola.kpi.sinSucursales"));
      return { value: entero(s), nota: t("superadmin.consola.kpi.activas") };
    }),
    tarjeta(resumen, "usuarios", Users, t("superadmin.consola.kpi.usuarios"), (d) => {
      const u = d.usuarios.valor;
      if (!u) return nulo(d.usuarios.razon, t("superadmin.consola.kpi.sinUsuarios"));
      return { value: entero(u.total), nota: t("superadmin.consola.kpi.equipo", { staff: entero(u.staff), plataforma: entero(u.superadmins) }) };
    }),
    tarjeta(resumen, "whatsapp", MessageCircle, t("superadmin.consola.kpi.whatsapp"), (d) => {
      const w = d.conversacionesWa.valor;
      if (!w) return nulo(d.conversacionesWa.razon, t("superadmin.consola.kpi.sinConversaciones"));
      return { value: entero(w.total), nota: t("superadmin.consola.kpi.enTotal") };
    }),
    // Tres ramas honestas: no se pudo leer / sin conversaciones hoy / "X de N".
    tarjeta(resumen, "sin-humano", MessagesSquare, t("superadmin.consola.kpi.sinHumano"), (d) => {
      const x = d.resueltasSinHumano.valor;
      if (!x) return nulo(d.resueltasSinHumano.razon, t("superadmin.consola.kpi.sinMetrica"));
      if (x.total === 0) return { value: t("superadmin.consola.kpi.deTotal", { a: "0", b: "0" }), nota: t("superadmin.consola.kpi.sinConversacionesHoy") };
      return { value: t("superadmin.consola.kpi.deTotal", { a: entero(x.resueltas), b: entero(x.total) }), nota: x.porcentaje === null ? undefined : `${x.porcentaje} %` };
    }),
  ];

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
      <div className="kpis k5">{kpis}</div>
      <BloqueOrganizaciones organizaciones={organizaciones} onReintentar={recargarOrganizaciones} onEntrar={setEntrando} />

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
        <ChartCard titulo={t("superadmin.consola.grafica.operaciones")} subtitulo={etiquetaRango} tamano="S">
          {resumen.estado === "cargando" && <p className="text-xs text-muted-foreground">{t("superadmin.consola.grafica.cargandoOperaciones")}</p>}
          {resumen.estado === "error" && <EstadoError compacto mensaje={t("superadmin.comun.noSePudoCargar", { mensaje: resumen.mensaje })} onReintentar={recargarResumen} />}
          {resumen.estado === "ok" &&
            (resumen.data.operaciones.valor ? (
              <BarChartSimple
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
          {resumen.estado === "cargando" && <p className="text-xs text-muted-foreground">{t("superadmin.consola.grafica.cargandoCosto")}</p>}
          {resumen.estado === "error" && <EstadoError compacto mensaje={t("superadmin.comun.noSePudoCargar", { mensaje: resumen.mensaje })} onReintentar={recargarResumen} />}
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

      <div className="grid g12">
        <BloqueAgentes agentes={agentes} onReintentar={recargarAgentes} />
        <BloqueCorridas agentes={agentes} onReintentar={recargarAgentes} />
      </div>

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

/** Cuanto ha costado cada agente (dona) y, abajo, su linea real con enlace a su ficha. */
function BloqueAgentes({ agentes, onReintentar }: { agentes: Carga<AgentesActividad>; onReintentar: () => void }) {
  const t = useT(superadminComun, superadminConsola);
  const filas = agentes.estado === "ok" ? agentes.data.agentes.valor : null;
  return (
    <ChartCard titulo={t("superadmin.consola.grafica.costoAgente")} subtitulo={t("superadmin.consola.grafica.historicoUsd")} tamano="S">
      {agentes.estado === "cargando" && <p className="text-xs text-muted-foreground">{t("superadmin.consola.grafica.cargandoAgentes")}</p>}
      {agentes.estado === "error" && <EstadoError compacto mensaje={t("superadmin.comun.noSePudoCargar", { mensaje: agentes.mensaje })} onReintentar={onReintentar} />}
      {agentes.estado === "ok" && filas === null && <p className="text-xs text-muted-foreground">{agentes.data.agentes.razon ?? t("superadmin.consola.grafica.sinAgentes")}</p>}
      {filas && (
        <div className="grid gap-3">
          <Dona segmentos={costoPorAgente(filas)} formato={usd} sinDatos={t("superadmin.consola.grafica.sinCostoAgente")} />
          {actividadPorGrupo(filas).map(({ grupo, llamadas, costoUsd }) => (
            <Link key={grupo.clave} to={grupo.ruta} className="sub flex items-center gap-2.5 transition-colors hover:bg-canvas">
              <Bot aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
              <span className="min-w-0 flex-1">
                <span className="block text-ui font-medium text-foreground">{grupo.nombre}</span>
                <span className="block text-xs text-muted-foreground">{llamadas > 0 ? t("superadmin.consola.llamadas", { n: entero(llamadas), costo: usd(costoUsd) }) : t("superadmin.consola.sinCorridasRegistradas")}</span>
              </span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
            </Link>
          ))}
        </div>
      )}
    </ChartCard>
  );
}

/** Las que fallaron van primero; el resto conserva el orden del servidor. */
const fallidasPrimero = (corridas: readonly CorridaCron[]): readonly CorridaCron[] => [...corridas].sort((a, b) => Number(b.estado === "error") - Number(a.estado === "error"));

/** Tareas automaticas de la plataforma: nombre, ultima ejecucion y resultado, en una linea cada una. */
function BloqueCorridas({ agentes, onReintentar }: { agentes: Carga<AgentesActividad>; onReintentar: () => void }) {
  const t = useT(superadminComun, superadminConsola);
  const corridas = agentes.estado === "ok" ? agentes.data.ultimaCorrida.valor : null;
  return (
    <Card className="p-[18px]" role="region" aria-labelledby="resumen-ultima-corrida">
      <div className="flex items-center justify-between gap-3">
        <SectionLabel id="resumen-ultima-corrida">{t("superadmin.consola.corrida.titulo")}</SectionLabel>
        <Link to="/superadmin/operacion?tab=salud" className="text-xs font-medium text-primary underline-offset-2 hover:underline">
          {t("superadmin.consola.corrida.verDetalle")}
        </Link>
      </div>
      <div className="mt-2">
        {agentes.estado === "cargando" && <p className="text-xs text-muted-foreground">{t("superadmin.consola.corrida.cargando")}</p>}
        {agentes.estado === "error" && <EstadoError compacto mensaje={t("superadmin.comun.noSePudoCargar", { mensaje: agentes.mensaje })} onReintentar={onReintentar} />}
        {agentes.estado === "ok" && corridas === null && <p className="text-xs text-muted-foreground">{agentes.data.ultimaCorrida.razon ?? t("superadmin.consola.corrida.sinDato")}</p>}
        {corridas !== null && corridas.length === 0 && <EstadoVacio compacto titulo={t("superadmin.consola.corrida.vacioTitulo")} mensaje={t("superadmin.consola.corrida.vacio")} />}
        {corridas !== null && corridas.length > 0 && (
          <ul className="grid gap-x-6 lg:grid-cols-2">
            {fallidasPrimero(corridas).map((c) => (
              <FilaCorrida key={c.cron} corrida={c} />
            ))}
          </ul>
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
      {cuando !== null && (
        <StatusBadge tone={AGENTE_CORRIDA_TONOS[corrida.estado] ?? "neutral"}>
          {corrida.estado === "ok" ? t("superadmin.consola.corrida.ok") : corrida.estado === "error" ? t("superadmin.consola.corrida.fallo") : corrida.estado}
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
  const columnas: readonly DataTableColumna<CuentaResumen>[] = [
    { id: "cuenta", encabezado: t("superadmin.comun.col.organizacion"), principal: true, valorOrden: (o) => o.name, celda: (o) => <span className="block max-w-[260px] truncate font-medium text-foreground lg:max-w-[420px]" title={o.name}>{o.name}</span> },
    {
      id: "estado",
      encabezado: t("superadmin.comun.col.estado"),
      valorOrden: (o) => o.status,
      celda: (o) => <StatusBadge tone={statusTone(ORG_STATUS_TONES, o.status)}>{t(o.status === "active" ? "superadmin.comun.estadoOrg.active" : o.status === "suspended" ? "superadmin.comun.estadoOrg.suspended" : "superadmin.comun.estadoOrg.trial")}</StatusBadge>,
    },
    { id: "pedidos", encabezado: t("superadmin.consola.cuentas.col.pedidos"), alinear: "right", valorOrden: (o) => o.pedidos30d.valor, celda: (o) => <span data-col="pedidos"><CeldaCuenta campo={o.pedidos30d} formato={entero} /></span> },
    { id: "costo", encabezado: t("superadmin.consola.cuentas.col.costoIa"), alinear: "right", valorOrden: (o) => o.costoIa30dUsd.valor, celda: (o) => <span data-col="costo-ia"><CeldaCuenta campo={o.costoIa30dUsd} formato={usd} /></span> },
    {
      id: "acciones",
      encabezado: <span className="sr-only">{t("superadmin.comun.entrar")}</span>,
      etiqueta: "",
      alinear: "right",
      celda: (o) => (
        <Button variant="outline" size="sm" className="gap-1.5" aria-label={t("superadmin.comun.entrarA", { nombre: o.name })} onClick={() => onEntrar(o)}>
          <LogIn className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          {t("superadmin.comun.entrar")}
        </Button>
      ),
    },
  ];
  return (
    <Card className="p-[18px]" role="region" aria-labelledby="resumen-organizaciones">
      <SectionLabel id="resumen-organizaciones">{t("superadmin.consola.cuentas.titulo")}</SectionLabel>
      <div className="mt-2">
        {organizaciones.estado === "cargando" && <p className="text-xs text-muted-foreground">{t("superadmin.comun.cargandoOrganizaciones")}</p>}
        {organizaciones.estado === "error" && <EstadoError compacto mensaje={t("superadmin.comun.noSePudoCargar", { mensaje: organizaciones.mensaje })} onReintentar={onReintentar} />}
        {organizaciones.estado === "ok" && (
          <DataTable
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
