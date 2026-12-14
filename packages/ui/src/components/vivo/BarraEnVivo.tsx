// Barra «en vivo» (rediseño estilo Skipper, 14-dic-2026): franja de ancho completo con las cifras operativas del momento. Es «tonta»:
// recibe las cifras YA formateadas (o null = «sin dato», nunca un 0 inventado) y que hacer al pulsar cada una (p. ej. filtrar el mapa).
// Escritorio: una sola linea; < 768: dos filas de cifras (ds3/vivo.css). El punto que late es un indicador de «en vivo», no una carga.
import * as React from "react";
import { useT } from "../../i18n/proveedor";
import { shell } from "../../i18n/mensajes/shell.ts";

export interface CifraEnVivo {
  readonly id: string;
  readonly etiqueta: string;
  /** Valor ya formateado; null = «sin dato». */
  readonly valor: string | null;
  /** Texto corto despues del valor (p. ej. «GPS hace 40 s»). */
  readonly detalle?: string;
  /** Pulsada = su filtro esta activo (aria-pressed). */
  readonly activa?: boolean;
  readonly onClick?: () => void;
}

export interface BarraEnVivoProps {
  readonly cifras: readonly CifraEnVivo[];
  /** Segundos desde la ultima respuesta del servidor; null mientras no hay ninguna. */
  readonly actualizadoHaceS: number | null;
  /** Desactualizado = la ultima consulta fallo o tiene mas de 2 intervalos: el punto deja de ser verde. */
  readonly desactualizado?: boolean;
  readonly etiqueta?: string;
  readonly className?: string;
}

export function BarraEnVivo({ cifras, actualizadoHaceS, desactualizado = false, etiqueta, className }: BarraEnVivoProps) {
  const t = useT(shell);
  const nombre = etiqueta ?? t("shell.enVivo");
  return (
    <section aria-label={nombre} data-testid="barra-en-vivo" className={["ds3-envivo", className].filter(Boolean).join(" ")}>
      <span className="ds3-envivo-titulo">
        <span className="ds3-latido" data-estado={desactualizado ? "desactualizado" : "vivo"} aria-hidden="true" />
        {nombre}
      </span>
      <ul className="ds3-envivo-cifras">
        {cifras.map((c) => {
          const contenido = (
            <>
              <span>{c.etiqueta}</span>
              {c.valor === null ? <b data-sin-dato="">{t("shell.enVivo.sinDato")}</b> : <b>{c.valor}</b>}
              {c.detalle ? <small>{c.detalle}</small> : null}
            </>
          );
          return (
            <li key={c.id}>
              {c.onClick ? (
                <button type="button" className="ds3-envivo-cifra" aria-pressed={c.activa ?? false} onClick={c.onClick} data-testid={`en-vivo-${c.id}`}>
                  {contenido}
                </button>
              ) : (
                <span className="ds3-envivo-cifra" data-testid={`en-vivo-${c.id}`}>
                  {contenido}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {actualizadoHaceS !== null ? (
        <span className="ds3-envivo-hora" aria-live="off">
          {t("shell.enVivo.actualizado", { s: Math.max(0, Math.round(actualizadoHaceS)) })}
        </span>
      ) : null}
    </section>
  );
}
