import * as React from "react";

export interface ListaPorDiaProps<T> {
  readonly filas: readonly T[];
  readonly idDe: (fila: T) => string;
  /** Clave del día de la fila (`AAAA-MM-DD` en la zona del negocio). */
  readonly diaDe: (fila: T) => string;
  readonly tituloDia: (dia: string) => string;
  readonly fila: (fila: T) => React.ReactNode;
  readonly aria: string;
}

/** Agrupa por día lo ya cargado, en el orden en que llegó. No cuenta ni promete el total del día: puede faltar una página. */
export function ListaPorDia<T>({ filas, idDe, diaDe, tituloDia, fila, aria }: ListaPorDiaProps<T>) {
  const base = React.useId();
  const dias = new Map<string, T[]>();
  for (const f of filas) {
    const d = diaDe(f);
    const grupo = dias.get(d);
    if (grupo) grupo.push(f);
    else dias.set(d, [f]);
  }
  return (
    <div role="group" aria-label={aria} className="por-dia" data-testid="lista-por-dia">
      {[...dias].map(([dia, suyas]) => (
        <section key={dia} aria-labelledby={`${base}${dia}`}>
          <h3 id={`${base}${dia}`}>{tituloDia(dia)}</h3>
          <ul>
            {suyas.map((f) => (
              <li key={idDe(f)}>{fila(f)}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
