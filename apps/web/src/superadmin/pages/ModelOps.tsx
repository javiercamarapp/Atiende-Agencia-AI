// Modelos (SA-L-10): una fila por funcion de IA con el modelo y los proveedores configurados, la prioridad real, las llamadas y el costo
// de 30 dias y cuanto recurre al modelo de respaldo. Backend real: GET /superadmin/model-ops (apps/api/src/routes/superadmin-agentes-fichas.ts).
// SOLO LECTURA: el modelo de cada rol se cambia con LLM_MODELS_JSON y un despliegue de configuracion (docs/LLM-GATEWAY.md). Un campo `null` se
// pinta "—" con su razon, nunca 0. El estado del circuit breaker no se muestra: este endpoint no lo consulta.
import { ConLogo, LogoServicio } from "../../components/LogoServicio.tsx";
import { Callout, CeldaConBarra, ChartCard, EstadoCargando, EstadoError, FilaLista, Lista, PageContainer, useT } from "@atiende/ui";
import type { DataTableColumna } from "@atiende/ui";
import { superadminAgentes } from "@atiende/ui/i18n/superadmin/agentes";
import { TablaConsola } from "../components/TablaConsola.tsx";
import { EncabezadoPagina } from "../components/EncabezadoPagina.tsx";
import { fetchModelOps, fmtEntero, fmtPct, fmtUsd } from "../lib/fichas-client.ts";
import type { ModelOps, ModelOpsFicha } from "../lib/fichas-client.ts";
import { nombreIa } from "../lib/nombres-ia.ts";
import { useCarga } from "../lib/use-carga.ts";

const guion = (razon: string | undefined) => (
  <span className="text-muted-foreground" title={razon}>
    —
  </span>
);

export function SuperAdminModelOpsPage({ apiBaseUrl, token, incrustada = false }: { readonly apiBaseUrl: string; readonly token: string; /** Dentro de una pagina con pestanas: sin h1 propio (el titulo lo pone la contenedora). */ readonly incrustada?: boolean }) {
  const t = useT(superadminAgentes);
  const { carga, recargar } = useCarga<ModelOps>(() => fetchModelOps(apiBaseUrl, token), [apiBaseUrl, token], t("superadmin.agentes.mo.error"));
  return (
    <PageContainer padding={incrustada ? "none" : undefined}>
      {!incrustada && <EncabezadoPagina incrustada={false} titulo={t("superadmin.agentes.mo.titulo")} descripcion={t("superadmin.agentes.mo.descripcion")} />}
      {carga.estado === "cargando" && <EstadoCargando etiqueta={t("superadmin.agentes.mo.cargando")} />}
      {carga.estado === "error" && <EstadoError mensaje={carga.mensaje} onReintentar={recargar} />}
      {carga.estado === "ok" && <Contenido d={carga.data} />}
    </PageContainer>
  );
}

function Contenido({ d }: { readonly d: ModelOps }) {
  const t = useT(superadminAgentes);
  const conConsumo = d.fichas.filter((f) => (f.llamadas30d.valor ?? 0) > 0).length;
  const conCosto = [...(d.porModelo.valor ?? [])].filter((m) => m.costoUsd > 0).sort((a, b) => b.costoUsd - a.costoUsd);
  const costoMayor = Math.max(0, ...d.fichas.map((f) => f.costo30dUsd.valor ?? 0));
  const carril = (c: string) => (c === "interactive" ? t("superadmin.agentes.mo.carril.interactive") : c === "batch" ? t("superadmin.agentes.mo.carril.batch") : c);
  const columnas: readonly DataTableColumna<ModelOpsFicha>[] = [
    { id: "funcion", encabezado: t("superadmin.agentes.mo.col.funcion"), principal: true, valorOrden: (f) => nombreIa(f.role), celda: (f) => <span className="font-medium text-foreground" title={f.role}>{nombreIa(f.role)}</span> },
    {
      id: "modelo",
      encabezado: t("superadmin.agentes.col.modelo"),
      valorOrden: (f) => f.modelo,
      celda: (f) => (
        <div className="grid gap-0.5 text-xs">
          <span>{f.modelo ? <ConLogo nombre={f.modelo} /> : "—"}</span>
          {f.escalera.length > 1 && <span className="text-muted-foreground">{t("superadmin.agentes.mo.respaldo", { modelos: f.escalera.slice(1).map((e) => e.modelo).join(", ") })}</span>}
        </div>
      ),
    },
    { id: "proveedores", encabezado: t("superadmin.agentes.mo.col.proveedores"), celda: (f) => (f.proveedores.length > 0 ? <span className="text-xs text-muted-foreground">{f.proveedores.join(", ")}</span> : guion(undefined)) },
    { id: "carril", encabezado: t("superadmin.agentes.mo.col.carril"), celda: (f) => (f.carril.valor && f.carril.valor.length > 0 ? f.carril.valor.map(carril).join(", ") : guion(f.carril.razon ?? t("superadmin.agentes.mo.sinUso"))) },
    { id: "llamadas", encabezado: t("superadmin.agentes.mo.col.llamadas"), alinear: "right", valorOrden: (f) => f.llamadas30d.valor, celda: (f) => (f.llamadas30d.valor === null ? guion(f.llamadas30d.razon) : fmtEntero(f.llamadas30d.valor)) },
    { id: "costo", encabezado: t("superadmin.agentes.col.costo30"), alinear: "right", valorOrden: (f) => f.costo30dUsd.valor, celda: (f) => (f.costo30dUsd.valor === null ? guion(f.costo30dUsd.razon) : <CeldaConBarra valor={f.costo30dUsd.valor} max={costoMayor} texto={fmtUsd(f.costo30dUsd.valor)} />) },
    { id: "respaldo", encabezado: t("superadmin.agentes.mo.col.respaldo"), alinear: "right", valorOrden: (f) => f.tasaFallbackPct.valor, celda: (f) => (f.tasaFallbackPct.valor === null ? guion(f.tasaFallbackPct.razon) : fmtPct(f.tasaFallbackPct.valor)) },
  ];
  return (
    <>
      {!d.disponible && (
        <Callout tone="warning" titulo={t("superadmin.agentes.mo.sinConsumo")}>
          {d.mensaje ?? t("superadmin.agentes.sinBase.razon")} {t("superadmin.agentes.mo.sinConsumoNota")}
        </Callout>
      )}
      <ChartCard
        titulo={t("superadmin.agentes.mo.funciones")}
        subtitulo={d.disponible ? t("superadmin.agentes.mo.funcionesSub", { n: fmtEntero(d.fichas.length), uso: fmtEntero(conConsumo) }) : t("superadmin.agentes.mo.funcionesSolo", { n: fmtEntero(d.fichas.length) })}
        tamano="S"
      >
        <TablaConsola telefono={(f) => ({ titulo: nombreIa(f.role), sub: `${f.modelo ?? "—"} · ${t("superadmin.agentes.mo.col.llamadas")}: ${f.llamadas30d.valor === null ? "—" : fmtEntero(f.llamadas30d.valor)}`, fin: f.costo30dUsd.valor === null ? "—" : fmtUsd(f.costo30dUsd.valor) })} etiqueta={t("superadmin.agentes.mo.funciones")} columnas={columnas} filas={d.fichas} obtenerId={(f) => f.role} paginacion={d.fichas.length > 15 ? { tamano: 15 } : false} vacio={{ mensaje: t("superadmin.agentes.mo.vacio") }} />
      </ChartCard>
      <ChartCard titulo={t("superadmin.agentes.costoModelo")} subtitulo={t("superadmin.agentes.dias30")} tamano="S">
        {d.porModelo.valor ? (
          conCosto.length === 0 ? (
            <p className="text-ui text-muted-foreground">{t("superadmin.agentes.mo.sinCostoModelo")}</p>
          ) : (
            <Lista etiqueta={t("superadmin.agentes.costoModelo")}>
              {conCosto.map((m) => (
                <FilaLista key={m.modelo} logo={<LogoServicio nombre={m.modelo} />} titulo={m.modelo} fin={<span className="tabular-nums text-foreground">{fmtUsd(m.costoUsd)}</span>} />
              ))}
            </Lista>
          )
        ) : (
          <p className="text-xs text-muted-foreground">{d.porModelo.razon ?? t("superadmin.agentes.sinCostoModelo")}</p>
        )}
      </ChartCard>
      <p className="text-xs text-muted-foreground">{t("superadmin.agentes.mo.nota")}</p>
    </>
  );
}
