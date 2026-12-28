// Una cifra de la consola: etiqueta, cifra y una línea de apoyo. Sin dato: lo dice y por qué; nunca un 0 inventado.
import type { ComponentType, ReactNode } from "react";
import { CifraTexto, Progreso, cn, useT, conPct } from "@atiende/ui";
import { superadminComun } from "@atiende/ui/i18n/superadmin/comun";

export interface CifraConsolaProps {
  readonly etiqueta: string;
  /** Placa de 28 a la derecha del rótulo: en una fila la llevan todas las cifras. */
  readonly icono?: ComponentType<{ readonly className?: string }>;
  /** Texto ya formateado; `null` = sin dato. */
  readonly valor: string | null;
  readonly nota?: ReactNode;
  /** Por qué no hay cifra: ocupa el lugar de `nota`. */
  readonly sinDato?: string;
  /** `null` = se quiso comparar y no hay base: se dice, no se escribe 0 %. */
  readonly delta?: { readonly pct: number; readonly bueno: boolean } | null;
  /** Avance de 0 a 100, solo si hay una meta o un tope real. */
  readonly avance?: number | null;
  /** Qué hay al final de la barra: una raya fina marca la meta y esto la nombra. */
  readonly meta?: string;
  /** La cifra principal, con el filo de 3 px: una por pantalla. */
  readonly oscura?: boolean;
  readonly testid?: string;
}

export function CifraConsola({ etiqueta, icono: Icono, valor, nota, sinDato, delta, avance, meta, oscura = false, testid = "stat-card" }: CifraConsolaProps) {
  const t = useT(superadminComun);
  return (
    <div data-testid={testid} className={cn("kpi h-full", oscura && "acc")}>
      {Icono ? (
        <span className="kpi-c">
          <span className="kpi-l">{etiqueta}</span>
          <span className="placa placa-s" aria-hidden="true">
            <Icono />
          </span>
        </span>
      ) : (
        <span className="kpi-l">{etiqueta}</span>
      )}
      <b className="kpi-v" aria-label={valor === null ? `${etiqueta}: ${t("superadmin.comun.sinDato")}` : undefined}>{valor === null ? <span className="sd">{t("superadmin.comun.sinDato")}</span> : <CifraTexto texto={valor} />}</b>
      {valor !== null && typeof avance === "number" ? (
        <span className="block w-full">
          <span className="relative block">
            <Progreso valor={avance} etiqueta={etiqueta} />
            {meta ? <i aria-hidden="true" className={"absolute -inset-y-1 right-0 w-0.5 bg-foreground"} /> : null}
          </span>
          {meta ? <span className="kpi-s mt-1 block text-right">{meta}</span> : null}
        </span>
      ) : null}
      <span className="kpi-s">
        {valor === null ? (
          (sinDato ?? t("superadmin.comun.sinDatoPunto"))
        ) : (
          <>
            {delta ? (
              <span className={cn("delta", delta.pct !== 0 && (delta.bueno ? "up" : "down"))}>
                {delta.pct > 0 ? "↑ " : delta.pct < 0 ? "↓ " : ""}
                {conPct(Math.abs(delta.pct))}{" "}
              </span>
            ) : delta === null ? (
              `${t("superadmin.comun.sinComparable")}${nota ? " · " : ""}`
            ) : null}
            {nota}
          </>
        )}
      </span>
    </div>
  );
}

export interface DatoLinea {
  readonly id: string;
  readonly etiqueta: string;
  readonly valor: string | null;
  readonly nota?: string;
  readonly razon?: string;
}

/** Las cifras que acompañan, en una línea bajo las principales. Un dato nulo dice «sin dato» y su motivo. */
export function LineaDatos({ datos, aria }: { readonly datos: readonly DatoLinea[]; readonly aria: string }) {
  const t = useT(superadminComun);
  return (
    <dl aria-label={aria} data-testid="linea-datos" className="grid grid-cols-2 gap-x-6 gap-y-2 text-ui sm:flex sm:flex-wrap">
      {datos.map((d) => (
        <div key={d.id} data-dato={d.id} className="min-w-0 sm:flex sm:items-baseline sm:gap-1.5">
          <dt className="text-xs text-muted-foreground sm:text-ui">{d.etiqueta}</dt>
          <dd className="font-semibold tabular-nums text-foreground">
            {d.valor === null ? (
              <span className="font-normal text-muted-foreground">
                {t("superadmin.comun.sinDato")}
                {d.razon ? <span className="block text-xs">{d.razon}</span> : null}
              </span>
            ) : (
              d.valor
            )}
            {d.valor !== null && d.nota ? <span className="font-normal text-muted-foreground"> · {d.nota}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}
