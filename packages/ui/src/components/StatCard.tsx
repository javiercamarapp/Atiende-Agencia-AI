import { cn } from "../lib/utils";
import { CargandoLogo } from "./CargandoLogo";
import { CifraTexto } from "./Cifra";
import { useT } from "../i18n/proveedor";
import type { Traductor } from "../i18n/traducir.ts";
import { datos } from "../i18n/mensajes/datos.ts";
import { conPct } from "../lib/formato-preset";

type IconType = React.ComponentType<{ className?: string; strokeWidth?: number | string }>;

/** Variacion contra el periodo anterior. `bueno` decide el color (subir un costo no es una buena noticia). */
export interface StatCardDelta {
  readonly pct: number;
  readonly bueno: boolean;
}

export interface StatCardProps {
  /** Placa de 28 arriba a la derecha: en una fila la llevan todas las cifras o ninguna. */
  icon?: IconType;
  label: string;
  value: string;
  /** Linea de pie libre. Si empieza con "+" se pinta en verde y con "-" en rojo (compatibilidad); en cualquier otro caso, en gris tenue. */
  nota?: string;
  /**
   * Variacion contra el periodo anterior (pie con `↑`/`↓`). `null` = se intento comparar y no hay base:
   * el pie dice "sin periodo comparable" en vez de inventar un "0 %". Omitido = sin concepto de comparativo.
   */
  delta?: StatCardDelta | null;
  /** Texto del periodo de la variacion (ej. "vs mes anterior"). */
  deltaNota?: string;
  /** Razón por la que no hay cifra real todavía (ej. "Pendiente de credenciales del PMS"). Si se pasa, la tarjeta ignora `value`/`nota`/`delta` y muestra "—" con esta explicación. */
  sinDato?: string;
  /** Carga en curso: la cifra se sustituye por el logo que respira (CargandoLogo linea) SIN cambiar el alto de la tarjeta. */
  cargando?: boolean;
  /**
   * `neutra` = la tarjeta de la consola de Likida tal cual (`admin/ui/kit.tsx` StatCard): chip de icono de 28 px con
   * esquina `rounded-lg`, en el acento de Atiende (`bg-primary`) donde Likida usa tinta negra. Sin ella (`marca`) el chip es
   * circular, como en los Resumenes de las verticales. El resto (cifra, pie punteado, delta en texto) es identico.
   */
  variante?: StatCardVariante;
  /** `dark` = la cifra protagonista en azul (una por fila); `acc` = filete azul. */
  tono?: "dark" | "acc";
  /**
   * Sello: sello «● Observado · fuente · cuando». Solo se pinta si la pagina sabe de verdad de donde sale la cifra
   * (nunca se infiere aqui). Sin la bandera queda oculto.
   */
  sello?: StatCardSello;
  className?: string;
}

export interface StatCardSello {
  readonly clase: "observado" | "estimado" | "inferido";
  /** De donde sale la cifra (p. ej. "pedidos de Atiende"). */
  readonly fuente: string;
  /** Frescura ya resuelta por la pagina (p. ej. "hace 5 min"). */
  readonly cuando?: string;
}

const CLASE_SELLO: Record<StatCardSello["clase"], string> = { observado: "Observado", estimado: "Estimado", inferido: "Inferido" };

export type StatCardVariante = "marca" | "neutra";

/** Cifra con su etiqueta y una linea de apoyo. Sin dato real muestra «—» y dice por que; nunca inventa un 0. */
export function StatCard({ icon: Icon, label, value, nota, delta, deltaNota: deltaNotaProp, sinDato, cargando = false, tono, sello, className }: StatCardProps) {
  const mostrarSinDato = Boolean(sinDato);
  const Valor = cargando ? "div" : "p";
  const t = useT(datos);
  const deltaNota = deltaNotaProp ?? t("datos.kpi.vsPeriodoAnterior");
  const pie = pieDe({ t, mostrarSinDato, sinDato, delta, deltaNota, nota });
  return (
    <div data-testid="stat-card" className={cn("kpi h-full", tono === "dark" && "dark", tono === "acc" && "acc", className)} aria-busy={cargando || undefined}>
      <span className={Icon ? "kpi-c" : undefined}>
        <span className="kpi-l">
          <span className="line-clamp-2 min-w-0">{label}</span>
        </span>
        {Icon ? (
          <span className="placa placa-s" aria-hidden="true">
            <Icon />
          </span>
        ) : null}
      </span>
      <Valor
        className="kpi-v"
        title={mostrarSinDato || cargando ? undefined : value}
        aria-label={mostrarSinDato ? t("datos.sinDato", { etiqueta: label }) : undefined}
      >
        {cargando ? <CargandoLogo tamano="linea" etiqueta={t("datos.cargandoEtiqueta", { etiqueta: label })} /> : mostrarSinDato ? <span className="sd">—</span> : <CifraTexto texto={value} />}
      </Valor>
      {pie && <div aria-hidden={cargando || undefined} className={cn("kpi-s", cargando && "invisible")}>{pie}</div>}
      {sello && !cargando && !mostrarSinDato && (
        <p data-testid="stat-card-sello" data-clase={sello.clase} className="kpi-s">
          {[CLASE_SELLO[sello.clase], sello.fuente, sello.cuando].filter(Boolean).join(" · ")}
        </p>
      )}
    </div>
  );
}

function pieDe({
  t,
  mostrarSinDato,
  sinDato,
  delta,
  deltaNota,
  nota,
}: {
  t: Traductor;
  mostrarSinDato: boolean;
  sinDato?: string;
  delta?: StatCardDelta | null;
  deltaNota: string;
  nota?: string;
}): React.ReactNode {
  if (mostrarSinDato) return <p>{sinDato}</p>;
  if (delta) {
    const cero = delta.pct === 0;
    return (
      <p className="flex min-w-0 items-baseline gap-1.5">
        <span data-tono={cero ? "neutro" : delta.bueno ? "bueno" : "malo"} className={cn("delta shrink-0", !cero && (delta.bueno ? "up" : "down"))}>
          {cero ? "" : delta.pct > 0 ? "↑ " : "↓ "}
          {conPct(Math.abs(delta.pct))}
        </span>
        <span className="truncate">{cero ? t("datos.kpi.sinCambio") : deltaNota}</span>
      </p>
    );
  }
  if (nota) {
    const t = nota.trim();
    return <p className={t.startsWith("+") ? "delta up" : t.startsWith("-") ? "delta down" : undefined}>{nota}</p>;
  }
  if (delta === null) return <p>{t("datos.kpi.sinComparable")}</p>;
  return null;
}

export interface TrendStatCardProps {
  /** Opcional: la regla de la casa es sin ícono junto a la etiqueta de una cifra. */
  icon?: IconType;
  label: string;
  value: string;
  /** Variacion porcentual contra el periodo anterior; subir se pinta como bueno. Omitido = sin pie de tendencia. */
  deltaPct?: number;
  deltaLabel?: string;
  sinDato?: string;
  variante?: StatCardVariante;
  className?: string;
}

/** KPI con tendencia: la misma tarjeta de dos capas con el pie `↑ 12 % vs periodo anterior`. */
export function TrendStatCard({ icon, label, value, deltaPct, deltaLabel, sinDato, variante, className }: TrendStatCardProps) {
  return (
    <StatCard
      icon={icon}
      label={label}
      value={value}
      sinDato={sinDato}
      variante={variante}
      className={className}
      delta={deltaPct === undefined ? undefined : { pct: Math.round(deltaPct * 10) / 10, bueno: deltaPct >= 0 }}
      deltaNota={deltaLabel}
    />
  );
}
