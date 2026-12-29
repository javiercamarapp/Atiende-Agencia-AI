// Ficha del agente de WhatsApp y voz. Backend real:
// GET /superadmin/agentes/:ficha (apps/api/src/routes/superadmin-agentes-fichas.ts, migracion 0049). Solo lectura: ningun control
// escribe; el interruptor de cada agente sigue en el Panel de agentes e Interruptores.
// Cada bloque maneja cargando, error y "no disponible aun" (base sin la 0049); un campo `null` se pinta "—" con su razon, nunca 0.
import { ConLogo } from "../../components/LogoServicio.tsx";
import { Cpu, type LucideIcon } from "lucide-react";
import { Coins, MessageSquare, Phone } from "@atiende/ui/iconos";
import type { ReactNode } from "react";
import { BarChartSimple, Callout, CeldaConBarra, ChartCard, EstadoCargando, EstadoError, EstadoVacio, PageContainer, traductorActivo, useT } from "@atiende/ui";
import type { DataTableColumna } from "@atiende/ui";
import { superadminAgentes } from "@atiende/ui/i18n/superadmin/agentes";
import { CifraConsola } from "../components/CifraConsola.tsx";
import { TablaConsola } from "../components/TablaConsola.tsx";
import { EncabezadoPagina } from "../components/EncabezadoPagina.tsx";
import { fetchFicha, fmtDecimal, fmtEntero, fmtPct, fmtUsd } from "../lib/fichas-client.ts";
import type { FichaBase, FichaModeloFila, FichaWhatsapp } from "../lib/fichas-client.ts";
import type { Campo } from "../lib/consola-client.ts";
import { useCarga } from "../lib/use-carga.ts";
import type { Carga } from "../lib/use-carga.ts";

// Helpers fuera de React: traducen al idioma activo; la pagina usa `useT` y se repinta al cambiarlo.
const tr = traductorActivo(superadminAgentes);

type Medida = { readonly value: string; readonly nota?: string } | { readonly sinDato: string };
const nulo = (razon: string | undefined, porDefecto: string): { readonly sinDato: string } => ({ sinDato: razon ?? porDefecto });

/** Una cifra de la ficha: dato real, "Cargando…", error del bloque o "—" + razon del campo. Nunca un cero inventado. */
function tarjeta<F extends FichaBase>(ficha: Carga<F>, icono: LucideIcon, etiqueta: string, medir: (f: F) => Medida) {
  if (ficha.estado === "cargando") return <CifraConsola icono={icono} etiqueta={etiqueta} valor={null} sinDato={tr("superadmin.agentes.cargandoCorto")} />;
  if (ficha.estado === "error") return <CifraConsola icono={icono} etiqueta={etiqueta} valor={null} sinDato={ficha.mensaje} />;
  const m = medir(ficha.data);
  return "sinDato" in m ? <CifraConsola icono={icono} etiqueta={etiqueta} valor={null} sinDato={m.sinDato} /> : <CifraConsola icono={icono} etiqueta={etiqueta} valor={m.value} nota={m.nota} />;
}

function Bloque({ ficha, onReintentar, children }: { readonly ficha: Carga<FichaBase>; readonly onReintentar: () => void; readonly children: (f: FichaBase) => ReactNode }) {
  const t = useT(superadminAgentes);
  if (ficha.estado === "cargando") return <EstadoCargando etiqueta={t("superadmin.agentes.cargandoCorto")} lineas={2} />;
  if (ficha.estado === "error") return <EstadoError compacto mensaje={ficha.mensaje} onReintentar={onReintentar} />;
  return <>{children(ficha.data)}</>;
}

function CostoPorModelo({ ficha, onReintentar }: { readonly ficha: Carga<FichaBase>; readonly onReintentar: () => void }) {
  const t = useT(superadminAgentes);
  const mayor = Math.max(0, ...((ficha.estado === "ok" ? ficha.data.costoPorModelo.valor : null) ?? []).map((m) => m.costoUsd));
  const columnas: readonly DataTableColumna<FichaModeloFila>[] = [
    { id: "modelo", encabezado: t("superadmin.agentes.col.modelo"), principal: true, valorOrden: (m) => m.modelo, celda: (m) => <span className="text-xs"><ConLogo nombre={m.modelo} /></span> },
    { id: "proveedor", encabezado: t("superadmin.agentes.col.proveedor"), valorOrden: (m) => m.proveedor, celda: (m) => <span className="text-muted-foreground">{m.proveedor}</span> },
    { id: "llamadas", encabezado: t("superadmin.agentes.col.llamadas"), alinear: "right", valorOrden: (m) => m.llamadas, celda: (m) => fmtEntero(m.llamadas) },
    { id: "respaldo", encabezado: t("superadmin.agentes.col.respaldo"), alinear: "right", valorOrden: (m) => m.fallbacks, celda: (m) => fmtEntero(m.fallbacks) },
    { id: "tokens", encabezado: t("superadmin.agentes.col.tokens"), alinear: "right", celda: (m) => `${fmtEntero(m.tokensEntrada)} / ${fmtEntero(m.tokensSalida)}` },
    { id: "costo", encabezado: t("superadmin.agentes.col.costo"), alinear: "right", valorOrden: (m) => m.costoUsd, celda: (m) => <CeldaConBarra valor={m.costoUsd} max={mayor} texto={fmtUsd(m.costoUsd)} /> },
  ];
  return (
    <ChartCard titulo={t("superadmin.agentes.costoModelo")} subtitulo={t("superadmin.agentes.dias30")} tamano="S">
      <Bloque ficha={ficha} onReintentar={onReintentar}>
        {(f) =>
          f.costoPorModelo.valor ? (
            <TablaConsola
              telefono={(m) => ({ titulo: m.modelo, sub: `${m.proveedor} · ${t("superadmin.agentes.col.llamadas")}: ${fmtEntero(m.llamadas)} · ${t("superadmin.agentes.col.respaldo")}: ${fmtEntero(m.fallbacks)}`, fin: fmtUsd(m.costoUsd) })}
              etiqueta={t("superadmin.agentes.costoModelo")}
              columnas={columnas}
              filas={f.costoPorModelo.valor}
              obtenerId={(m) => `${m.proveedor}|${m.modelo}`}
              paginacion={false}
              vacio={{ titulo: t("superadmin.agentes.sinConsumo"), mensaje: t("superadmin.agentes.sinConsumoTexto") }}
            />
          ) : (
            <p className="text-xs text-muted-foreground">{f.costoPorModelo.razon ?? t("superadmin.agentes.sinCostoModelo")}</p>
          )
        }
      </Bloque>
    </ChartCard>
  );
}

const llamadasMedida = (f: FichaBase): Medida => {
  if (f.llamadas.valor === null) return nulo(f.llamadas.razon, tr("superadmin.agentes.wa.sinLlamadas"));
  const fb = f.fallbacks.valor;
  return { value: fmtEntero(f.llamadas.valor), nota: fb ? tr("superadmin.agentes.wa.respaldoNota", { n: `${fmtEntero(fb.total)}${fb.tasaPct === null ? "" : ` (${fmtPct(fb.tasaPct)})`}` }) : tr("superadmin.agentes.enTotal") };
};
const gastadoMedida = (f: FichaBase): Medida => {
  const g = f.gastado.valor;
  if (g === null) return nulo(f.gastado.razon, tr("superadmin.agentes.wa.sinGasto"));
  return { value: fmtUsd(g.totalUsd), nota: g.vozUsd === null ? tr("superadmin.agentes.wa.gastoSoloLlm") : tr("superadmin.agentes.wa.gastoNota", { llm: fmtUsd(g.llmUsd), voz: fmtUsd(g.vozUsd) }) };
};
const conteoMedida = (campo: Campo<number>, formato: (n: number) => string, sinDato: string): Medida => (campo.valor === null ? nulo(campo.razon, sinDato) : { value: formato(campo.valor), nota: tr("superadmin.agentes.enTotal") });

export interface AgenteFichaProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  /** Dentro de una pagina con pestanas: sin h1 propio (el titulo lo pone la contenedora). */
  readonly incrustada?: boolean;
}

export function SuperAdminAgenteWhatsappPage({ apiBaseUrl, token, incrustada = false }: AgenteFichaProps) {
  const t = useT(superadminAgentes);
  const { carga, recargar } = useCarga<FichaWhatsapp>(() => fetchFicha(apiBaseUrl, token, "whatsapp"), [apiBaseUrl, token], t("superadmin.agentes.wa.error"));
  return (
    <PageContainer padding={incrustada ? "none" : undefined}>
      {!incrustada && <EncabezadoPagina incrustada={false} titulo={t("superadmin.agentes.wa.titulo")} descripcion={t("superadmin.agentes.wa.descripcion")} />}
      {carga.estado === "ok" && !carga.data.disponible && (
        <Callout tone="warning" titulo={t("superadmin.agentes.sinBase.titulo")}>
          {carga.data.mensaje ?? t("superadmin.agentes.sinBase.razon")}
        </Callout>
      )}
      <div className="kpis">
        {tarjeta(carga, Coins, t("superadmin.agentes.wa.gastado"), gastadoMedida)}
        {tarjeta(carga, Cpu, t("superadmin.agentes.wa.llamadas"), llamadasMedida)}
        {tarjeta(carga, MessageSquare, t("superadmin.agentes.wa.conversaciones"), (f) => conteoMedida(f.conversaciones, fmtEntero, t("superadmin.agentes.wa.sinConversaciones")))}
        {tarjeta(carga, Phone, t("superadmin.agentes.wa.voz"), (f) => conteoMedida(f.minutosVoz, fmtDecimal, t("superadmin.agentes.wa.sinVoz")))}
      </div>
      <div className="grid g21">
        <ChartCard titulo={t("superadmin.agentes.wa.porDia")} subtitulo={t("superadmin.agentes.wa.7dias")} tamano="S">
          <Bloque ficha={carga} onReintentar={recargar}>
            {(f) =>
              f.serie7d.valor ? (
                <BarChartSimple
                  hi={f.serie7d.valor.length - 1}
                  datos={f.serie7d.valor.some((p) => p.llamadas > 0) ? f.serie7d.valor.map((p) => ({ dia: p.dia, valor: p.llamadas })) : []}
                  etiquetaValor={(v) => t("superadmin.agentes.wa.nLlamadas", { n: fmtEntero(v) })}
                  sinDatos={t("superadmin.agentes.wa.sinDias")}
                />
              ) : (
                <p className="text-xs text-muted-foreground">{f.serie7d.razon ?? t("superadmin.agentes.wa.sinActividad")}</p>
              )
            }
          </Bloque>
        </ChartCard>
        <ChartCard titulo={t("superadmin.agentes.wa.escala")} subtitulo={t("superadmin.agentes.wa.escalaSub")} tamano="S">
          <Bloque ficha={carga} onReintentar={recargar}>
            {(base) => {
              const e = (base as FichaWhatsapp).escalamiento;
              if (e.valor === null) return <p className="text-xs text-muted-foreground">{e.razon ?? t("superadmin.agentes.wa.sinEscala")}</p>;
              if (e.valor.tasaPct === null) return <EstadoVacio compacto titulo={t("superadmin.agentes.wa.sinLlamadasTitulo")} mensaje={t("superadmin.agentes.wa.sinLlamadasTexto")} />;
              return (
                <div className="space-y-1">
                  <p className="text-2xl font-semibold tabular-nums text-foreground">{fmtPct(e.valor.tasaPct)}</p>
                  <p className="text-xs text-muted-foreground">{t("superadmin.agentes.wa.escalaDe", { a: fmtEntero(e.valor.escaladas), b: fmtEntero(e.valor.total) })}</p>
                </div>
              );
            }}
          </Bloque>
        </ChartCard>
      </div>
      <CostoPorModelo ficha={carga} onReintentar={recargar} />
    </PageContainer>
  );
}
