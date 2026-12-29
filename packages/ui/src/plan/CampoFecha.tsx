// Una fecha («21 sep 2026») o un rango («21 al 27 sep 2026») en el idioma del panel: el campo del navegador ignora ese idioma y salía «09/21/2026».
// No pinta la etiqueta: va dentro de `FormField` o junto a su <Label>. `etiqueta` es su nombre para el lector, que oye también el valor.
import { useRef, useState, type KeyboardEvent, type MutableRefObject } from "react";
import { flushSync } from "react-dom";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "../iconos.ts";

import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { campoBase } from "../components/ui/field-styles";
import { acotar, aDia, diaSemana, fuera, hoyLocal, semanasDelMes, sumarDias, sumarMeses, type RangoFechas } from "../lib/calendario";
import { cn } from "../lib/utils";
import { useT } from "../i18n/proveedor";
import { useFormatos } from "../i18n/useFormatos";
import { datos } from "../i18n/mensajes/datos.ts";
import { BOTON_FLECHA, PanelMeses } from "./PanelMeses";

export type { RangoFechas } from "../lib/calendario";

export interface CampoCalendario {
  /** Nombre accesible; no se pinta. */
  readonly etiqueta: string;
  readonly min?: string | undefined;
  readonly max?: string | undefined;
  readonly deshabilitado?: boolean;
  readonly className?: string;
  readonly id?: string;
  readonly "aria-describedby"?: string | undefined;
  readonly "aria-invalid"?: true | undefined;
  /** `FormField` lo manda; un botón no lo admite, así que no llega al HTML. */
  readonly "aria-required"?: true | undefined;
  readonly "data-testid"?: string;
}

export interface AtajoFecha extends RangoFechas {
  readonly id: string;
  readonly etiqueta: string;
}

interface CampoFechaUna extends CampoCalendario {
  readonly rango?: false;
  /** «aaaa-mm-dd»; `null` = sin elegir. */
  readonly valor: string | null;
  readonly alCambiar: (dia: string | null) => void;
  /** Deja quitar la fecha (vigencias y filtros opcionales). */
  readonly borrable?: boolean;
}
interface CampoFechaRango extends CampoCalendario {
  readonly rango: true;
  readonly valor: RangoFechas | null;
  readonly alCambiar: (rango: RangoFechas) => void;
  /** «Esta semana», «Mes pasado»: arriba del calendario. */
  readonly atajos?: readonly AtajoFecha[];
}
export type CampoFechaProps = CampoFechaUna | CampoFechaRango;

export function CampoFecha(p: CampoFechaProps) {
  const t = useT(datos);
  const f = useFormatos();
  const [abierto, setAbierto] = useState(false);
  const enFoco = useRef<HTMLButtonElement>(null);
  const { etiqueta, min, max } = p;

  const una = (v: string | null | undefined, estilo: "media" | "diaMes" = "media") => {
    const d = aDia(v);
    return d ? f.fecha(d, estilo, "UTC") : null;
  };
  const rangoTexto = (r: RangoFechas) => {
    const hasta = una(r.hasta);
    if (!hasta || !aDia(r.desde)) return null;
    if (r.desde === r.hasta) return hasta;
    const mismoMes = f.locale.startsWith("es") && r.desde.slice(0, 7) === r.hasta.slice(0, 7);
    const desde = mismoMes ? String(Number(r.desde.slice(8))) : una(r.desde, r.desde.slice(0, 4) === r.hasta.slice(0, 4) ? "diaMes" : "media")!;
    return t("datos.fecha.rango", { desde, hasta });
  };
  const elegido = p.rango ? (p.valor ? rangoTexto(p.valor) : null) : una(p.valor);
  const texto = elegido ?? t(p.rango ? "datos.fecha.eligeRango" : "datos.fecha.elige");
  const cerrar = () => setAbierto(false);

  return (
    <Popover open={abierto} onOpenChange={setAbierto}>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={p.id}
          aria-describedby={p["aria-describedby"]}
          aria-invalid={p["aria-invalid"]}
          data-testid={p["data-testid"]}
          disabled={p.deshabilitado}
          aria-label={`${etiqueta}: ${texto}`}
          data-valor={p.rango ? (p.valor ? `${p.valor.desde}/${p.valor.hasta}` : "") : (p.valor ?? "")}
          className={cn(campoBase, "flex h-[var(--h-ctl)] items-center gap-2 text-left", p.className)}
        >
          <CalendarDays aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className={cn("min-w-0 flex-1 truncate tabular-nums", !elegido && "text-muted-foreground")}>{texto}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={etiqueta}
        className="w-[20.75rem]"
        collisionPadding={8}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          enFoco.current?.focus();
        }}
      >
        {p.rango && p.atajos?.length ? (
          <div className="mb-2 flex flex-wrap gap-1.5 border-b border-border pb-2">
            {p.atajos.map((a) => (
              <button
                key={a.id}
                type="button"
                aria-pressed={p.valor?.desde === a.desde && p.valor.hasta === a.hasta}
                className="h-11 rounded-control border border-border px-3 text-sm text-foreground hover:bg-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary aria-pressed:border-primary aria-pressed:bg-primary-soft aria-pressed:font-semibold aria-pressed:text-primary-ink"
                onClick={() => {
                  p.alCambiar({ desde: a.desde, hasta: a.hasta });
                  cerrar();
                }}
              >
                {a.etiqueta}
              </button>
            ))}
          </div>
        ) : null}
        <Calendario
          rango={p.rango === true}
          desde={p.rango ? (p.valor?.desde ?? null) : p.valor}
          hasta={p.rango ? (p.valor?.hasta ?? null) : p.valor}
          min={min}
          max={max}
          enFoco={enFoco}
          alElegir={(desde, hasta) => {
            if (p.rango) p.alCambiar({ desde, hasta });
            else p.alCambiar(desde);
            cerrar();
          }}
        />
        {!p.rango && p.borrable && p.valor ? (
          <button
            type="button"
            className="mt-1 h-11 w-full rounded-control text-sm font-semibold text-primary-ink hover:bg-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            onClick={() => {
              p.alCambiar(null);
              cerrar();
            }}
          >
            {t("datos.fecha.quitar")}
          </button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function Calendario({ rango, desde, hasta, min, max, enFoco, alElegir }: {
  readonly rango: boolean;
  readonly desde: string | null;
  readonly hasta: string | null;
  readonly min?: string | undefined;
  readonly max?: string | undefined;
  readonly enFoco: MutableRefObject<HTMLButtonElement | null>;
  readonly alElegir: (desde: string, hasta: string) => void;
}) {
  const t = useT(datos);
  const f = useFormatos();
  const hoy = hoyLocal();
  const [foco, setFoco] = useState(() => acotar(aDia(hasta) ? hasta! : hoy, min, max));
  const [inicio, setInicio] = useState<string | null>(null);
  const [apuntado, setApuntado] = useState<string | null>(null);
  const [verMeses, setVerMeses] = useState(false);
  const mes = foco.slice(0, 7);

  // Mientras falta el segundo toque, la franja sigue al puntero o al foco.
  const otro = inicio ? (apuntado ?? foco) : null;
  const a = inicio && otro ? (inicio < otro ? inicio : otro) : desde;
  const b = inicio && otro ? (inicio < otro ? otro : inicio) : hasta;

  const irA = (dia: string, enfocar = true) => {
    flushSync(() => {
      setFoco(acotar(dia, min, max));
      setApuntado(null);
    });
    if (enfocar) enFoco.current?.focus();
  };
  const teclear = (e: KeyboardEvent) => {
    const s = diaSemana(foco);
    const dia: Record<string, () => string> = {
      ArrowLeft: () => sumarDias(foco, -1),
      ArrowRight: () => sumarDias(foco, 1),
      ArrowUp: () => sumarDias(foco, -7),
      ArrowDown: () => sumarDias(foco, 7),
      Home: () => sumarDias(foco, -s),
      End: () => sumarDias(foco, 6 - s),
      PageUp: () => sumarMeses(foco, e.shiftKey ? -12 : -1),
      PageDown: () => sumarMeses(foco, e.shiftKey ? 12 : 1),
    };
    const nuevo = dia[e.key];
    if (!nuevo) return;
    e.preventDefault();
    irA(nuevo());
  };
  const elegir = (dia: string) => {
    if (!rango) return alElegir(dia, dia);
    if (!inicio) {
      setInicio(dia);
      setFoco(dia);
      setApuntado(null);
      return;
    }
    alElegir(inicio < dia ? inicio : dia, inicio < dia ? dia : inicio);
  };

  if (verMeses) {
    return (
      <PanelMeses
        mes={mes}
        elegido={mes}
        min={min?.slice(0, 7)}
        max={max?.slice(0, 7)}
        alElegir={(m) => {
          setVerMeses(false);
          irA(`${m}-01`);
        }}
      />
    );
  }

  const titulo = f.fecha(aDia(mes)!, "mesAnio", "UTC");
  const inicial = new Intl.DateTimeFormat(f.locale, { weekday: "narrow", timeZone: "UTC" });
  const completo = new Intl.DateTimeFormat(f.locale, { weekday: "long", timeZone: "UTC" });
  // 5 de enero de 2026 fue lunes.
  const semana = Array.from({ length: 7 }, (_, i) => aDia(sumarDias("2026-01-05", i))!);

  return (
    <div>
      <div className="flex items-center justify-between">
        <button type="button" className={BOTON_FLECHA} aria-label={t("datos.fecha.mesAnterior")} disabled={Boolean(min && `${mes}-01` <= min)} onClick={() => irA(sumarMeses(foco, -1), false)}>
          <ChevronLeft aria-hidden="true" className="size-5" />
        </button>
        <button
          type="button"
          className="flex h-11 items-center gap-1 rounded-control px-3 text-base font-semibold text-foreground hover:bg-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          aria-label={t("datos.fecha.cambiarMes", { mes: titulo })}
          onClick={() => setVerMeses(true)}
        >
          <span className="first-letter:uppercase" aria-live="polite">{titulo}</span>
          <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground" />
        </button>
        <button type="button" className={BOTON_FLECHA} aria-label={t("datos.fecha.mesSiguiente")} disabled={Boolean(max && sumarMeses(mes, 1) > max.slice(0, 7))} onClick={() => irA(sumarMeses(foco, 1), false)}>
          <ChevronRight aria-hidden="true" className="size-5" />
        </button>
      </div>
      <div role="grid" aria-label={titulo} onKeyDown={teclear} onPointerLeave={() => setApuntado(null)}>
        <div role="row" className="grid grid-cols-7">
          {semana.map((d) => (
            <span key={d.getTime()} role="columnheader" aria-label={completo.format(d)} className="flex h-7 items-center justify-center text-xs font-semibold uppercase text-muted-foreground">
              {inicial.format(d)}
            </span>
          ))}
        </div>
        {semanasDelMes(mes).map((fila, i) => (
          <div key={i} role="row" className="grid grid-cols-7">
            {fila.map((dia, j) => {
              if (!dia) return <span key={j} role="gridcell" className="h-11" />;
              const punta = dia === a || dia === b;
              const dentro = Boolean(a && b && dia >= a && dia <= b);
              return (
                <span
                  key={dia}
                  role="gridcell"
                  aria-selected={dentro}
                  className={cn("h-11", dentro && a !== b && "bg-primary-soft", dia === a && "rounded-l-full", dia === b && "rounded-r-full")}
                >
                  <button
                    ref={dia === foco ? enFoco : undefined}
                    type="button"
                    tabIndex={dia === foco ? 0 : -1}
                    data-dia={dia}
                    aria-label={f.fecha(aDia(dia)!, "larga", "UTC")}
                    aria-current={dia === hoy ? "date" : undefined}
                    disabled={fuera(dia, min, max)}
                    onClick={() => elegir(dia)}
                    onPointerEnter={(e) => (inicio && e.pointerType === "mouse" ? setApuntado(dia) : undefined)}
                    className={cn(
                      "flex h-11 w-full items-center justify-center rounded-full text-sm tabular-nums text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:opacity-35",
                      dia === hoy && "font-bold underline underline-offset-4",
                      punta ? "bg-primary font-semibold text-primary-foreground focus-visible:outline-primary-foreground" : "enabled:hover:bg-soft",
                    )}
                  >
                    {Number(dia.slice(8))}
                  </button>
                </span>
              );
            })}
          </div>
        ))}
      </div>
      {rango ? (
        <p className="m-0 pt-1 text-center text-xs text-muted-foreground" aria-live="polite">
          {t(inicio ? "datos.fecha.eligeFin" : "datos.fecha.eligeInicio")}
        </p>
      ) : null}
    </div>
  );
}
