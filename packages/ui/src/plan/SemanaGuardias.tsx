// La semana del equipo dibujada: siete carriles de 24 horas (en el teléfono, un día a la vez, en vertical). Cada turno es un bloque en su hora con quien lo
// cubre; si pasa de la medianoche sigue en el carril siguiente. Un día sin nadie va rayado y en rojo; un rato sin nadie, rayado en gris.
// No sabe de reglas: la página manda los tramos (también los huecos) y todos los textos ya escritos.
import { useState } from "react";
import { CircleAlert } from "../iconos.ts";
import { cn } from "../lib/utils";

const DIA_MIN = 1440;
/** Renglón de 48 px: el bloque de 44 se puede tocar completo. */
const ALTO = 48;

export interface TramoGuardia {
  readonly id: string;
  /** Lugar del día en `dias` (0 a 6), no el número de día del calendario. */
  readonly dia: number;
  /** Minutos desde la medianoche; `hasta` pasa de 1440 si termina al día siguiente. */
  readonly desde: number;
  readonly hasta: number;
  /** `turno` con gente · `vacio` turno sin nadie · `hueco` rato sin turno · `descubierto` el día entero sin nadie. */
  readonly tipo: "turno" | "vacio" | "hueco" | "descubierto";
  /** «Lucía Xool», «Sin cubrir»: lo que se lee dentro del bloque. */
  readonly titulo: string;
  readonly detalle?: string;
  readonly iniciales?: string;
  /** Es de quien está viendo la pantalla. */
  readonly mio?: boolean;
  /** Lo que oye el lector: día, horas y quién. */
  readonly aria: string;
}
export interface DiaGuardia {
  readonly corto: string;
  readonly largo: string;
  readonly letra: string;
}
export interface SemanaGuardiasProps {
  readonly dias: readonly DiaGuardia[];
  readonly tramos: readonly TramoGuardia[];
  /** Día (lugar en `dias`) y minuto actuales en la hora del negocio; sin dato no hay línea. */
  readonly ahora: { readonly dia: number; readonly minutos: number } | null;
  readonly aria: string;
  readonly hora: (minutos: number) => string;
  readonly textos: { readonly dia: string; readonly horas: string; readonly quien: string; readonly ahora: string; readonly nadie: string };
  /** Sin esto el dibujo es de solo lectura. */
  readonly alElegir?: (tramo: TramoGuardia) => void;
}

interface Parte {
  readonly tramo: TramoGuardia;
  readonly desde: number;
  readonly hasta: number;
  readonly viene: boolean;
  readonly sigue: boolean;
  readonly fila: number;
}

/** Los pedazos que caen en un día (lo que viene de ayer incluido), en filas que no se enciman. */
export function partesDelDia(tramos: readonly TramoGuardia[], dia: number): readonly Parte[] {
  const ayer = (dia + 6) % 7;
  const crudas = tramos.flatMap((t) => {
    const p: Omit<Parte, "fila">[] = [];
    if (t.dia === dia) p.push({ tramo: t, desde: t.desde, hasta: Math.min(t.hasta, DIA_MIN), viene: false, sigue: t.hasta > DIA_MIN });
    if (t.dia === ayer && t.hasta > DIA_MIN) p.push({ tramo: t, desde: 0, hasta: t.hasta - DIA_MIN, viene: true, sigue: false });
    return p;
  });
  crudas.sort((a, b) => a.desde - b.desde || b.hasta - a.hasta);
  const fines: number[] = [];
  return crudas.map((p) => {
    let fila = fines.findIndex((f) => f <= p.desde);
    if (fila < 0) fila = fines.length;
    fines[fila] = p.hasta;
    return { ...p, fila };
  });
}

const CUERPO: Readonly<Record<TramoGuardia["tipo"], string>> = {
  turno: "bg-chart-4 text-foreground",
  vacio: "border border-dashed border-input bg-card text-muted-foreground",
  hueco: "border border-border-strong text-muted-foreground",
  descubierto: "border-[1.5px] border-destructive text-destructive",
};
/** Rayado con color del texto actual: el hueco se ve aunque el rojo o el gris no se distingan. */
const RAYA = "repeating-linear-gradient(-45deg, transparent 0 6px, color-mix(in srgb, currentColor 13%, transparent) 6px 7.5px)";
const conRaya = (t: TramoGuardia["tipo"]) => (t === "hueco" || t === "descubierto" ? { backgroundImage: RAYA } : {});

function Contenido({ tramo, angosto }: { readonly tramo: TramoGuardia; readonly angosto: boolean }) {
  return (
    <>
      {tramo.tipo === "descubierto" ? <CircleAlert aria-hidden="true" className="size-4 shrink-0" /> : null}
      {tramo.iniciales ? (
        <span aria-hidden="true" className={cn(angosto && "max-xl:hidden", "grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold", tramo.mio ? "bg-card text-primary" : "bg-primary text-primary-foreground")}>
          {tramo.iniciales}
        </span>
      ) : null}
      {angosto ? null : (
        <span className="min-w-0 truncate">
          <span className="font-semibold">{tramo.titulo}</span>
          {tramo.detalle ? <span className="ml-1.5">{tramo.detalle}</span> : null}
        </span>
      )}
    </>
  );
}

export function SemanaGuardias({ dias, tramos, ahora, aria, hora, textos, alElegir }: SemanaGuardiasProps) {
  const [elegido, setElegido] = useState(ahora?.dia ?? 0);
  const alMinuto = (m: number) => `${(m / DIA_MIN) * 100}%`;
  const bloque = (p: Parte, clase: string, estilo: React.CSSProperties, angosto: boolean) => {
    const { tramo } = p;
    const c = cn(
      "flex min-w-0 items-center gap-1.5 overflow-hidden px-2 text-left text-xs",
      CUERPO[tramo.tipo],
      tramo.mio && tramo.tipo === "turno" && "bg-primary text-primary-foreground",
      p.viene ? "rounded-l-none" : "rounded-l-lg",
      p.sigue ? "rounded-r-none" : "rounded-r-lg",
      angosto && "justify-center px-0",
      clase,
    );
    const cuerpo = <Contenido tramo={tramo} angosto={angosto} />;
    const comun = { "data-testid": `guardia-${tramo.tipo}`, "data-mio": tramo.mio || undefined, title: tramo.aria, style: { ...estilo, ...conRaya(tramo.tipo) } };
    return alElegir ? (
      <button key={`${tramo.id}-${p.viene}`} type="button" aria-label={tramo.aria} className={cn(c, "transition-[filter] hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring")} onClick={() => alElegir(tramo)} {...comun}>
        {cuerpo}
      </button>
    ) : (
      <span key={`${tramo.id}-${p.viene}`} aria-hidden="true" className={c} {...comun}>
        {cuerpo}
      </span>
    );
  };
  const deHoy = partesDelDia(tramos, elegido);

  return (
    <div data-testid="semana-guardias">
      <div role="group" aria-label={aria} className="hidden md:block">
        <div aria-hidden="true" className="relative ml-24 h-5 text-xs text-muted-foreground">
          {[0, 6, 12, 18, 24].map((h) => (
            <span key={h} className={cn("absolute whitespace-nowrap", h === 24 ? "-translate-x-full" : h > 0 && "-translate-x-1/2")} style={{ left: alMinuto(h * 60) }}>
              {hora(h * 60)}
            </span>
          ))}
        </div>
        {dias.map((d, i) => {
          const partes = partesDelDia(tramos, i);
          const filas = Math.max(1, ...partes.map((p) => p.fila + 1));
          const hoy = ahora?.dia === i;
          return (
            <div key={d.largo} className="flex border-t border-border" data-testid="carril-guardia">
              <span className={cn("flex w-24 shrink-0 items-center text-sm", hoy ? "font-semibold text-foreground" : "text-muted-foreground")}>{d.largo}</span>
              <div className="relative min-w-0 flex-1" style={{ height: filas * ALTO }}>
                {[6, 12, 18].map((h) => (
                  <i key={h} aria-hidden="true" className="absolute inset-y-0 w-px bg-border" style={{ left: alMinuto(h * 60) }} />
                ))}
                {hoy ? <i aria-hidden="true" data-testid="guardia-ahora" title={textos.ahora} className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-primary" style={{ left: alMinuto(ahora.minutos) }} /> : null}
                {partes.map((p) => bloque(p, "absolute h-11", { left: alMinuto(p.desde), width: `calc(${alMinuto(p.hasta - p.desde)} - ${p.sigue ? 0 : 2}px)`, top: p.fila * ALTO + 2 }, p.hasta - p.desde < 150))}
                {hoy ? <i aria-hidden="true" className="pointer-events-none absolute top-0 z-10 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-card" style={{ left: alMinuto(ahora.minutos) }} /> : null}
              </div>
            </div>
          );
        })}
      </div>

      <div className="md:hidden">
        <div className="grid grid-cols-7 gap-1" role="group" aria-label={textos.dia}>
          {dias.map((d, i) => {
            const falta = tramos.some((t) => t.dia === i && t.tipo === "descubierto");
            return (
              <button
                key={d.largo}
                type="button"
                aria-pressed={elegido === i}
                aria-label={falta ? `${d.largo}: ${textos.nadie}` : d.largo}
                onClick={() => setElegido(i)}
                className={cn("relative grid h-11 place-items-center rounded-xl border text-sm font-semibold", elegido === i ? "border-primary bg-primary text-primary-foreground" : falta ? "border-destructive bg-card text-destructive" : "border-border-strong bg-card text-foreground")}
              >
                {d.letra}
              </button>
            );
          })}
        </div>
        <p className="mb-1 mt-3 text-sm font-semibold text-foreground">{dias[elegido]?.largo}</p>
        {deHoy.length === 0 ? <p className="m-0 text-sm text-muted-foreground">{textos.nadie}</p> : null}
        <ol className="m-0 grid list-none gap-1.5 p-0">
          {deHoy.map((p) => (
            <li key={`${p.tramo.id}-${p.viene}`} className="flex items-stretch gap-3">
              <span className="flex w-16 shrink-0 flex-col justify-center text-right text-xs tabular-nums text-muted-foreground">
                <span>{hora(p.desde)}</span>
                <span>{hora(p.viene ? p.hasta : p.tramo.hasta)}</span>
              </span>
              {bloque({ ...p, viene: false, sigue: false }, "min-h-14 flex-1 !text-sm", {}, false)}
            </li>
          ))}
        </ol>
      </div>

      <div className="sr-only">
      <table>
        <caption>{aria}</caption>
        <thead>
          <tr>
            <th scope="col">{textos.dia}</th>
            <th scope="col">{textos.horas}</th>
            <th scope="col">{textos.quien}</th>
          </tr>
        </thead>
        <tbody>
          {[...tramos].sort((a, b) => a.dia - b.dia || a.desde - b.desde).map((t) => (
            <tr key={t.id}>
              <th scope="row">{dias[t.dia]?.largo}</th>
              <td>{`${hora(t.desde)} – ${hora(t.hasta)}`}</td>
              <td>{t.detalle ? `${t.titulo} ${t.detalle}` : t.titulo}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}
