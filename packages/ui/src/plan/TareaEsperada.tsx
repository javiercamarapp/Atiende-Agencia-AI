// Una tarea automática en su pista: cuándo corrió, cuándo debía correr y ahora. Solo se guarda la última corrida, así que no se dibujan otras.
// Falla y atraso se distinguen por forma y palabra; el color solo acompaña. Los textos llegan traducidos y con su hora ya escrita.
import { X } from "../iconos.ts";
import { cn } from "../lib/utils";

export interface TareaEsperadaProps {
  /** Última corrida (ISO); `null` = nunca ha corrido. */
  readonly ultima: string | null;
  /** La última corrida terminó en error. */
  readonly fallo?: boolean;
  /** Hora que ya pasó sin que corriera (ISO). */
  readonly esperada?: string | null;
  /** Cuándo le toca de nuevo (ISO). */
  readonly siguiente?: string | null;
  readonly ahora: string | number;
  readonly textoUltima: string;
  readonly textoEsperada?: string;
  readonly textoSiguiente?: string;
  readonly textoAhora: string;
}

/** Posición en la pista (0 a 100) de cada momento conocido; `null` si no hay dos momentos distintos que comparar. */
export function medirTarea(momentos: Readonly<Record<string, string | number | null | undefined>>): Readonly<Record<string, number>> | null {
  const tiempos = Object.entries(momentos).flatMap(([k, v]) => {
    const t = v === null || v === undefined ? NaN : new Date(v).getTime();
    return Number.isFinite(t) ? [[k, t] as const] : [];
  });
  const min = Math.min(...tiempos.map(([, t]) => t));
  const max = Math.max(...tiempos.map(([, t]) => t));
  if (tiempos.length < 2 || max <= min) return null;
  return Object.fromEntries(tiempos.map(([k, t]) => [k, ((t - min) / (max - min)) * 100]));
}

const Corrio = ({ fallo }: { readonly fallo: boolean }) =>
  fallo ? (
    <span className="flex size-4 items-center justify-center rounded-full bg-destructive text-white"><X className="size-3" strokeWidth={3} /></span>
  ) : (
    <span className="block size-3 rounded-full bg-chart-1 ring-2 ring-card" />
  );
const Falto = () => <span className="block size-3 rotate-45 border-2 border-destructive bg-card" />;
const LeToca = () => <span className="block size-3 rounded-full border-2 border-chart-4 bg-card" />;
const Ahora = () => <span className="block h-4 w-0.5 bg-foreground" />;

export function TareaEsperada({ ultima, fallo = false, esperada = null, siguiente = null, ahora, textoUltima, textoEsperada, textoSiguiente, textoAhora }: TareaEsperadaProps) {
  const m = medirTarea({ ultima, esperada, siguiente: esperada ? null : siguiente, ahora });
  const en = (k: string) => ({ left: `${m?.[k] ?? 0}%` });
  const punto = "absolute top-1/2 -translate-x-1/2 -translate-y-1/2";
  return (
    <div className="grid min-w-0 gap-2" data-testid="tarea-esperada" data-estado={esperada ? "atrasada" : fallo ? "fallo" : "bien"}>
      {m ? (
        <div aria-hidden="true" className="relative mx-2 h-4">
          <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-chart-6" />
          {m.ultima !== undefined && m.ahora !== undefined ? <span className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-chart-4" style={{ left: `${m.ultima}%`, width: `${(m.esperada ?? m.ahora) - m.ultima}%` }} /> : null}
          {m.esperada !== undefined && m.ahora !== undefined ? <span data-testid="tarea-atraso" className="absolute top-1/2 -translate-y-1/2 border-t-2 border-dashed border-destructive" style={{ left: `${m.esperada}%`, width: `${m.ahora - m.esperada}%` }} /> : null}
          {m.siguiente !== undefined ? <span className={punto} style={en("siguiente")}><LeToca /></span> : null}
          <span className={punto} style={en("ahora")}><Ahora /></span>
          {m.ultima !== undefined ? <span className={punto} style={en("ultima")}><Corrio fallo={fallo} /></span> : null}
          {m.esperada !== undefined ? <span className={punto} style={en("esperada")}><Falto /></span> : null}
        </div>
      ) : null}
      <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-1 p-0 text-xs text-muted-foreground">
        <Leyenda icono={<Corrio fallo={fallo} />} texto={textoUltima} mal={fallo} />
        {esperada && textoEsperada ? <Leyenda icono={<Falto />} texto={textoEsperada} mal /> : null}
        <Leyenda icono={<Ahora />} texto={textoAhora} />
        {!esperada && siguiente && textoSiguiente ? <Leyenda icono={<LeToca />} texto={textoSiguiente} /> : null}
      </ul>
    </div>
  );
}

function Leyenda({ icono, texto, mal = false }: { readonly icono: React.ReactNode; readonly texto: string; readonly mal?: boolean }) {
  return (
    <li className={cn("flex items-center gap-1.5", mal && "font-semibold text-destructive")}>
      <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">{icono}</span>
      {texto}
    </li>
  );
}
