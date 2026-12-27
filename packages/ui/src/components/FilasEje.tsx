// Renglones sobre un mismo eje: tramos (de cuándo a cuándo, de cuánto a cuánto) y marcas (meta, antes, un pedido). El texto va siempre
// fuera del color y la página lo manda ya formateado; aquí no se calcula ni se redondea nada.
import { cn } from "../lib/utils";
import { useT } from "../i18n/proveedor";
import { graficas } from "../i18n/mensajes/graficas.ts";

export interface FilaEje {
  readonly id: string;
  readonly etiqueta: string;
  readonly texto: string;
  readonly resaltada?: boolean;
  readonly tramos: readonly { readonly desde: number; readonly hasta: number; readonly tono: "acento" | "suave" }[];
  readonly marcas?: readonly { readonly valor: number; readonly tipo: "meta" | "antes" | "punto" | "hueco"; readonly etiqueta: string }[];
}

export interface FilasEjeProps {
  readonly filas: readonly FilaEje[];
  readonly min: number;
  readonly max: number;
  readonly cortes: readonly { readonly valor: number; readonly texto: string }[];
  readonly aria: string;
  /** Cómo se llaman las rayas en la leyenda de abajo cuando no son «Meta» y «Antes» («Su ritmo»). */
  readonly leyenda?: { readonly meta?: string; readonly antes?: string };
}

export function FilasEje({ filas, min, max, cortes, aria, leyenda }: FilasEjeProps) {
  const t = useT(graficas);
  const rango = max - min;
  const pct = (v: number) => (rango > 0 && Number.isFinite(v) ? Math.min(100, Math.max(0, ((v - min) / rango) * 100)) : null);
  const guias = cortes.flatMap((c) => {
    const x = pct(c.valor);
    return x === null ? [] : [{ x, texto: c.texto }];
  });
  const tipos = new Set(filas.flatMap((f) => (f.marcas ?? []).map((m) => m.tipo)));
  return (
    <div className="eje-caja" data-testid="filas-eje">
      <ul className="eje" aria-label={aria}>
        {filas.map((f) => (
          <li key={f.id} className={cn("eje-f", f.resaltada && "on")} data-testid="fila-eje">
            <span className="eje-n">{f.etiqueta}</span>
            <span className="eje-v">{f.texto}</span>
            <span className="eje-t" aria-hidden="true">
              {guias.map((g) => (
                <i key={g.x} className="eje-g" style={{ left: `${g.x}%` }} />
              ))}
              {f.tramos.map((tr, i) => {
                const a = pct(tr.desde);
                const b = pct(tr.hasta);
                return a === null || b === null || b <= a ? null : <i key={i} className="eje-b" data-testid="eje-tramo" data-tono={tr.tono} style={{ left: `${a}%`, width: `${b - a}%` }} />;
              })}
              {(f.marcas ?? []).map((m, i) => {
                const x = pct(m.valor);
                return x === null ? null : <i key={`m${i}`} className="eje-m" data-testid="eje-marca" data-tipo={m.tipo} title={m.etiqueta} style={{ left: `${x}%` }} />;
              })}
            </span>
            {f.marcas?.length ? <span className="sr">{f.marcas.map((m) => m.etiqueta).join("; ")}</span> : null}
          </li>
        ))}
        {guias.length > 0 && rango > 0 ? (
          <li className="eje-f eje-cortes" aria-hidden="true">
            <span className="eje-t">
              {guias.map((g) => (
                <span key={g.x} data-lado={g.x < 4 ? "ini" : g.x > 96 ? "fin" : undefined} style={{ left: `${g.x}%` }}>
                  {g.texto}
                </span>
              ))}
            </span>
          </li>
        ) : null}
      </ul>
      {tipos.has("meta") || tipos.has("antes") ? (
        <p className="eje-ley" aria-hidden="true">
          {(["meta", "antes"] as const).map((x) =>
            tipos.has(x) ? (
              <span key={x}>
                <i className="eje-m" data-tipo={x} />
                {leyenda?.[x] ?? t(`graficas.eje.${x}`)}
              </span>
            ) : null,
          )}
        </p>
      ) : null}
    </div>
  );
}
