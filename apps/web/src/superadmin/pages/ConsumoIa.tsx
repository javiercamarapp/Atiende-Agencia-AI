// Consumo de IA (SA-L-22): GastoApi (gasto, topes, organizaciones, desglose, por rol y topes por rol) MAS tres bloques nuevos:
//   - Insights deterministas (rol sin techo, rol con fallbacks > 10 %, organizacion > 80 % de su tope mensual),
//   - Costo diario (area, 14 dias, del Resumen de la consola),
//   - Tabla por rol/agente: gasto de HOY contra su techo diario de turnos por organizacion ("sin techo" si el rol no tiene).
// Backend real: GET /superadmin/gasto-api/consumo-ia (step-up) y GET /superadmin/consola/resumen. Cada bloque carga y falla POR
// SEPARADO; un campo sin dato se pinta "—" con su motivo, nunca un cero inventado. Base sin la migracion 0047: "no disponible aun".
import { AreaChartSimple, Callout, Card, CardContent, CardHeader, CardTitle, ChartCard, EstadoCargando, EstadoError, EstadoVacio, PageContainer, Plegado, StatusBadge, useT } from "@atiende/ui";
import { superadminCostos } from "@atiende/ui/i18n/superadmin/costos";
import { superadminOperacion } from "@atiende/ui/i18n/superadmin/operacion";
import { mensajeAviso } from "../lib/avisos.ts";
import { TablaConsola } from "../components/TablaConsola.tsx";
import { EncabezadoPagina } from "../components/EncabezadoPagina.tsx";
import type { DataTableColumna, StatusTone, Traductor } from "@atiende/ui";
import { BarraProgreso } from "../../components/BarraProgreso.tsx";
import { fetchConsolaResumen, usd as usdResumen } from "../lib/consola-client.ts";
import type { ConsolaResumen } from "../lib/consola-client.ts";
import { fetchJson } from "../lib/fetch-json.ts";
import { fmtEntero, fmtPct } from "../lib/fichas-client.ts";
import { nombreRol, paginacionSi } from "../lib/nombres-plataforma.ts";
import { useCarga } from "../lib/use-carga.ts";
import { SuperAdminGastoApiPage } from "./GastoApi.tsx";
import { ValoracionesCopiloto } from "../components/ValoracionesCopiloto.tsx";

export interface InsightConsumo {
  readonly codigo: "rol_sin_techo" | "rol_con_fallbacks" | "organizacion_cerca_del_tope";
  readonly severidad: "info" | "atencion" | "alta";
  readonly titulo: string;
  readonly detalle: string;
  readonly role?: string;
  readonly organizationId?: string;
}

export interface RolConsumo {
  readonly role: string;
  readonly grupo: string;
  readonly hoy: { readonly costMicroUsd: number; readonly callCount: number; readonly fallbackCallCount: number };
  readonly ventana: { readonly costMicroUsd: number; readonly callCount: number; readonly fallbackCallCount: number };
  readonly techoTurnosDia: number | null;
  readonly maxTurnosOrganizacionHoy: number;
  readonly pctTecho: number | null;
}

export interface RespuestaConsumoIa {
  readonly hoy: string;
  readonly desde: string;
  readonly disponible: boolean;
  readonly mensaje?: string;
  readonly roles: readonly RolConsumo[];
  readonly insights: readonly InsightConsumo[];
}

const TONO_INSIGHT: Readonly<Record<InsightConsumo["severidad"], StatusTone>> = { alta: "danger", atencion: "warning", info: "neutral" };
const ORDEN_INSIGHT: Readonly<Record<InsightConsumo["severidad"], number>> = { alta: 0, atencion: 1, info: 2 };

/** Micro-USD a "US$0.0012": un rol que gasta centavos por dia no puede verse como "US$0.00". */
const usdMicro = (micro: number): string => `US$${(micro / 1_000_000).toFixed(4)}`;

const pctRespaldo = (r: RolConsumo): number | null => (r.ventana.callCount > 0 ? Math.round((r.ventana.fallbackCallCount / r.ventana.callCount) * 1000) / 10 : null);

/** La alerta en claro, con el nombre del agente; si el rol no viene en la tabla (o es de una cuenta) se muestra el texto de la API. */
function textoInsight(t: Traductor, i: InsightConsumo, roles: readonly RolConsumo[]): { readonly titulo: string; readonly detalle: string } {
  const r = i.role ? roles.find((x) => x.role === i.role) : undefined;
  if (!r) return { titulo: i.titulo, detalle: i.detalle };
  const rol = nombreRol(t, r.role);
  const llamadas = fmtEntero(r.ventana.callCount);
  if (i.codigo === "rol_sin_techo") return { titulo: t("superadmin.costos.consumo.sinTopeTitulo", { rol }), detalle: t("superadmin.costos.consumo.sinTope", { llamadas, gasto: usdMicro(r.ventana.costMicroUsd) }) };
  const pct = pctRespaldo(r);
  if (i.codigo === "rol_con_fallbacks" && pct !== null) return { titulo: t("superadmin.costos.consumo.respaldoTitulo", { rol, pct: fmtPct(pct) }), detalle: t("superadmin.costos.consumo.respaldo", { usadas: fmtEntero(r.ventana.fallbackCallCount), llamadas }) };
  return { titulo: i.titulo, detalle: i.detalle };
}

const columnasRol = (t: Traductor): readonly DataTableColumna<RolConsumo>[] => [
  { id: "rol", encabezado: t("superadmin.costos.col.agente"), principal: true, celda: (r) => <span className="font-medium text-foreground" title={r.role}>{nombreRol(t, r.role)}</span> },
  { id: "costo", encabezado: t("superadmin.costos.col.gastoHoy"), alinear: "right", celda: (r) => usdMicro(r.hoy.costMicroUsd) },
  { id: "llamadas", encabezado: t("superadmin.costos.col.llamadasHoy"), alinear: "right", celda: (r) => fmtEntero(r.hoy.callCount) },
  {
    id: "techo",
    encabezado: t("superadmin.costos.col.topeDiario"),
    celda: (r) =>
      r.techoTurnosDia === null || r.pctTecho === null ? (
        <span className="text-muted-foreground">{t("superadmin.costos.sinTope")}</span>
      ) : (
        <div className="ml-auto grid w-[140px] max-w-full gap-1 md:ml-0">
          <BarraProgreso valor={r.pctTecho} tono={r.pctTecho >= 100 ? "danger" : r.pctTecho >= 80 ? "warning" : "primary"} aria-label={t("superadmin.costos.usoTope", { nombre: nombreRol(t, r.role) })} />
          <span className="text-xs text-muted-foreground">
            {t("superadmin.costos.consumo.deTope", { a: fmtEntero(r.maxTurnosOrganizacionHoy), b: fmtEntero(r.techoTurnosDia), pct: fmtPct(r.pctTecho) })}
          </span>
        </div>
      ),
  },
  {
    id: "fallback",
    encabezado: t("superadmin.costos.col.respaldo"),
    alinear: "right",
    celda: (r) => {
      const pct = pctRespaldo(r);
      return pct === null ? "—" : fmtPct(pct);
    },
  },
];

export function SuperAdminConsumoIaPage({ apiBaseUrl, token, incrustada = false }: { readonly apiBaseUrl: string; readonly token: string; /** Dentro de una pagina con pestanas: sin h1 propio (el titulo lo pone la contenedora). */ readonly incrustada?: boolean }) {
  const t = useT(superadminCostos, superadminOperacion);
  const dep = [apiBaseUrl, token] as const;
  const { carga: consumo, recargar: recargarConsumo } = useCarga<RespuestaConsumoIa>(() => fetchJson<RespuestaConsumoIa>(apiBaseUrl, token, "/superadmin/gasto-api/consumo-ia"), dep, "No se pudo cargar el consumo por rol.");
  const { carga: resumen, recargar: recargarResumen } = useCarga<ConsolaResumen>(() => fetchConsolaResumen(apiBaseUrl, token), dep, mensajeAviso("costoDiario"));

  const puntos = resumen.estado === "ok" ? resumen.data.gastoIa.valor?.serie14d.valor : undefined;

  const grafica = (
    <ChartCard titulo={t("superadmin.costos.consumo.porDia")} subtitulo={t("superadmin.costos.consumo.porDiaNota")} tamano="S">
      {resumen.estado === "cargando" && <p className="text-xs text-muted-foreground">Cargando costo…</p>}
      {resumen.estado === "error" && <EstadoError compacto mensaje={resumen.mensaje} onReintentar={recargarResumen} />}
      {resumen.estado === "ok" &&
        (puntos && !puntos.some((p) => p.usd > 0) ? (
          <EstadoVacio compacto titulo={t("superadmin.costos.consumo.hoyVacioTitulo")} mensaje={t("superadmin.costos.consumo.sinGasto")} />
        ) : puntos ? (
          <AreaChartSimple datos={puntos.map((p) => ({ dia: p.dia, valor: p.usd }))} etiquetaValor={usdResumen} />
        ) : (
          <p className="text-xs text-muted-foreground">{resumen.data.gastoIa.valor?.serie14d.razon ?? resumen.data.gastoIa.razon ?? t("superadmin.costos.kpi.sinGasto")}</p>
        ))}
    </ChartCard>
  );
  const hoy =
    consumo.estado === "ok" && consumo.data.disponible ? (
        <ChartCard titulo={t("superadmin.costos.consumo.hoy")} tamano="S">
          <TablaConsola
            telefono={(r) => ({ titulo: nombreRol(t, r.role), sub: `${t("superadmin.costos.gasto.kpi.llamadas")}: ${fmtEntero(r.hoy.callCount)} · ${r.techoTurnosDia === null || r.pctTecho === null ? t("superadmin.costos.sinTope") : t("superadmin.costos.gasto.delTope", { pct: fmtPct(r.pctTecho) })}`, fin: usdMicro(r.hoy.costMicroUsd) })}
            etiqueta={t("superadmin.costos.consumo.hoy")}
            columnas={columnasRol(t)}
            filas={consumo.data.roles}
            obtenerId={(r) => r.role}
            paginacion={paginacionSi(consumo.data.roles, 15)}
            vacio={{ titulo: t("superadmin.costos.consumo.hoyVacioTitulo"), mensaje: t("superadmin.costos.consumo.hoyVacio") }}
          />
        </ChartCard>
    ) : null;

  const insights = consumo.estado === "ok" ? [...consumo.data.insights].sort((a, b) => ORDEN_INSIGHT[a.severidad] - ORDEN_INSIGHT[b.severidad]) : [];
  const roles = consumo.estado === "ok" ? consumo.data.roles : [];
  const lista = (cuales: readonly InsightConsumo[], etiqueta: string) => (
    <ul className="lista" aria-label={etiqueta}>
      {cuales.map((i) => {
        const { titulo, detalle } = textoInsight(t, i, roles);
        return (
          <li key={`${i.codigo}|${i.role ?? ""}|${i.organizationId ?? ""}`} className="li flex-wrap">
            <div className="sp basis-56">
              <p className="li-t">{titulo}</p>
              <p className="li-s">{detalle}</p>
            </div>
            {i.severidad === "info" ? null : <StatusBadge tone={TONO_INSIGHT[i.severidad]}>{t(`superadmin.costos.consumo.sev.${i.severidad}`)}</StatusBadge>}
          </li>
        );
      })}
    </ul>
  );
  const porRevisar = insights.filter((i) => i.severidad !== "info");
  const paraSaber = insights.filter((i) => i.severidad === "info");
  const alertas =
    insights.length > 0 ? (
      <Card>
        {porRevisar.length > 0 ? (
          <CardHeader>
            <CardTitle>{t("superadmin.costos.consumo.alertas")}</CardTitle>
          </CardHeader>
        ) : null}
        <CardContent className={porRevisar.length > 0 ? undefined : "py-1.5"}>
          {porRevisar.length > 0 ? lista(porRevisar, t("superadmin.costos.consumo.alertas")) : null}
          {paraSaber.length > 0 ? (
            <Plegado titulo={t("superadmin.costos.consumo.paraSaber")} cuenta={paraSaber.length}>
              {lista(paraSaber, t("superadmin.costos.consumo.paraSaber"))}
            </Plegado>
          ) : null}
        </CardContent>
      </Card>
    ) : null;

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      {!incrustada && <EncabezadoPagina incrustada={false} titulo="Consumo de IA" descripcion={t("superadmin.costos.consumo.descripcion")} />}

      {consumo.estado === "cargando" && <EstadoCargando className="min-h-[188px] content-start" />}
      {consumo.estado === "error" && <EstadoError mensaje={consumo.mensaje} onReintentar={recargarConsumo} />}
      {consumo.estado === "ok" && (
        <>
          {!consumo.data.disponible && (
            <Callout tone="warning" titulo={t("superadmin.costos.consumo.noDisponibleTitulo")}>
              {t("superadmin.costos.consumo.noDisponible")}
            </Callout>
          )}
        </>
      )}

      {/* Utilidad junto al gasto: cuántas respuestas del Copiloto marcaron «Útil / No fue útil» y por qué (solo conteos). */}
      <SuperAdminGastoApiPage apiBaseUrl={apiBaseUrl} token={token} incrustada grafica={grafica} alertas={alertas} hoy={hoy} utilidad={<ValoracionesCopiloto apiBaseUrl={apiBaseUrl} token={token} />} />
    </PageContainer>
  );
}
