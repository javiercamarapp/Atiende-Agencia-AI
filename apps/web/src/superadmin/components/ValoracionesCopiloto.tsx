// Back office: «Útil / No fue útil» del Copiloto de todas las organizaciones (GET /superadmin/copiloto/valoraciones, migracion 0079).
// Solo conteos por vertical y organizacion; ningun texto de pregunta ni de respuesta (la tabla ni siquiera los guarda). Base sin la 0079:
// aviso honesto «no disponible aún», nunca ceros inventados.
import { Callout, ChartCard, EstadoError, etiquetasTraducidas, traductorActivo, useT } from "@atiende/ui";
import { superadminComercial } from "@atiende/ui/i18n/superadmin/comercial";
import type { DataTableColumna } from "@atiende/ui";
import { TablaConsola } from "./TablaConsola.tsx";
import { fetchJson } from "../lib/fetch-json.ts";
import { fmtEntero, fmtPct } from "../lib/fichas-client.ts";
import { paginacionSi } from "../lib/nombres-plataforma.ts";
import { useCarga } from "../lib/use-carga.ts";

type Motivos = Readonly<Record<"dato_incorrecto" | "incompleta" | "no_entendio" | "otro" | "sin_motivo", number>>;

export interface FilaValoraciones {
  readonly vertical: string;
  readonly organizacionId: string | null;
  readonly organizacion: string | null;
  readonly utiles: number;
  readonly noUtiles: number;
  readonly motivos: Motivos;
}

export interface RespuestaValoraciones {
  readonly disponible: boolean;
  readonly mensaje?: string;
  readonly dias: number;
  readonly total: { readonly utiles: number; readonly noUtiles: number; readonly motivos: Motivos };
  readonly filas: readonly FilaValoraciones[];
}

const t = traductorActivo(superadminComercial);

const MOTIVO: Readonly<Record<keyof Motivos, string>> = etiquetasTraducidas(["dato_incorrecto", "incompleta", "no_entendio", "otro", "sin_motivo"] as const, (m) => `superadmin.comercial.val.motivo.${m}` as const, superadminComercial);

/** «3 dato mal · 1 incompleta»: solo los motivos con conteo. */
export function textoMotivos(m: Motivos): string {
  const partes = (Object.keys(MOTIVO) as (keyof Motivos)[]).filter((k) => m[k] > 0).map((k) => `${fmtEntero(m[k])} ${MOTIVO[k]}`);
  return partes.length > 0 ? partes.join(" · ") : "—";
}

/** % de «Útil» sobre lo valorado; null sin valoraciones (nunca 0 %). */
export function pctUtil(utiles: number, noUtiles: number): number | null {
  const total = utiles + noUtiles;
  return total > 0 ? Math.round((utiles / total) * 1000) / 10 : null;
}

// Función y no constante: cada pintado lee el idioma activo.
const columnas = (): readonly DataTableColumna<FilaValoraciones>[] => [
  { id: "org", encabezado: t("superadmin.comercial.cuenta"), principal: true, celda: (f) => <span className="font-medium text-foreground">{f.organizacion ?? t("superadmin.comercial.val.plataforma")}</span> },
  { id: "utiles", encabezado: t("superadmin.comercial.val.util"), alinear: "right", celda: (f) => fmtEntero(f.utiles) },
  { id: "noUtiles", encabezado: t("superadmin.comercial.val.noUtil"), alinear: "right", celda: (f) => fmtEntero(f.noUtiles) },
  { id: "pct", encabezado: t("superadmin.comercial.val.pct"), alinear: "right", celda: (f) => { const p = pctUtil(f.utiles, f.noUtiles); return p === null ? "—" : fmtPct(p); } },
  { id: "motivos", encabezado: t("superadmin.comercial.val.motivos"), celda: (f) => <span className="text-xs text-muted-foreground">{textoMotivos(f.motivos)}</span> },
];

export function ValoracionesCopiloto({ apiBaseUrl, token }: { readonly apiBaseUrl: string; readonly token: string }) {
  // Suscribe la tarjeta al cambio de idioma; los textos salen de `t` del módulo.
  useT(superadminComercial);
  const { carga, recargar } = useCarga<RespuestaValoraciones>(() => fetchJson<RespuestaValoraciones>(apiBaseUrl, token, "/superadmin/copiloto/valoraciones?dias=30"), [apiBaseUrl, token], t("superadmin.comercial.val.err"));
  const subtitulo =
    carga.estado === "ok" && carga.data.disponible
      ? (() => {
          const p = pctUtil(carga.data.total.utiles, carga.data.total.noUtiles);
          return `${t("superadmin.comercial.val.resumen", { dias: carga.data.dias, n: fmtEntero(carga.data.total.utiles + carga.data.total.noUtiles) })}${p === null ? "" : ` · ${t("superadmin.comercial.val.pctUtil", { pct: fmtPct(p) })}`}`;
        })()
      : t("superadmin.comercial.val.dias30");
  return (
    <ChartCard titulo={t("superadmin.comercial.val.titulo")} subtitulo={subtitulo} tamano="S">
      <div data-testid="valoraciones-copiloto">
        {carga.estado === "cargando" && <p className="text-xs text-muted-foreground">{t("superadmin.comercial.val.cargando")}</p>}
        {carga.estado === "error" && <EstadoError compacto mensaje={carga.mensaje} onReintentar={recargar} />}
        {carga.estado === "ok" && !carga.data.disponible && (
          <Callout tone="warning" titulo={t("superadmin.comercial.val.noDisponible")}>
            {carga.data.mensaje ?? t("superadmin.comercial.val.sinBase")}
          </Callout>
        )}
        {carga.estado === "ok" && carga.data.disponible && (
          <TablaConsola
            telefono={(f) => {
              const p = pctUtil(f.utiles, f.noUtiles);
              return { titulo: f.organizacion ?? t("superadmin.comercial.val.plataforma"), sub: [`${t("superadmin.comercial.val.util")}: ${fmtEntero(f.utiles)}`, `${t("superadmin.comercial.val.noUtil")}: ${fmtEntero(f.noUtiles)}`, textoMotivos(f.motivos)].filter(Boolean).join(" · "), fin: p === null ? "—" : fmtPct(p) };
            }}
            etiqueta={t("superadmin.comercial.val.tabla")}
            columnas={columnas()}
            filas={carga.data.filas}
            obtenerId={(f) => `${f.vertical}|${f.organizacionId ?? ""}`}
            paginacion={paginacionSi(carga.data.filas, 15)}
            vacio={{ titulo: t("superadmin.comercial.val.vacio"), mensaje: t("superadmin.comercial.val.vacioNota") }}
          />
        )}
      </div>
    </ChartCard>
  );
}
