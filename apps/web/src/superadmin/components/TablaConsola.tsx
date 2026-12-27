// DataTable de la consola con renglones de dos líneas en teléfono: título, una línea de apoyo y lo que va al final (cifra o botones). Desde
// 861 px (donde el dock deja su lugar a la barra) es la DataTable de siempre, con su orden, su paginación y sus estados. Cargando, error y vacío siempre los pinta la DataTable.
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Button, DataTable, useT } from "@atiende/ui";
import type { DataTableProps } from "@atiende/ui";
import { superadminComun } from "@atiende/ui/i18n/superadmin/comun";

const CONSULTA = "(max-width: 860px)";
const leer = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(CONSULTA).matches;

function useTelefono(): boolean {
  const [v, setV] = useState(leer);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(CONSULTA);
    const alCambiar = () => setV(mq.matches);
    mq.addEventListener("change", alCambiar);
    return () => mq.removeEventListener("change", alCambiar);
  }, []);
  return v;
}

export interface RenglonTelefono {
  readonly titulo: ReactNode;
  /** Va junto al título: solo lo que pide atención. */
  readonly marca?: ReactNode;
  readonly sub?: ReactNode;
  readonly fin?: ReactNode;
}

export interface TablaConsolaProps<T> extends DataTableProps<T> {
  readonly telefono: (fila: T) => RenglonTelefono;
}

export function TablaConsola<T>({ telefono, ...tabla }: TablaConsolaProps<T>) {
  const t = useT(superadminComun);
  const enTelefono = useTelefono();
  const { filas, obtenerId, etiqueta, estado, atributosFila, onFilaClick, paginacion } = tabla;
  const paso = paginacion === false ? filas.length : (paginacion?.tamano ?? 10);
  const [paginas, setPaginas] = useState(1);
  if (!enTelefono || filas.length === 0 || (estado !== undefined && estado !== "ok")) return <DataTable {...tabla} />;
  const visibles = filas.slice(0, paso * paginas);
  return (
    <>
      <ul aria-label={etiqueta} className="lista">
        {visibles.map((f) => {
          const r = telefono(f);
          const texto = (
            <span className="sp block text-left">
              <span className="li-t flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>{r.titulo}</span>
                {r.marca}
              </span>
              {r.sub ? <span className="li-s block">{r.sub}</span> : null}
            </span>
          );
          return (
            <li key={obtenerId(f)} className="li" {...atributosFila?.(f)}>
              {onFilaClick ? (
                <button type="button" className="sp min-h-11" onClick={() => onFilaClick(f)}>
                  {texto}
                </button>
              ) : (
                texto
              )}
              {r.fin ? <span className="shrink-0 text-right text-ui tabular-nums text-foreground">{r.fin}</span> : null}
            </li>
          );
        })}
      </ul>
      {visibles.length < filas.length ? (
        <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setPaginas((p) => p + 1)}>
          {t("superadmin.comun.verMas", { n: Math.min(paso, filas.length - visibles.length) })}
        </Button>
      ) : null}
    </>
  );
}
