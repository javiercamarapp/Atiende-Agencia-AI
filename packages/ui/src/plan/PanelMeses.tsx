// Doce meses de un año con flechas para cambiarlo. Lo comparten `CampoMes` y el salto de mes de `CampoFecha`.
import { useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { flushSync } from "react-dom";

import { acotar, aDia, fuera, sumarMeses } from "../lib/calendario";
import { cn } from "../lib/utils";
import { useT } from "../i18n/proveedor";
import { useFormatos } from "../i18n/useFormatos";
import { datos } from "../i18n/mensajes/datos.ts";

export const BOTON_FLECHA =
  "flex size-11 shrink-0 items-center justify-center rounded-full text-foreground-2 hover:bg-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-35 disabled:hover:bg-transparent";

export function PanelMeses({ mes, elegido, min, max, alElegir }: {
  /** «aaaa-mm» donde abre. */
  readonly mes: string;
  readonly elegido: string | null;
  readonly min?: string | undefined;
  readonly max?: string | undefined;
  readonly alElegir: (mes: string) => void;
}) {
  const t = useT(datos);
  const f = useFormatos();
  const [foco, setFoco] = useState(() => acotar(mes, min, max));
  const caja = useRef<HTMLDivElement>(null);
  const anio = foco.slice(0, 4);
  const corto = new Intl.DateTimeFormat(f.locale, { month: "short", timeZone: "UTC" });
  const meses = Array.from({ length: 12 }, (_, i) => `${anio}-${String(i + 1).padStart(2, "0")}`);

  const mover = (a: string) => {
    flushSync(() => setFoco(acotar(a, min, max)));
    caja.current?.querySelector<HTMLElement>('[tabindex="0"][data-mes]')?.focus();
  };
  const teclear = (e: KeyboardEvent) => {
    const paso = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3, PageUp: -12, PageDown: 12 }[e.key];
    if (paso === undefined) return;
    e.preventDefault();
    mover(sumarMeses(foco, paso));
  };
  const cambiarAnio = (n: number) => setFoco(acotar(sumarMeses(foco, n * 12), min, max));

  return (
    <div ref={caja}>
      <div className="flex items-center justify-between">
        <button type="button" className={BOTON_FLECHA} aria-label={t("datos.fecha.anioAnterior")} disabled={Boolean(min && `${anio}-01` <= min)} onClick={() => cambiarAnio(-1)}>
          <ChevronLeft aria-hidden="true" className="size-5" />
        </button>
        <span className="text-base font-semibold tabular-nums text-foreground" aria-live="polite">{anio}</span>
        <button type="button" className={BOTON_FLECHA} aria-label={t("datos.fecha.anioSiguiente")} disabled={Boolean(max && `${anio}-12` >= max)} onClick={() => cambiarAnio(1)}>
          <ChevronRight aria-hidden="true" className="size-5" />
        </button>
      </div>
      <div role="group" aria-label={anio} className="grid grid-cols-3 gap-1" onKeyDown={teclear}>
        {meses.map((m) => (
          <button
            key={m}
            type="button"
            data-mes={m}
            tabIndex={m === foco ? 0 : -1}
            aria-pressed={m === elegido}
            aria-label={f.fecha(aDia(m)!, "mesAnio", "UTC")}
            disabled={fuera(m, min?.slice(0, 7), max?.slice(0, 7))}
            onClick={() => alElegir(m)}
            className={cn(
              "h-11 rounded-item text-sm capitalize text-foreground hover:bg-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-35 disabled:hover:bg-transparent",
              m === elegido && "bg-primary font-semibold text-primary-foreground hover:bg-primary",
            )}
          >
            {corto.format(aDia(m)!).replace(".", "")}
          </button>
        ))}
      </div>
    </div>
  );
}
