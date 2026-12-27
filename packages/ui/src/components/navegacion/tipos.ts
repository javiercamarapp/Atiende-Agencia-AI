// Tipos del menú del marco (`VerticalShell`). El menú es un árbol de tareas: grupo › destino › pestañas.
import type { ComponentType } from "react";
import type { CentroNotificacionesProps } from "../CentroNotificaciones";

type IconType = ComponentType<{ className?: string; strokeWidth?: number | string }>;

/** Lo que espera a alguien en un destino. Sin dato no se manda (nunca un cero). */
export interface AvisoMenu {
  readonly n: number;
  /** Alguno ya pasó su tiempo: va en rojo. */
  readonly urgente: boolean;
  /** Lo que oye el lector: «2 pedidos por aceptar». */
  readonly etiqueta: string;
}

export interface SidebarItem {
  to: string;
  label: string;
  icon: IconType;
  /** Activo solo con coincidencia exacta de la ruta (un item raiz como "Resumen" no debe quedar activo en todas las paginas hijas). */
  end?: boolean;
  /** Pantallas hermanas de esta tarea: el menu enlaza a la primera y las demas son pestañas bajo el titulo. */
  pestanas?: readonly PestanaNav[];
  aviso?: AvisoMenu | null;
}

/** Una pestaña de navegacion (enlace a una pantalla hermana). */
export interface PestanaNav {
  readonly to: string;
  readonly label: string;
  /** Conteo real de pendientes; omitir si no hay dato. */
  readonly count?: number;
}

export interface SidebarSection {
  title: string;
  /**
   * Seccion raiz: se pinta SIN titulo y a todo el ancho (como "Resumen" en
   * Likida), nunca es una categoria del acordeon.
   */
  siempreAbierto?: boolean;
  items: SidebarItem[];
}

/**
 * Pildora compacta del pie ("Costos de IA ->", "Ver los otros paneles").
 * Cada una necesita un destino REAL: `to` (ruta del SPA), `href` (enlace
 * externo) u `onClick` (p. ej. abrir un dialogo). Sin ninguno de los tres no
 * se pinta (no hay controles maqueta).
 */
export interface SidebarPiePildora {
  label: string;
  to?: string;
  href?: string;
  onClick?: () => void;
  /** Con icono se pinta a la izquierda (sin flecha); sin icono el texto lleva la flecha "->". */
  icon?: IconType;
  /** Punto de aviso (p. ej. notificaciones sin leer) junto al icono. */
  indicador?: boolean;
  /**
   * Conteo real de pendientes (p. ej. notificaciones sin leer). En se pinta como contador numerico al final de la fila en vez
   * del punto; sin la bandera se conserva el punto de `indicador`. Nunca inventar un numero: omitir si no hay dato.
   */
  contador?: number;
  /** Solo con `onClick` que alterna un panel: relacion accesible con ese panel y su estado (`aria-pressed`, no `aria-expanded`: los grupos del acordeon usan ese). */
  ariaControls?: string;
  ariaPressed?: boolean;
}

export interface SidebarUser {
  email: string;
  /** Rol tal cual lo da la sesion; se usa si no hay `rolEtiqueta`. */
  rol?: string;
  /** Nombre completo; si falta se muestra el correo. */
  nombre?: string;
  /** Rol legible para mostrar (se pinta en mayusculas). */
  rolEtiqueta?: string;
}

/** Destino del dock móvil. */
export interface BottomNavItem {
  to: string;
  label: string;
  icon: IconType;
  /** Activo solo con coincidencia exacta de ruta. */
  end?: boolean;
  aviso?: AvisoMenu | null;
}

export interface CampanaMovilProps {
  /** Pagina de notificaciones de la consola. */
  readonly to: string;
  /** Conteo real de sin leer; omitir si no hay dato. */
  readonly contador?: number;
  readonly hayNoLeidas?: boolean;
  /** Con él, desde 861 px la campana abre el panel con las recientes; en el teléfono sigue llevando a la página. */
  readonly centro?: Omit<CentroNotificacionesProps, "href" | "hayNoLeidas" | "className" | "disparador">;
}
