// CFO-07 · renglón de «Lo más importante»: título, dinero en juego y, abierto, cifra, comparación, por qué importa y acción (enlace al
// drill-down). El primero llega abierto. La urgencia lleva color solo en alta y media, siempre con palabra.
import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ChevronDown } from "@atiende/ui/iconos";
import type { Hallazgo, PruebaHallazgo, Urgencia } from "@atiende/domain-restaurantes/cfo";
import { CifraTexto, Semaforo } from "@atiende/ui";
import type { EstadoSemaforo } from "@atiende/ui";
import { cn, useT } from "@atiende/ui";
import type { Clave } from "@atiende/ui";
import { ParBarras } from "@atiende/ui/plan/ParBarras";
import { restaurantesCfo } from "@atiende/ui/i18n/restaurantes/cfo";
import { ChipDeCifra } from "./piezas.tsx";
import { minutos, pesos, pesosExactos, porcentaje } from "./formato.ts";

const SEMAFORO_URGENCIA: Readonly<Record<Urgencia, { readonly estado: EstadoSemaforo; readonly clave: Clave }>> = {
  alta: { estado: "rojo", clave: "restaurantes.cfo.urgencia.alta" },
  media: { estado: "ambar", clave: "restaurantes.cfo.urgencia.media" },
  baja: { estado: "sin_dato", clave: "restaurantes.cfo.urgencia.baja" },
};

const TEXTO_PRUEBA = { centavos: pesosExactos, pct: porcentaje, minutos } as const;
const CONTRA: Readonly<Record<PruebaHallazgo["contra"], Clave>> = { normal: "restaurantes.cfo.prueba.normal", limite: "restaurantes.cfo.prueba.limite", minimo: "restaurantes.cfo.prueba.minimo" };

export interface HallazgoTarjetaProps {
  readonly hallazgo: Hallazgo;
  /** El primero de la lista: llega abierto. */
  readonly destacada?: boolean;
  /** Enlace de la acción; null = la pestaña de destino aún no existe (se muestra el texto sin enlace). */
  readonly enlace: string | null;
}

/** Renglón de «Lo más importante»: urgencia, título, sucursal y dinero en juego; al abrirlo, la prueba y su acción. */
export function HallazgoTarjeta({ hallazgo: h, destacada = false, enlace }: HallazgoTarjetaProps) {
  const t = useT(restaurantesCfo);
  const id = useId();
  const [abierto, setAbierto] = useState(destacada);
  const sem = SEMAFORO_URGENCIA[h.urgencia];
  return (
    <li data-testid="hallazgo" data-tipo={h.tipo} data-urgencia={h.urgencia} data-destacada={destacada ? "1" : undefined} className="border-b border-border last:border-0">
      <h3>
        <button type="button" aria-expanded={abierto} aria-controls={id} onClick={() => setAbierto((v) => !v)} className="flex min-h-14 w-full items-center gap-3 px-[18px] py-2.5 text-left transition-colors duration-fast hover:bg-canvas">
          <span className="grid min-w-0 flex-1 gap-x-4 gap-y-0.5 md:grid-cols-[8.5rem_minmax(0,1fr)_auto] md:items-center">
            <Semaforo estado={sem.estado} texto={t(sem.clave)} />
            <span className="min-w-0 text-ui font-semibold text-foreground">{h.titulo}</span>
            {h.sucursal ? <span className="text-xs font-normal text-muted-foreground">{h.sucursal}</span> : <span className="hidden md:block" />}
          </span>
          {h.impactoCentavos !== null ? (
            <span className="shrink-0 text-right md:w-24" data-testid="hallazgo-impacto">
              <span className="block text-xs font-normal text-muted-foreground">{t("restaurantes.cfo.enJuego")}</span>
              <b className="text-ui font-semibold tabular-nums text-foreground">{pesos(h.impactoCentavos)}</b>
            </span>
          ) : (
            <span className="hidden shrink-0 md:block md:w-24" />
          )}
          <ChevronDown className={cn("size-[18px] shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:duration-fast", abierto && "rotate-180")} aria-hidden="true" />
        </button>
      </h3>
      <div id={id} hidden={!abierto} className="px-[18px] pb-4 md:pl-[calc(18px+9.5rem)]">
        {h.prueba ? (
          <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="hallazgo-prueba">
            <div className="w-full max-w-[34rem]">
              <ParBarras
                filas={[
                  { id: "actual", etiqueta: t("restaurantes.cfo.prueba.actual"), valor: h.prueba.actual, texto: TEXTO_PRUEBA[h.prueba.unidad](h.prueba.actual), acento: true },
                  { id: "referencia", etiqueta: t(CONTRA[h.prueba.contra]), valor: h.prueba.referencia, texto: TEXTO_PRUEBA[h.prueba.unidad](h.prueba.referencia) },
                ]}
              />
            </div>
            <ChipDeCifra cifra={h.cifra} />
          </div>
        ) : (
          <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <span className="font-display text-[22px] font-semibold tracking-[-.6px] tabular-nums text-foreground" data-testid="hallazgo-cifra">
              <CifraTexto texto={h.cifraTexto} />
            </span>
            <ChipDeCifra cifra={h.cifra} />
          </p>
        )}
        <p className="text-xs text-muted-foreground">{h.comparacion}</p>
        <p className="mt-2 max-w-[80ch] text-ui">
          <span className="font-medium">{t("restaurantes.cfo.porQueImporta")}</span>
          {h.porQueImporta}
        </p>
        {enlace ? (
          <Link to={enlace} className="toque mt-1.5 inline-flex min-h-8 items-center gap-1 rounded-md text-left text-ui font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="hallazgo-accion">
            {h.accion.texto}
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>
        ) : (
          <p className="mt-1.5 text-ui" data-testid="hallazgo-accion-sin-enlace">
            {h.accion.texto} <span className="text-xs text-muted-foreground">{t("restaurantes.cfo.prontoSeccion")}</span>
          </p>
        )}
      </div>
    </li>
  );
}
