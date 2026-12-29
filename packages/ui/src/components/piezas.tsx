// Piezas de página del diseño: tarjeta con título, fila de cifras, lista, avisos y rejillas. Mismas clases que el panel de Likida
// (estilo/piezas.css). Sin datos propios: la página los trae de su endpoint.
import * as React from "react";
import { ChevronRight } from "../iconos.ts";
import { Link } from "react-router-dom";
import { cn } from "../lib/utils";
import { CifraTexto } from "./Cifra";
import { useT } from "../i18n/proveedor";
import { datos } from "../i18n/mensajes/datos.ts";
import { conPct } from "../lib/formato-preset";

type IconType = React.ComponentType<{ className?: string; strokeWidth?: number | string }>;

const VARIANTE = { normal: "", dark: "dark", soft: "soft", flush: "flush" } as const;

/** Tarjeta: título, acción a la derecha y cuerpo. `dark` = la tarjeta azul protagonista (una por pantalla); `flush` = lista o tabla a sangre. */
export function Tarjeta({ titulo, accion, variante = "normal", className, children, id, etiqueta }: {
  readonly titulo?: React.ReactNode;
  readonly accion?: React.ReactNode;
  readonly variante?: keyof typeof VARIANTE;
  readonly className?: string;
  readonly children?: React.ReactNode;
  readonly id?: string;
  /** Nombre accesible cuando no hay título visible. */
  readonly etiqueta?: string;
}) {
  const auto = React.useId();
  return (
    <section id={id} className={cn("card", VARIANTE[variante], className)} aria-label={etiqueta} aria-labelledby={!etiqueta && titulo ? auto : undefined}>
      {titulo || accion ? (
        <div className={cn("card-h", variante === "flush" && "pb-2.5")}>
          {titulo ? <h3 id={auto}>{titulo}</h3> : <span className="sp" />}
          {accion}
        </div>
      ) : null}
      <div className="card-b">{children}</div>
    </section>
  );
}

const COLUMNAS = { 3: "k3", 4: "", 5: "k5" } as const;

/** Fila de cifras: 4 columnas (2 bajo 1100 px). */
export function FilaKpi({ children, columnas = 4, className }: { readonly children: React.ReactNode; readonly columnas?: 3 | 4 | 5; readonly className?: string }) {
  return <div className={cn("kpis", COLUMNAS[columnas], className)}>{children}</div>;
}

/** Una cifra con su etiqueta y una línea de apoyo. `valor` nulo = «sin dato», nunca un 0. */
export function CifraKpi({ etiqueta, valor, sub, tono, to, delta, icono: Icono }: {
  /** Placa de 28 arriba a la derecha. En una fila la llevan todas las cifras o ninguna. */
  readonly icono?: IconType;
  readonly etiqueta: React.ReactNode;
  /** Texto ya formateado; `null` = sin dato. */
  readonly valor: string | null;
  readonly sub?: React.ReactNode;
  readonly tono?: "acc" | "dark";
  readonly to?: string;
  readonly delta?: { readonly pct: number; readonly bueno: boolean } | null;
}) {
  const t = useT(datos);
  const cifra = valor === null ? <span className="sd">{t("datos.sinDatoCorto")}</span> : <CifraTexto texto={valor} />;
  return (
    <div className={cn("kpi", tono === "acc" && "acc", tono === "dark" && "dark")}>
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
      <b className="kpi-v">{to ? <Link to={to}>{cifra}</Link> : cifra}</b>
      {sub || delta ? (
        <span className="kpi-s">
          {delta ? (
            <>
              <span className={cn("delta", delta.pct !== 0 && (delta.bueno ? "up" : "down"))}>
                {delta.pct > 0 ? "↑ " : delta.pct < 0 ? "↓ " : ""}
                {conPct(Math.abs(delta.pct))}
              </span>
              {sub ? " · " : ""}
            </>
          ) : null}
          {sub}
        </span>
      ) : null}
    </div>
  );
}

const REJILLA = { g2: "g2", g3: "g3", g4: "g4", g5: "g5", g21: "g21", g12: "g12", g32: "g32" } as const;

/** Rejilla: `g21` = 2/3 + 1/3. Colapsa a una columna bajo 1180 px. */
export function Rejilla({ cols, children, className }: { readonly cols: keyof typeof REJILLA; readonly children: React.ReactNode; readonly className?: string }) {
  return <div className={cn("grid items-start", REJILLA[cols], className)}>{children}</div>;
}

/** Columna con 16 px entre bloques. */
export function Pila({ children, className }: { readonly children: React.ReactNode; readonly className?: string }) {
  return <div className={cn("stack min-w-0", className)}>{children}</div>;
}

export function Lista({ children, etiqueta }: { readonly children: React.ReactNode; readonly etiqueta?: string }) {
  return (
    <ul className="lista" aria-label={etiqueta}>
      {children}
    </ul>
  );
}

/** Renglón de lista: ícono en cuadro, título, línea secundaria y lo que va al final. Con `to` es enlace. */
export function FilaLista({ to, icono: Icono, logo, titulo, sub, fin, onClick }: {
  /** Logo oficial del servicio en su placa; ocupa el lugar del ícono. */
  readonly logo?: React.ReactNode;
  readonly to?: string;
  readonly icono?: IconType;
  readonly titulo: React.ReactNode;
  readonly sub?: React.ReactNode;
  readonly fin?: React.ReactNode;
  readonly onClick?: () => void;
}) {
  const cuerpo = (
    <>
      {logo ?? null}
      {!logo && Icono ? (
        <span className="ico" aria-hidden="true">
          <Icono />
        </span>
      ) : null}
      <span className="sp">
        <span className="li-t block">{titulo}</span>
        {sub ? <span className="li-s block">{sub}</span> : null}
      </span>
      {fin}
      {to || onClick ? <ChevronRight aria-hidden="true" /> : null}
    </>
  );
  return (
    <li className="border-b border-border last:border-0">
      {to ? (
        <Link to={to} className="li border-0">
          {cuerpo}
        </Link>
      ) : onClick ? (
        <button type="button" onClick={onClick} className="li w-full border-0 text-left">
          {cuerpo}
        </button>
      ) : (
        <div className="li border-0">{cuerpo}</div>
      )}
    </li>
  );
}

/** Aviso de una línea bajo el encabezado, con su acción a la derecha. */
export function AvisoFila({ icono: Icono, children, accion, ...resto }: { readonly icono?: IconType; readonly children: React.ReactNode; readonly accion?: React.ReactNode } & Omit<React.HTMLAttributes<HTMLDivElement>, "children">) {
  return (
    <div role="status" className="aviso" {...resto}>
      {Icono ? <Icono aria-hidden="true" /> : null}
      <span className="sp">{children}</span>
      {accion}
    </div>
  );
}

export interface ChipFiltroItem<T extends string> {
  readonly id: T;
  readonly texto: React.ReactNode;
  readonly n?: number | null;
}

/** Chips de filtro: uno activo a la vez. */
export function Chips<T extends string>({ items, valor, onCambia, etiqueta }: { readonly items: readonly ChipFiltroItem<T>[]; readonly valor: T; readonly onCambia: (id: T) => void; readonly etiqueta: string }) {
  return (
    <div className="row chips" role="group" aria-label={etiqueta}>
      {items.map((c) => (
        <button key={c.id} type="button" className={cn("chip", c.id === valor && "on")} aria-pressed={c.id === valor} onClick={() => onCambia(c.id)}>
          {c.texto}
          {typeof c.n === "number" ? <b>{c.n}</b> : null}
        </button>
      ))}
    </div>
  );
}
