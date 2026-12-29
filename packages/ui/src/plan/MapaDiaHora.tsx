// Mapa por día y hora en el orden del día de negocio: empieza cuando abre y termina con el cierre, aunque sea de madrugada.
// Las horas seguidas sin nada se juntan en una franja que se abre al tocarla: no se esconde ninguna. En el teléfono se voltea (horas hacia abajo).
import { useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown } from "../iconos.ts";

import { cn } from "../lib/utils";
import { useAnchoMedido } from "../lib/ancho-medido";
import { horaReloj } from "../lib/formato-preset";
import { useT } from "../i18n/proveedor";
import { graficas } from "../i18n/mensajes/graficas.ts";
import { tramosDeHoras } from "../lib/horas-negocio";

export { horasDeNegocio } from "../lib/horas-negocio";

export interface CeldaDiaHora {
  /** 0 = lunes … 6 = domingo. */
  readonly dia: number;
  /** 0 … 23. */
  readonly hora: number;
  readonly valor: number;
}
export interface MapaDiaHoraProps {
  readonly celdas: readonly CeldaDiaHora[];
  readonly formato: (v: number) => string;
  /** «ventas», «pedidos»: para la franja, la leyenda y el lector. */
  readonly metrica: string;
  readonly sinDatos: string;
  /** Abre lo que hay detrás de una celda con dato. Sin esto las celdas no se tocan. */
  readonly alElegir?: (celda: CeldaDiaHora) => void;
  /** La celda abierta: queda en acento y las demás bajan. */
  readonly elegida?: { readonly dia: number; readonly hora: number } | null;
}

const ANCHO_VOLTEAR = 620;
const ACENTO = (v: number) => `hsl(var(--chart-1) / ${v.toFixed(3)})`;

export function MapaDiaHora({ celdas, formato, metrica, sinDatos, alElegir, elegida = null }: MapaDiaHoraProps) {
  const t = useT(graficas);
  const [ref, ancho] = useAnchoMedido<HTMLDivElement>(1200, 0);
  const [abiertas, setAbiertas] = useState<ReadonlySet<number>>(new Set());
  const [foco, setFoco] = useState<string | null>(null);
  const caja = useRef<HTMLDivElement>(null);
  const conDato = celdas.filter((c) => Number.isFinite(c.valor));
  const max = Math.max(0, ...conDato.map((c) => c.valor));
  if (max <= 0) {
    return (
      <p role="status" data-testid="grafica-sin-datos" className="py-6 text-center text-xs text-faint">
        {sinDatos}
      </p>
    );
  }
  const volteado = ancho < ANCHO_VOLTEAR;
  const porClave = new Map(conDato.map((c) => [`${c.dia}:${c.hora}`, c]));
  const pico = conDato.reduce((m, c) => (c.valor > m.valor ? c : m));
  const dias = ([0, 1, 2, 3, 4, 5, 6] as const).map((d) => t(`graficas.dia.${d}`));
  // Cada carril es una hora o una franja vacía cerrada; abierta, sus horas salen como las demás.
  const carriles = tramosDeHoras(new Set(conDato.filter((c) => c.valor > 0).map((c) => c.hora))).flatMap((x): { franja: readonly number[] | null; hora: number | null }[] =>
    x.vacio && !abiertas.has(x.horas[0]!) ? [{ franja: x.horas, hora: null }] : x.horas.map((hora) => ({ franja: x.vacio ? x.horas : null, hora })),
  );
  const horas = carriles.flatMap((c) => (c.hora === null ? [] : [c.hora]));
  const primera = elegida ? `${elegida.dia}:${elegida.hora}` : `${pico.dia}:${pico.hora}`;
  const enFoco = foco && porClave.has(foco) ? foco : primera;
  const cadaCuanto = !volteado && ancho / Math.max(1, carriles.length) < 58 ? 2 : 1;

  const mover = (e: KeyboardEvent<HTMLButtonElement>, dia: number, hora: number) => {
    const [enDia, enHora] = volteado ? (["ArrowLeft/ArrowRight", "ArrowUp/ArrowDown"] as const) : (["ArrowUp/ArrowDown", "ArrowLeft/ArrowRight"] as const);
    const paso = (par: string) => (par.split("/")[0] === e.key ? -1 : par.split("/")[1] === e.key ? 1 : 0);
    const dDia = paso(enDia);
    const dHora = paso(enHora);
    if (!dDia && !dHora) return;
    e.preventDefault();
    let d = dia;
    let i = horas.indexOf(hora);
    for (let n = 0; n < 24; n++) {
      d += dDia;
      i += dHora;
      const h = horas[i];
      if (d < 0 || d > 6 || h === undefined) return;
      if ((porClave.get(`${d}:${h}`)?.valor ?? 0) > 0) {
        setFoco(`${d}:${h}`);
        caja.current?.querySelector<HTMLElement>(`[data-celda="${d}:${h}"]`)?.focus();
        return;
      }
    }
  };

  const celda = (dia: number, hora: number) => {
    const c = porClave.get(`${dia}:${hora}`);
    const clave = `${dia}:${hora}`;
    const valor = c?.valor ?? 0;
    const esPico = c === pico;
    const abierta = elegida?.dia === dia && elegida.hora === hora;
    const nombre = valor > 0 ? `${dias[dia]}, ${horaReloj(hora)}: ${formato(valor)}` : t("graficas.calor.celdaVacia", { fila: dias[dia]!, hora: horaReloj(hora) });
    const clase = cn(
      "relative grid min-w-0 place-items-center rounded-md motion-safe:transition-opacity motion-safe:duration-[160ms]",
      volteado ? "h-7" : "h-8",
      valor <= 0 && "bg-chart-6/50",
      esPico && "z-[1] outline outline-2 outline-offset-1 outline-foreground",
      elegida && !abierta && "opacity-45",
      abierta && "z-[1] outline outline-2 outline-offset-1 outline-primary",
    );
    const fondo = valor > 0 ? { backgroundColor: abierta ? ACENTO(1) : ACENTO(0.12 + 0.88 * (valor / max)) } : undefined;
    const dentro = esPico && !volteado && ancho / carriles.length >= 58 ? <span aria-hidden="true" className="text-xs font-semibold tabular-nums text-primary-foreground">{formato(valor)}</span> : null;
    if (!alElegir || valor <= 0) {
      return (
        <span key={clave} data-testid={valor > 0 ? "mapa-celda" : "mapa-celda-vacia"} data-valor={valor} title={nombre} className={clase} style={fondo}>
          {dentro}
        </span>
      );
    }
    return (
      <button
        key={clave}
        type="button"
        data-testid="mapa-celda"
        data-valor={valor}
        data-celda={clave}
        title={nombre}
        aria-label={nombre}
        aria-pressed={abierta || undefined}
        tabIndex={clave === enFoco ? 0 : -1}
        className={cn(clase, "after:hidden hover:outline hover:outline-2 hover:outline-offset-1 hover:outline-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary")}
        style={fondo}
        onFocus={() => setFoco(clave)}
        onKeyDown={(e) => mover(e, dia, hora)}
        onClick={() => alElegir(c!)}
      >
        {dentro}
      </button>
    );
  };

  const textoFranja = (hs: readonly number[]) => t("graficas.calor.franja", { desde: horaReloj(hs[0]!), hasta: horaReloj(hs[hs.length - 1]!), metrica });
  const abrir = (hs: readonly number[]) => setAbiertas((a) => new Set([...a, hs[0]!]));
  const cerrar = () => setAbiertas(new Set());
  const etiquetaHora = "flex items-center text-xs tabular-nums text-muted-foreground";

  return (
    <div ref={ref} className="min-w-0" data-testid="heatmap">
      <div ref={caja} role="group" aria-label={t("graficas.calor.aria", { metrica, maximo: formato(pico.valor), dia: dias[pico.dia]!, hora: horaReloj(pico.hora) })} data-volteado={volteado || undefined}>
        {volteado ? (
          <div className="grid gap-0.5" style={{ gridTemplateColumns: "3.25rem repeat(7, minmax(0, 1fr))" }}>
            <span />
            {dias.map((d) => (
              <span key={d} className="pb-1 text-center text-xs text-muted-foreground">
                {d}
              </span>
            ))}
            {carriles.map((c) =>
              c.hora === null ? (
                <button
                  key={`f${c.franja![0]}`}
                  type="button"
                  data-testid="mapa-franja"
                  onClick={() => abrir(c.franja!)}
                  className="col-span-full my-0.5 flex min-h-11 items-center justify-center gap-1 rounded-md bg-chart-6/50 text-xs text-muted-foreground after:hidden hover:text-foreground"
                >
                  {textoFranja(c.franja!)}
                  <ChevronDown aria-hidden="true" className="size-3.5" />
                </button>
              ) : (
                <div key={c.hora} className="contents">
                  <span className={etiquetaHora}>{horaReloj(c.hora)}</span>
                  {dias.map((_, d) => celda(d, c.hora!))}
                </div>
              ),
            )}
          </div>
        ) : (
          <div className="grid gap-0.5" style={{ gridTemplateColumns: `2.25rem ${carriles.map((c) => (c.hora === null ? "1.5rem" : "minmax(0, 1fr)")).join(" ")}`, gridTemplateRows: `1.25rem repeat(7, 2rem)`, gridAutoFlow: "column" }}>
            <span />
            {dias.map((d) => (
              <span key={d} className={etiquetaHora}>
                {d}
              </span>
            ))}
            {carriles.map((c, i) =>
              c.hora === null ? (
                <button
                  key={`f${c.franja![0]}`}
                  type="button"
                  data-testid="mapa-franja"
                  title={textoFranja(c.franja!)}
                  onClick={() => abrir(c.franja!)}
                  className="grid place-items-center overflow-hidden rounded-md bg-chart-6/50 text-xs text-muted-foreground after:hidden hover:text-foreground"
                  style={{ gridRow: "2 / span 7", gridColumn: i + 2 }}
                >
                  <span className="rotate-180 whitespace-nowrap [writing-mode:vertical-rl]">{textoFranja(c.franja!)}</span>
                </button>
              ) : (
                <div key={c.hora} className="contents">
                  <span className={cn(etiquetaHora, "justify-center whitespace-nowrap", i % cadaCuanto !== 0 && "invisible")} style={{ gridColumn: i + 2, gridRow: 1 }}>
                    {horaReloj(c.hora)}
                  </span>
                  {dias.map((_, d) => (
                    <div key={d} className="grid min-w-0" style={{ gridColumn: i + 2, gridRow: d + 2 }}>
                      {celda(d, c.hora!)}
                    </div>
                  ))}
                </div>
              ),
            )}
          </div>
        )}
      </div>
      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span aria-hidden="true" className="inline-block h-2 w-16 rounded bg-gradient-to-r from-primary/10 to-primary" />
        {t("graficas.calor.leyenda", { metrica })}
        {abiertas.size > 0 ? (
          <button type="button" className="toque ml-auto min-h-8 font-semibold text-primary hover:underline" onClick={cerrar}>
            {t("graficas.calor.juntar", { metrica })}
          </button>
        ) : null}
      </p>
    </div>
  );
}
