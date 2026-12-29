// CFO-08 · piezas compartidas de las pestañas Clientes, Platillos, Patrones, Operación y SoftRestaurant.
import type { ReactNode } from "react";
import { ChevronRight, ClipboardList, TriangleAlert } from "@atiende/ui/iconos";
import { Barras, Button, CeldaConBarra, cn, idiomaActivo, traductorActivo } from "@atiende/ui";
import type { Clave } from "@atiende/ui";
import { restaurantesCfo } from "@atiende/ui/i18n/restaurantes/cfo";
import type { FiltrosCfo } from "./filtros-url.ts";

/** Llave que vuelve a cargar una pestaña cuando cambia el rango, las sucursales o la comparación. */
export const claveCarga = (f: FiltrosCfo): string => `${f.desde}|${f.hasta}|${f.sucursales?.join(",") ?? ""}|${f.comparar}`;

const tr = traductorActivo(restaurantesCfo);
const CLAVES_DIA_CORTO: readonly Clave[] = ["restaurantes.cfo.diaCorto.1", "restaurantes.cfo.diaCorto.2", "restaurantes.cfo.diaCorto.3", "restaurantes.cfo.diaCorto.4", "restaurantes.cfo.diaCorto.5", "restaurantes.cfo.diaCorto.6", "restaurantes.cfo.diaCorto.7"];
/** «Lun»…«Dom» (lunes primero), en el idioma activo: cada lectura traduce. */
export const DIAS_CORTOS: readonly string[] = Object.freeze(
  CLAVES_DIA_CORTO.reduce<string[]>((dias, clave, i) => Object.defineProperty(dias, i, { enumerable: true, get: () => tr(clave) }), new Array<string>(CLAVES_DIA_CORTO.length)),
);
const MESES_CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"] as const;
const MESES_CORTOS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** `2026-09-21` -> «21 sep» («Sep 21» en ingles; sin `toLocale*`: guard de formato único). */
export function diaCorto(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (m && idiomaActivo() === "en") return `${MESES_CORTOS_EN[Number(m[2]) - 1] ?? m[2]} ${Number(m[3])}`;
  return m ? `${Number(m[3])} ${MESES_CORTOS[Number(m[2]) - 1] ?? m[2]}` : iso;
}

/** `2026-09` o `2026-09-01` -> «sep 2026»: rótulo de un mes en una gráfica o tabla. */
export function mesCorto(iso: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(iso);
  return m ? `${(idiomaActivo() === "en" ? MESES_CORTOS_EN : MESES_CORTOS)[Number(m[2]) - 1] ?? m[2]} ${m[1]}` : iso;
}

export interface PuntoBarra {
  readonly etiqueta: string;
  /** null = sin dato: la barra no se dibuja y el globo lo dice. */
  readonly valor: number | null;
}

/** Barras verticales con su rótulo abajo. Con un solo punto no hay nada que comparar: se escribe la cifra. */
export function BarrasCfo({ datos, formato, sinDatos, hi, alto = 150 }: { readonly datos: readonly PuntoBarra[]; readonly formato: (v: number) => string; readonly sinDatos: string; /** Barra con el acento. */ readonly hi?: number; readonly alto?: number }) {
  const conDato = datos.filter((d) => d.valor !== null);
  if (conDato.length === 0 || conDato.every((d) => d.valor === 0)) {
    return (
      <p role="status" data-testid="grafica-sin-datos" className="py-6 text-center text-xs text-faint">
        {sinDatos}
      </p>
    );
  }
  const texto = (d: PuntoBarra): string => `${d.etiqueta}: ${d.valor === null ? tr("restaurantes.cfo.graficaSinDatos") : formato(d.valor)}`;
  if (datos.length === 1) {
    return (
      <div data-testid="bar-chart">
        <p className="kpi-v">{formato(conDato[0]!.valor!)}</p>
        <p className="kpi-s">{datos[0]!.etiqueta}</p>
      </div>
    );
  }
  return (
    <div data-testid="bar-chart">
      <Barras valores={datos.map((d) => d.valor ?? 0)} etiquetas={datos.map((d) => d.etiqueta)} textos={datos.map(texto)} hi={hi} alto={alto} aria={tr("restaurantes.cfo.graficaAria", { resumen: datos.map(texto).join("; ") })} />
    </div>
  );
}

export interface RenglonCfo {
  readonly id: string;
  readonly etiqueta: string;
  /** Antes del nombre: la foto del platillo o el logo de la sucursal. */
  readonly icono?: ReactNode;
  readonly sub?: string;
  /** Tercera línea, solo si algo se sale de lo normal: en ámbar y con ícono. */
  readonly aviso?: string;
  readonly valor: number | null;
  readonly texto: string;
  /** Abre los pedidos que respaldan la cifra. */
  readonly onClick?: () => void;
  readonly ariaLabel?: string;
  /** Se elige en vez de abrir algo: sin flecha. */
  readonly sinFlecha?: boolean;
  readonly titulo?: string;
  /** Sus pedidos están abiertos al lado: queda en acento y los demás bajan. */
  readonly abierto?: boolean;
}

/** Renglones con su cifra y, con `barra`, su tamaño frente al mayor (el mayor lleva el acento). El renglón abre sus pedidos. */
export function RenglonesCfo({ filas, aria, sinDatos, barra = false, max: tope }: { readonly filas: readonly RenglonCfo[]; readonly aria: string; readonly sinDatos?: string; readonly barra?: boolean; /** Escala fija de la barra (100 en porcentajes); sin ella, el mayor. */ readonly max?: number }) {
  if (filas.length === 0) {
    return (
      <p role="status" data-testid="grafica-sin-datos" className="py-6 text-center text-xs text-faint">
        {sinDatos}
      </p>
    );
  }
  const mayor = Math.max(...filas.map((f) => f.valor ?? 0), 0);
  const primera = filas.findIndex((f) => f.valor === mayor && mayor > 0);
  const hayAbierto = filas.some((f) => f.abierto);
  const conEnlace = filas.some((f) => f.onClick);
  return (
    <ul className="lista" aria-label={aria} data-testid="renglones-cfo">
      {filas.map((f, i) => {
        const cuerpo = (
          <>
            {f.icono}
            <span className="sp">
              <span className="li-t block text-ui">{f.etiqueta}</span>
              {f.sub ? <span className="li-s block">{f.sub}</span> : null}
              {f.aviso ? <span className="mt-0.5 flex items-start gap-1 text-xs font-medium text-warning" data-testid="renglon-aviso"><TriangleAlert aria-hidden="true" className="mt-0.5 !size-3.5 shrink-0" />{f.aviso}</span> : null}
            </span>
            <span className="shrink-0 text-right text-ui font-semibold tabular-nums text-foreground [&_.celda-barra]:min-w-20 sm:[&_.celda-barra]:min-w-24">
              {barra ? <CeldaConBarra valor={f.valor} max={tope ?? mayor} texto={f.texto} resaltada={hayAbierto ? f.abierto === true : i === primera} /> : f.texto}
            </span>
          </>
        );
        return (
          <li key={f.id} data-testid="renglon-cfo" className={cn("border-b border-border last:border-0 motion-safe:transition-opacity motion-safe:duration-[160ms]", hayAbierto && !f.abierto && "opacity-45")}>
            {f.onClick ? (
              <button type="button" onClick={f.onClick} aria-label={f.ariaLabel ? `${f.ariaLabel}: ${f.texto}` : undefined} aria-pressed={f.abierto || undefined} title={f.titulo} className={cn("li min-h-11 w-full border-0 text-left hover:[&_.li-t]:underline", f.abierto && "[&_.li-t]:text-primary")}>
                {cuerpo}
                {f.sinFlecha ? null : <ChevronRight aria-hidden="true" />}
              </button>
            ) : (
              <div className={cn("li min-h-11 border-0", conEnlace && "pr-[30px]")}>{cuerpo}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Tabla en escritorio; en el teléfono, dos líneas por renglón en vez de una etiqueta por dato. */
export function TablaODosLineas({ tabla, filas, aria, barra, pie }: { readonly tabla: ReactNode; readonly filas: readonly RenglonCfo[]; readonly aria: string; readonly barra?: boolean; /** Bajo la lista del teléfono (p. ej. «Ver todas»). */ readonly pie?: ReactNode }) {
  if (filas.length === 0) return <>{tabla}</>;
  return (
    <>
      <div className="hidden lg:block">{tabla}</div>
      <div className="lg:hidden">
        <RenglonesCfo filas={filas} aria={aria} {...(barra ? { barra } : {})} />
        {pie}
      </div>
    </>
  );
}

export function BotonPedidos({ etiqueta, onClick, ariaLabel }: { readonly etiqueta: string; readonly onClick: () => void; readonly ariaLabel?: string }) {
  return (
    <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={onClick} aria-label={ariaLabel ?? etiqueta}>
      <ClipboardList className="size-3.5" aria-hidden="true" />
      {etiqueta}
    </Button>
  );
}
