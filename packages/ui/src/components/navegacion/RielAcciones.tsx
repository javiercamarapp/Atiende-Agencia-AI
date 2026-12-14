// Riel marino de acciones rapidas (rediseño estilo Skipper, 14-dic-2026; spec sistema-visual.md §c.3).
//
// Fijo a la izquierda en escritorio (>= 768 px y alto >= 480): Buscar (Ctrl K), Pregúntale y las acciones rapidas del rol, cada una con
// su nombre flotante (texto real del enlace, no tooltip). Al pie, el medidor de carga de cocina SOLO si llega un dato real: sin dato no
// se pinta nada (nunca un 0 inventado). En movil no existe: ahi sirven la barra inferior y «Más».
import * as React from "react";
import { NavLink, useLocation } from "react-router-dom";
import { MessageCircle, Search } from "lucide-react";
import type { ComponentType } from "react";
import { useT } from "../../i18n/proveedor";
import { shell } from "../../i18n/mensajes/shell.ts";

type IconType = ComponentType<{ className?: string; strokeWidth?: number | string }>;

export interface AccionRiel {
  readonly id: string;
  readonly titulo: string;
  readonly icono: IconType;
  readonly to: string;
}

export interface MedidorRiel {
  /** Fraccion 0..1 (se recorta); el texto lo da quien llama ya formateado. */
  readonly valor: number;
  /** Nombre accesible completo, p. ej. «Carga de cocina: 6 de 9 pedidos abiertos». */
  readonly etiqueta: string;
  /** Cifra corta dentro del anillo, p. ej. «67 %». */
  readonly texto: string;
  /** Pantalla que explica el dato (p. ej. la cola de cocina). */
  readonly to?: string;
}

export interface RielAccionesProps {
  readonly onBuscar?: () => void;
  readonly preguntarHref?: string;
  readonly acciones: readonly AccionRiel[];
  readonly medidor?: MedidorRiel | null;
}

function Anillo({ valor, texto }: { valor: number; texto: string }) {
  const pct = Math.round(Math.min(1, Math.max(0, valor)) * 100);
  return (
    <svg className="ds3-anillo" viewBox="0 0 40 40" aria-hidden="true">
      <circle className="ds3-anillo-fondo" cx="20" cy="20" r="16" />
      <circle
        className="ds3-anillo-avance"
        data-nivel={pct >= 85 ? "alto" : undefined}
        cx="20"
        cy="20"
        r="16"
        pathLength={100}
        strokeDasharray={`${pct} 100`}
        transform="rotate(-90 20 20)"
      />
      <text x="20" y="23.5" textAnchor="middle">
        {texto}
      </text>
    </svg>
  );
}

export function RielAcciones({ onBuscar, preguntarHref, acciones, medidor }: RielAccionesProps) {
  const t = useT(shell);
  const { pathname } = useLocation();
  const enlace = (to: string, titulo: string, Icono: IconType, id: string) => (
    <li key={id}>
      <NavLink to={to} end data-particulas="" className="ds3-riel-btn" aria-current={pathname === to ? "page" : undefined}>
        <Icono aria-hidden="true" strokeWidth={1.9} />
        <span className="ds3-riel-etq">{titulo}</span>
      </NavLink>
    </li>
  );
  return (
    <nav aria-label={t("shell.riel")} data-testid="riel-acciones" className="ds3-riel">
      <ul className="ds3-riel-lista">
        {onBuscar ? (
          <li>
            <button type="button" data-particulas="" className="ds3-riel-btn" onClick={onBuscar} aria-keyshortcuts="Control+K Meta+K">
              <Search aria-hidden="true" strokeWidth={1.9} />
              <span className="ds3-riel-etq">
                {t("shell.buscar")} · {t("shell.buscar.atajo")}
              </span>
            </button>
          </li>
        ) : null}
        {preguntarHref ? enlace(preguntarHref, t("shell.preguntale"), MessageCircle, "preguntale") : null}
      </ul>
      {acciones.length > 0 ? <hr className="ds3-riel-sep" /> : null}
      {acciones.length > 0 ? <ul className="ds3-riel-lista">{acciones.map((a) => enlace(a.to, a.titulo, a.icono, a.id))}</ul> : null}
      {medidor ? (
        <>
          <hr className="ds3-riel-sep" />
          {medidor.to ? (
            <NavLink to={medidor.to} className="ds3-riel-btn" data-testid="riel-medidor">
              <Anillo valor={medidor.valor} texto={medidor.texto} />
              <span className="ds3-riel-etq">{medidor.etiqueta}</span>
            </NavLink>
          ) : (
            <div className="ds3-riel-btn" data-testid="riel-medidor" role="img" aria-label={medidor.etiqueta}>
              <Anillo valor={medidor.valor} texto={medidor.texto} />
            </div>
          )}
        </>
      ) : null}
    </nav>
  );
}

/** Ctrl K / Cmd K abre el buscador (escucha en window; ignora la repeticion de tecla). */
export function useAtajoBuscar(abrir: () => void, activo = true): void {
  React.useEffect(() => {
    if (!activo) return undefined;
    const alTeclear = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!e.repeat) abrir();
      }
    };
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, [abrir, activo]);
}
