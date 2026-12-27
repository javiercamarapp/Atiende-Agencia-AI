// A quién le llega una campaña: un punto por cliente. Con mensaje, en acento; el grupo sin mensaje (para comparar), hueco.
// Con más de 200 clientes los puntos ya no se cuentan: una barra partida en lo mismo.
import { BarraPartes } from "./BarraPartes";
import { useFormatos } from "../i18n/useFormatos";

export interface PublicoCampanaProps {
  readonly conMensaje: number;
  readonly sinMensaje: number;
  readonly textos: { readonly conMensaje: string; readonly sinMensaje: string; /** Lo que oye el lector. */ readonly aria: string };
}

export const MAX_PUNTOS = 200;

export function PublicoCampana({ conMensaje, sinMensaje, textos }: PublicoCampanaProps) {
  const f = useFormatos();
  const total = conMensaje + sinMensaje;
  if (!(total > 0)) return null;
  if (total > MAX_PUNTOS) {
    return (
      <BarraPartes
        total={total}
        texto={textos.aria}
        partes={[
          { id: "con", etiqueta: textos.conMensaje, valor: conMensaje, tono: "acento" },
          { id: "sin", etiqueta: textos.sinMensaje, valor: sinMensaje, tono: "contorno" },
        ]}
      />
    );
  }
  return (
    <div data-testid="publico-campana" className="min-w-0">
      <div role="img" aria-label={textos.aria} className="flex flex-wrap gap-1">
        {Array.from({ length: total }, (_, i) => (
          <i key={i} data-con={i < conMensaje || undefined} className={i < conMensaje ? "size-2.5 rounded-full bg-chart-1" : "size-2.5 rounded-full border-2 border-chart-2 bg-card"} />
        ))}
      </div>
      <p aria-hidden="true" className="m-0 mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <i className="size-2 rounded-full bg-chart-1" />
          {`${f.numero(conMensaje)} ${textos.conMensaje}`}
        </span>
        {sinMensaje > 0 ? (
          <span className="inline-flex items-center gap-1.5">
            <i className="size-2 rounded-full border-2 border-chart-2" />
            {`${f.numero(sinMensaje)} ${textos.sinMensaje}`}
          </span>
        ) : null}
      </p>
    </div>
  );
}
