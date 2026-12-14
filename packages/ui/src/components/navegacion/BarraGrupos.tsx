// Barra superior por grupos (rediseño estilo Skipper, 14-dic-2026; spec atiende-rediseno/sistema-visual.md §c.2).
//
// Se alimenta de las MISMAS `SidebarSection[]` que el Sidebar (mismas rutas y filtros de rol): cada seccion es un boton de grupo en
// una pildora y su menu es un `Popover` de @atiende/ui (nunca role="listbox"/"menu" a mano). El grupo de la pantalla actual va relleno
// y el enlace actual lleva aria-current="page". Teclado: flecha abajo abre, flechas mueven entre enlaces, Esc cierra y devuelve el foco
// (Radix). A la derecha: buscar (Ctrl K), sucursal, campana con contador y menu de cuenta (pie del Sidebar, tema, idioma y salir).
import * as React from "react";
import { NavLink, useLocation } from "react-router-dom";
import { Bell, ChevronDown, LogOut, Search } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { ThemeSelector } from "../ThemeSelector";
import { SelectorIdioma } from "../SelectorIdioma";
import type { SidebarPiePildora, SidebarSection, SidebarUser } from "../Sidebar";
import type { CampanaMovilProps } from "../BottomNav";
import { useT } from "../../i18n/proveedor";
import { shell } from "../../i18n/mensajes/shell.ts";

/** Seccion e item de la ruta actual: el item cuya ruta es el prefijo mas largo del pathname (igual que `itemActivo` del shell). */
export function seccionActiva(sections: readonly SidebarSection[], pathname: string): { seccion: number; to: string } | null {
  let mejor: { seccion: number; to: string } | null = null;
  sections.forEach((s, i) => {
    for (const it of s.items) {
      const coincide = pathname === it.to || pathname.startsWith(`${it.to}/`);
      if (coincide && (!mejor || it.to.length > mejor.to.length)) mejor = { seccion: i, to: it.to };
    }
  });
  return mejor;
}

/** Mueve el foco entre los enlaces de un contenedor con flechas arriba/abajo (Inicio/Fin a los extremos). */
export function moverFocoConFlechas(e: React.KeyboardEvent<HTMLElement>, selector = "a[href]"): void {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  const enlaces = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(selector));
  if (enlaces.length === 0) return;
  e.preventDefault();
  const i = enlaces.indexOf(document.activeElement as HTMLElement);
  const siguiente =
    e.key === "Home" ? 0 : e.key === "End" ? enlaces.length - 1 : e.key === "ArrowDown" ? Math.min(enlaces.length - 1, i + 1) : Math.max(0, i - 1);
  enlaces[siguiente]?.focus();
}

const ABRIR_MS = 80;
const CERRAR_MS = 160;

function GrupoNav({ seccion, activo, rutaActual }: { seccion: SidebarSection; activo: boolean; rutaActual: string | null }) {
  const t = useT(shell);
  const [abierto, setAbierto] = React.useState(false);
  const porHover = React.useRef(false);
  const reloj = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const programar = (abrir: boolean, ms: number) => {
    if (reloj.current) clearTimeout(reloj.current);
    reloj.current = setTimeout(() => {
      porHover.current = abrir;
      setAbierto(abrir);
    }, ms);
  };
  React.useEffect(() => () => {
    if (reloj.current) clearTimeout(reloj.current);
  }, []);
  const conRaton = (e: React.PointerEvent) => e.pointerType === "mouse";

  return (
    <Popover
      open={abierto}
      onOpenChange={(v) => {
        // Un cambio explicito (clic, Escape, clic fuera) anula la apertura/cierre por hover pendiente: si no, el reloj reabre el menu recien cerrado.
        if (reloj.current) clearTimeout(reloj.current);
        porHover.current = false;
        setAbierto(v);
      }}
    >
      <PopoverTrigger
        type="button"
        data-particulas=""
        onClick={(e) => {
          // El hover ya abrio el menu: el clic lo fija abierto en vez de cerrarlo (hover y clic no se pelean).
          if (abierto && porHover.current) {
            e.preventDefault();
            porHover.current = false;
          }
        }}
        data-activo={activo ? "" : undefined}
        className="ds3-grupo-btn"
        onPointerEnter={(e) => conRaton(e) && programar(true, ABRIR_MS)}
        onPointerLeave={(e) => conRaton(e) && programar(false, CERRAR_MS)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            porHover.current = false;
            setAbierto(true);
          }
        }}
      >
        {seccion.title}
        <ChevronDown aria-hidden="true" strokeWidth={2} />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={8}
        className="ds3-grupo-menu"
        onOpenAutoFocus={(e) => {
          if (porHover.current) e.preventDefault();
        }}
        onPointerEnter={(e) => conRaton(e) && programar(true, 0)}
        onPointerLeave={(e) => conRaton(e) && programar(false, CERRAR_MS)}
        onKeyDown={(e) => moverFocoConFlechas(e)}
      >
        <nav aria-label={seccion.title} className="contents">
          {seccion.items.map((it) => {
            const Icono = it.icon;
            const actual = it.to === rutaActual;
            return (
              <NavLink
                key={it.to}
                to={it.to}
                end
                aria-current={actual ? "page" : undefined}
                className="ds3-grupo-enlace"
                onClick={() => setAbierto(false)}
              >
                <Icono aria-hidden="true" strokeWidth={1.75} />
                <span className="min-w-0 truncate">{it.label}</span>
                {actual ? <span className="ds3-grupo-aqui">{t("shell.nav.aqui")}</span> : null}
              </NavLink>
            );
          })}
        </nav>
      </PopoverContent>
    </Popover>
  );
}

export interface CuentaBarra {
  readonly user: SidebarUser | null;
  readonly organizacion?: string;
  /** Filas del pie del Sidebar (seguridad, pregúntale, administracion...): cada una con destino real. */
  readonly pie?: readonly SidebarPiePildora[];
  readonly onLogout: () => void;
  readonly loggingOut?: boolean;
}

function MenuCuenta({ user, organizacion, pie, onLogout, loggingOut = false }: CuentaBarra) {
  const t = useT(shell);
  const [abierto, setAbierto] = React.useState(false);
  const nombre = user?.nombre?.trim() || user?.email || t("shell.sinSesion");
  const inicial = nombre.trim().charAt(0).toUpperCase() || "?";
  const rol = user?.rolEtiqueta ?? user?.rol;
  return (
    <Popover open={abierto} onOpenChange={setAbierto}>
      <PopoverTrigger type="button" aria-label={t("shell.nav.cuenta")} className="ds3-circulo ds3-circulo-avatar">
        <span aria-hidden="true">{inicial}</span>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="ds3-cuenta-menu" onKeyDown={(e) => moverFocoConFlechas(e, "a[href], button:not([disabled])")}>
        <div className="ds3-cuenta-nombre">
          <b className="truncate">{nombre}</b>
          <small>{[rol, organizacion].filter(Boolean).join(" · ")}</small>
        </div>
        {(pie ?? []).map((p) => {
          const Icono = p.icon;
          const contenido = (
            <>
              {Icono ? <Icono aria-hidden="true" strokeWidth={1.75} /> : null}
              <span className="min-w-0 truncate">{p.label}</span>
            </>
          );
          if (p.to) {
            return (
              <NavLink key={p.label} to={p.to} className="ds3-grupo-enlace" onClick={() => setAbierto(false)}>
                {contenido}
              </NavLink>
            );
          }
          if (p.href) {
            return (
              <a key={p.label} href={p.href} className="ds3-grupo-enlace">
                {contenido}
              </a>
            );
          }
          if (p.onClick) {
            const alPulsar = p.onClick;
            return (
              <button
                key={p.label}
                type="button"
                className="ds3-grupo-enlace w-full text-left"
                onClick={() => {
                  setAbierto(false);
                  alPulsar();
                }}
              >
                {contenido}
              </button>
            );
          }
          return null;
        })}
        <div className="ds3-cuenta-ajustes">
          <ThemeSelector tamano="compacto" />
          <SelectorIdioma />
        </div>
        <button type="button" className="ds3-grupo-enlace w-full text-left" onClick={onLogout} disabled={loggingOut}>
          <LogOut aria-hidden="true" strokeWidth={1.75} />
          <span>{loggingOut ? t("shell.saliendo") : t("shell.cerrarSesion")}</span>
        </button>
      </PopoverContent>
    </Popover>
  );
}

export interface BarraGruposProps {
  readonly sections: SidebarSection[];
  /** Logo y nombre del negocio (izquierda). */
  readonly marca: React.ReactNode;
  /** Selector de sucursal (derecha). */
  readonly sucursal?: React.ReactNode;
  readonly notificaciones?: CampanaMovilProps;
  /** Abre el buscador Ctrl K; sin el, no se pinta el boton. */
  readonly onBuscar?: () => void;
  readonly cuenta: CuentaBarra;
}

export function BarraGrupos({ sections, marca, sucursal, notificaciones, onBuscar, cuenta }: BarraGruposProps) {
  const t = useT(shell);
  const { pathname } = useLocation();
  const activa = seccionActiva(sections, pathname);
  const sinLeer = typeof notificaciones?.contador === "number" && notificaciones.contador > 0 ? notificaciones.contador : 0;
  const etiquetaCampana = sinLeer > 0 ? t("shell.notificacionesSinLeer", { n: sinLeer }) : notificaciones?.hayNoLeidas ? t("shell.notificacionesConAvisos") : t("shell.notificaciones");
  return (
    <header data-testid="barra-grupos" className="ds3-nav-sup hidden md:grid">
      <div className="ds3-nav-marca">{marca}</div>
      <nav aria-label={t("shell.nav.secciones")} className="ds3-nav-pildora">
        {sections.length === 1
          ? // Una sola seccion (p. ej. el superadmin, 7 destinos): enlaces directos en la pildora, sin menu de un solo grupo.
            sections[0]!.items.map((it) => (
              <NavLink key={it.to} to={it.to} end={it.end} data-particulas="" data-activo={activa?.to === it.to ? "" : undefined} className="ds3-grupo-btn">
                {it.label}
              </NavLink>
            ))
          : sections.map((s, i) => <GrupoNav key={s.title} seccion={s} activo={activa?.seccion === i} rutaActual={activa?.to ?? null} />)}
      </nav>
      <div className="ds3-nav-acciones">
        {onBuscar ? (
          <button type="button" className="ds3-buscar-btn" onClick={onBuscar} aria-keyshortcuts="Control+K Meta+K">
            <Search aria-hidden="true" strokeWidth={2} />
            <span className="ds3-buscar-texto">{t("shell.buscar")}</span>
            <kbd className="ds3-kbd" aria-hidden="true">
              {t("shell.buscar.atajo")}
            </kbd>
          </button>
        ) : null}
        {sucursal ? <div className="ds3-nav-sucursal">{sucursal}</div> : null}
        {notificaciones ? (
          <NavLink to={notificaciones.to} aria-label={etiquetaCampana} className="ds3-circulo" data-testid="barra-campana">
            <Bell aria-hidden="true" strokeWidth={1.75} />
            {sinLeer > 0 ? (
              <span aria-hidden="true" className="ds3-contador">
                {sinLeer > 99 ? "99+" : sinLeer}
              </span>
            ) : null}
          </NavLink>
        ) : null}
        <MenuCuenta {...cuenta} />
      </div>
    </header>
  );
}
