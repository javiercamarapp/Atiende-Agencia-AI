// Marco ÚNICO del panel (restaurantes y superadmin): el de Likida en azul y blanco. Barra superior con los grupos en píldora, riel
// flotante con accesos del día, buscador Ctrl K, campana y menú de cuenta; en móvil, encabezado con el nombre de la pantalla y dock.
//
// Es "tonto": no hace fetch ni conoce sesiones; recibe armados los datos y los slots. La sesión vive en `useVerticalSession` (apps/web).
// El menú muestra un destino por tarea (esqueleto del portal de Rappi); las pantallas hermanas son `pestanas` del destino y las pinta
// el encabezado de la página.
import * as React from "react";
import { flushSync } from "react-dom";
import { Link, NavLink, useLocation } from "react-router-dom";
import { Bell, ChevronDown, Ellipsis, LogOut, MessageCircle, Search, ShieldCheck } from "lucide-react";
import { AtiendeMark, AtiendeWordmark } from "./AtiendeLogo";
import { CentroNotificaciones } from "./CentroNotificaciones";
import { EstadoCargando } from "./EstadoCargando";
import { EstadoError } from "./EstadoError";
import { EstadoVacio } from "./EstadoVacio";
import { SelectorIdioma } from "./SelectorIdioma";
import type { AvisoMenu, BottomNavItem, CampanaMovilProps, SidebarItem, SidebarPiePildora, SidebarSection, SidebarUser } from "./navegacion/tipos";
import { I18nContexto, useT, type ContextoI18n } from "../i18n/proveedor";
import { shell } from "../i18n/mensajes/shell.ts";
import { GrupoNavContext } from "./PageHeader";
import { RanuraAvisosProvider, useRanuraAvisosShell } from "./AvisoPagina";
import { PestanasNav, PestanasNavContext } from "./navegacion/pestanas";
import { moverFocoConFlechas } from "./navegacion/foco";
import { BuscadorGlobal, type BuscadorGlobalProps } from "./navegacion/BuscadorGlobal";
import { Prensa } from "./vivo/Prensa";
import { Drawer } from "./ui/drawer";
import { Comandera } from "../plan/Comandera";
import { cn } from "../lib/utils";
import { useEntradaUnica } from "../lib/entrada-unica";

export const VERTICAL_SHELL_MAIN_ID = "contenido-principal";

// ---- Migas ----------------------------------------------------------------

export interface VerticalMiga {
  readonly etiqueta: string;
  readonly to?: string;
}

/**
 * Migas de la ruta actual: `[raiz, grupo, destino]`. El destino es el item de
 * `sections` cuya ruta es el prefijo mas largo del `pathname`; si ninguno
 * coincide solo queda la raiz (p. ej. una pagina 404 dentro del shell). El
 * grupo se omite cuando es identico a la etiqueta del destino (un grupo de un
 * solo item, como "Agenda").
 */
export function construirMigas(sections: readonly SidebarSection[], pathname: string, raiz: VerticalMiga): VerticalMiga[] {
  const mejor = itemActivo(sections, pathname);
  if (!mejor) return [{ etiqueta: raiz.etiqueta }];
  const migas: VerticalMiga[] = [raiz];
  if (mejor.grupo && mejor.grupo.trim().toLowerCase() !== mejor.item.label.trim().toLowerCase()) migas.push({ etiqueta: mejor.grupo });
  migas.push({ etiqueta: mejor.item.label });
  return migas;
}

/**
 * Item de navegacion activo: el de `sections` cuya ruta es el prefijo mas largo del `pathname` (null si ninguno). `grupo` es la
 * categoria del menu que lo contiene; los items de la seccion raiz (`siempreAbierto`: Resumen, Copiloto, CFO, Agenda...) se pintan
 * sin titulo y no tienen categoria, asi que su `grupo` es null (antes heredaban el titulo oculto «Resumen» como antetitulo; R2 #6).
 */
export function itemActivo(sections: readonly SidebarSection[], pathname: string): { grupo: string | null; item: SidebarItem } | null {
  let mejor: { grupo: string | null; item: SidebarItem } | null = null;
  let largo = -1;
  for (const s of sections) {
    for (const it of s.items) {
      for (const to of [it.to, ...(it.pestanas ?? []).map((p) => p.to)]) {
        const coincide = pathname === to || (!(it.end && to === it.to) && pathname.startsWith(`${to}/`));
        if (coincide && to.length > largo) {
          largo = to.length;
          mejor = { grupo: s.title, item: it };
        }
      }
    }
  }
  return mejor;
}

// ---- Titulo de la barra superior -------------------------------------------

export interface TituloBarra {
  readonly titulo: string;
  /** Icono (componente lucide) de 15 px; sin el, la barra usa el del item activo o el de `header`. */
  readonly icono?: SidebarItem["icon"];
}

const TituloBarraContext = React.createContext<((t: TituloBarra | null) => void) | null>(null);

/**
 * Una pagina sobrescribe el nombre (y opcionalmente el icono) de la barra superior, p. ej. una
 * ficha de detalle ("Pedido 1042"). Al desmontarse la pagina la barra vuelve a derivarse de la
 * ruta activa. Fuera de un `VerticalShell` no hace nada.
 */
export function useTituloBarra(titulo: string | null | undefined, icono?: SidebarItem["icon"]): void {
  const fijar = React.useContext(TituloBarraContext);
  React.useEffect(() => {
    if (!fijar || !titulo) return undefined;
    fijar(icono ? { titulo, icono } : { titulo });
    return () => fijar(null);
  }, [fijar, titulo, icono]);
}

/**
 * La pagina declara que su nombre NO va en la barra: la barra muestra el titulo y el icono de la consola (como en el Resumen). Lo usa
 * el Copiloto de las verticales: «Pregúntale a tus datos» solo vive en el menu y en el h1 de su portada, nunca en el encabezado.
 */
export function useBarraDeConsola(): void {
  const fijar = React.useContext(TituloBarraContext);
  React.useEffect(() => {
    if (!fijar) return undefined;
    fijar({ titulo: "" });
    return () => fijar(null);
  }, [fijar]);
}

// ---- Acciones de pagina en la barra superior y marco de contenido ------------


const MarcoShellContext = React.createContext<HTMLElement | null>(null);

/** Elemento del marco de contenido de escritorio (barra superior + pagina): destino de portales que deben cubrirlo entero, como la vista previa de llamada. */
export function useMarcoShell(): HTMLElement | null {
  return React.useContext(MarcoShellContext);
}

// ---- Estados de arranque y de ruta -----------------------------------------

export interface VerticalShellEstadoProps {
  readonly estado: "cargando" | "error" | "vacio";
  readonly mensaje?: string;
  readonly onReintentar?: () => void;
}

/** Centrado a pantalla completa para los estados que corren ANTES de que exista shell (sesion, sucursales). */
export function VerticalShellEstado({ estado, mensaje, onReintentar }: VerticalShellEstadoProps) {
  const t = useT(shell);
  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6">
      <div className="w-full max-w-sm">
        {estado === "cargando" && <EstadoCargando variante="pantalla" etiqueta={mensaje ?? t("shell.cargando")} />}
        {estado === "error" && <EstadoError mensaje={mensaje} onReintentar={onReintentar} />}
        {estado === "vacio" && <EstadoVacio mensaje={mensaje ?? t("shell.vacio")} />}
      </div>
    </div>
  );
}

interface RutaBoundaryProps {
  /** Al cambiar (la ruta), un error previo se descarta y se vuelve a pintar la pagina. */
  readonly resetKey: string;
  readonly children: React.ReactNode;
}
interface RutaBoundaryState {
  readonly error: Error | null;
  readonly resetKey: string;
}

/**
 * Limite de error + carga perezosa de una ruta: una pagina que lanza al
 * renderizar muestra `EstadoError` con "Reintentar" en vez de dejar el panel en
 * blanco, y una pagina `React.lazy` muestra `EstadoCargando`. No intercepta
 * errores de red: esos los maneja cada pagina con su propio estado.
 */
export class RutaBoundary extends React.Component<RutaBoundaryProps, RutaBoundaryState> {
  static override contextType = I18nContexto;
  declare context: ContextoI18n;
  override state: RutaBoundaryState = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<RutaBoundaryState> {
    return { error };
  }

  static getDerivedStateFromProps(props: RutaBoundaryProps, state: RutaBoundaryState): Partial<RutaBoundaryState> | null {
    return props.resetKey !== state.resetKey ? { error: null, resetKey: props.resetKey } : null;
  }

  /** Lo publica para que la app lo reporte (apps/web/src/lib/reportar-error.ts); la libreria no llama a la API. */
  override componentDidCatch(error: Error): void {
    window.dispatchEvent(new CustomEvent("atiende:error-pantalla", { detail: error }));
  }

  override render(): React.ReactNode {
    if (this.state.error) {
      return (
        <EstadoError
          titulo={this.context.t("shell.errorRuta.titulo")}
          mensaje={this.context.t("shell.errorRuta.mensaje")}
          onReintentar={() => this.setState({ error: null })}
        />
      );
    }
    return <React.Suspense fallback={<EstadoCargando variante="tarjeta" etiqueta={this.context.t("shell.cargandoPantalla")} />}>{this.props.children}</React.Suspense>;
  }
}

// VerticalNoEncontrado vive en su propio modulo para que la entrada de la app (App.tsx) lo importe sin arrastrar el shell
// completo (Sidebar, BottomNav, menus) al chunk de arranque; aqui solo se re-exporta para no romper importaciones existentes.
export { VerticalNoEncontrado, type VerticalNoEncontradoProps } from "./VerticalNoEncontrado";

// ---- Marco ------------------------------------------------------------------

type IconType = SidebarItem["icon"];

/** Un acceso del riel (ruta que ya existe). */
export interface AccionRiel {
  readonly id: string;
  readonly titulo: string;
  readonly icono: IconType;
  readonly to: string;
}

/** Medidor del riel (carga de cocina). Solo con dato real. */
export interface MedidorRiel {
  readonly abiertos: number;
  readonly capacidad: number;
  /** «Cocina» y «2 de 6», bajo el dibujo. */
  readonly titulo: string;
  readonly texto: string;
  /** «Casi llena» o «Llena»; `null` = va bien. */
  readonly aviso: string | null;
  /** Nombre accesible completo, p. ej. «Cocina: 6 de 9 pedidos abiertos». */
  readonly etiqueta: string;
  readonly to?: string;
}

export interface VerticalShellProps {
  /** Identificador de la consola ("restaurantes", "superadmin"). */
  readonly vertical: string;
  readonly sections: SidebarSection[];
  /** Destinos del dock movil (hasta 4; despues van «Preguntar» y «Más»). */
  readonly mobileItems: BottomNavItem[];
  /** Lo que más usa ese rol, en grande al abrir el cajón «Más» (hasta cuatro). */
  readonly accesosMas?: readonly (AccionRiel & { readonly aviso?: AvisoMenu | null })[];
  /** Lo que espera dentro del cajón «Más»: su número sale en ese botón. */
  readonly avisoMas?: AvisoMenu | null;
  readonly user: SidebarUser | null;
  /** Pildora junto al menu que dice que cuenta se esta viendo (el back office de plataforma). */
  readonly etiquetaCuenta?: string;
  /** Filas del menu de cuenta con destino real. */
  readonly sidebarPie?: SidebarPiePildora[];
  readonly onLogout: () => void;
  readonly loggingOut?: boolean;
  /** Nombre de la consola: titulo del encabezado movil cuando la ruta no es del menu. */
  readonly header: { readonly icon?: React.ReactNode; readonly title: string; readonly resumenTo?: string };
  /** Selector (o nombre) de sucursal. */
  readonly branchSelector?: React.ReactNode;
  readonly organizationSelector?: React.ReactNode;
  /** Selector que ademas se muestra en movil (solo si hay varias opciones). */
  readonly mobileSelector?: React.ReactNode;
  /** Panel lateral derecho propio de la consola (Copiloto del superadmin). */
  readonly panelLateral?: React.ReactNode;
  /** Ranura del historial de «Pregúntale». */
  readonly historialChat?: React.ReactNode;
  /** Al cambiar (sucursal activa) las paginas hijas se remontan. */
  readonly contentKey?: string;
  /** Nombre de la pantalla de la ruta actual cuando no está en el menú del rol. */
  readonly tituloRuta?: string;
  readonly organizacion?: string;
  /** Enlace a la administracion de la plataforma, solo para administradores. */
  readonly adminHref?: string;
  readonly notificaciones?: CampanaMovilProps;
  /** Ruta de «Pregúntale a tus datos»; ausente = el rol no la abre. */
  readonly preguntarHref?: string;
  /** Logo y nombre del negocio, junto al logo de Atiende. */
  readonly marca?: React.ReactNode;
  readonly accionesRapidas?: readonly AccionRiel[];
  readonly medidor?: MedidorRiel | null;
  /** Pantallas fuera del menu que el buscador tambien ofrece (p. ej. las pestañas del superadmin). */
  readonly destinosBusqueda?: BuscadorGlobalProps["destinos"];
  readonly buscarRemoto?: BuscadorGlobalProps["buscarRemoto"];
  readonly recientes?: BuscadorGlobalProps["recientes"];
  readonly children: React.ReactNode;
}

/** Ctrl K / Cmd K abre el buscador. */
export function useAtajoBuscar(abrir: () => void): void {
  React.useEffect(() => {
    const alTeclear = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!e.repeat) abrir();
      }
    };
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, [abrir]);
}

function Contador({ n }: { n: number }) {
  return n > 0 ? (
    <em className="contador" aria-hidden="true">
      {n > 99 ? "99+" : n}
    </em>
  ) : null;
}

/** Lo que espera a alguien, sobre un ícono del dock. Al subir da un golpe de escala, una vez. */
function NumeroAviso({ aviso }: { aviso: AvisoMenu }) {
  const previo = React.useRef(aviso.n);
  const subio = aviso.n > previo.current;
  React.useEffect(() => {
    previo.current = aviso.n;
  }, [aviso.n]);
  return (
    <em
      key={aviso.n}
      aria-hidden="true"
      data-testid="numero-aviso"
      data-urgente={aviso.urgente || undefined}
      className={cn(
        "absolute left-1/2 top-0 ml-2 grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-xs font-bold not-italic leading-none text-white ring-2 ring-card",
        aviso.urgente ? "bg-destructive" : "bg-primary",
        subio && "motion-safe:animate-[casilla_200ms_cubic-bezier(.2,.8,.2,1)_both]",
      )}
    >
      {aviso.n > 9 ? "9+" : aviso.n}
    </em>
  );
}

function EnlaceMenu({ item, activo, onIr }: { item: SidebarItem; activo: boolean; onIr?: () => void }) {
  const Icono = item.icon;
  return (
    <Link to={item.to} className={cn("sk-link", activo && "on")} aria-current={activo ? "page" : undefined} onClick={onIr}>
      <Icono aria-hidden="true" />
      <span>{item.label}</span>
      {item.aviso ? (
        <>
          <em className={cn("contador", !item.aviso.urgente && "!bg-primary")} aria-hidden="true">
            {item.aviso.n > 99 ? "99+" : item.aviso.n}
          </em>
          <span className="sr-only">{item.aviso.etiqueta}</span>
        </>
      ) : null}
    </Link>
  );
}

/** La píldora de grupos. Abre con el puntero, con el foco o con clic; Esc cierra y devuelve el foco al grupo. */
function BarraGrupos({ sections, activo, enInicio }: { sections: readonly SidebarSection[]; activo: SidebarItem | null; enInicio: boolean }) {
  const t = useT(shell);
  const [abierto, setAbierto] = React.useState<string | null>(null);
  const [cerrado, setCerrado] = React.useState<string | null>(null);
  if (sections.length === 0) return null;
  const soltar = (g: string) => {
    setAbierto((a) => (a === g ? null : a));
    setCerrado((c) => (c === g ? null : c));
  };
  return (
    <nav className="sk-gmenu" aria-label={t("shell.navPrincipal")} data-testid="barra-grupos">
      {sections.length === 1
        ? sections[0]!.items.map((it) => (
            <div key={it.to} className={cn("sk-g", activo?.to === it.to && "has-on")}>
              <Link to={it.to} className="t" aria-current={activo?.to === it.to ? "page" : undefined}>
                {it.label}
              </Link>
            </div>
          ))
        : sections.map((g, i) => {
            const id = `sk-dd-${i}`;
            return (
              <div
                key={g.title}
                className={cn("sk-g", (activo ? g.items.some((d) => d.to === activo.to) : enInicio && i === 0) && "has-on", abierto === g.title && "abierto", cerrado === g.title && "cerrado")}
                onMouseLeave={() => soltar(g.title)}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) soltar(g.title);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setAbierto(null);
                    setCerrado(g.title);
                    e.currentTarget.querySelector<HTMLElement>(".t")?.focus();
                  } else moverFocoConFlechas(e);
                }}
              >
                <button
                  type="button"
                  className="t"
                  aria-expanded={abierto === g.title}
                  aria-controls={id}
                  onClick={() => {
                    setCerrado(null);
                    setAbierto((a) => (a === g.title ? null : g.title));
                  }}
                >
                  {g.title}
                  <ChevronDown aria-hidden="true" />
                </button>
                <div className="sk-dd" id={id}>
                  <div>
                    {g.items.map((d) => (
                      <EnlaceMenu
                        key={d.to}
                        item={d}
                        activo={d.to === activo?.to}
                        onIr={() => {
                          setAbierto(null);
                          setCerrado(g.title);
                        }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
    </nav>
  );
}

/** Filas del menu de cuenta (menu del avatar y cajon «Más»). */
function FilasCuenta({ pie, onIr, clase }: { pie: readonly SidebarPiePildora[]; onIr: () => void; clase?: string }) {
  return (
    <>
      {pie.map((p) => {
        const Icono = p.icon ?? ShieldCheck;
        const dentro = (
          <>
            <Icono aria-hidden="true" />
            <span>{p.label}</span>
            {typeof p.contador === "number" ? <Contador n={p.contador} /> : null}
          </>
        );
        if (p.to)
          return (
            <Link key={p.label} to={p.to} className={clase} onClick={onIr}>
              {dentro}
            </Link>
          );
        if (p.href)
          return (
            <a key={p.label} href={p.href} className={clase}>
              {dentro}
            </a>
          );
        if (!p.onClick) return null;
        const alPulsar = p.onClick;
        return (
          <button
            key={p.label}
            type="button"
            className={clase}
            onClick={() => {
              onIr();
              alPulsar();
            }}
          >
            {dentro}
          </button>
        );
      })}
    </>
  );
}

export function VerticalShell({
  vertical,
  sections,
  mobileItems,
  accesosMas = [],
  avisoMas,
  user,
  onLogout,
  loggingOut = false,
  header,
  branchSelector,
  organizationSelector,
  mobileSelector,
  sidebarPie,
  contentKey,
  tituloRuta,
  panelLateral,
  historialChat,
  organizacion,
  adminHref,
  notificaciones,
  preguntarHref,
  marca,
  accionesRapidas = [],
  etiquetaCuenta,
  medidor,
  destinosBusqueda = [],
  buscarRemoto,
  recientes,
  children,
}: VerticalShellProps) {
  const t = useT(shell);
  const { pathname } = useLocation();
  const [buscador, setBuscador] = React.useState(false);
  const abrirBuscador = React.useCallback(() => setBuscador(true), []);
  useAtajoBuscar(abrirBuscador);
  // El menu y el cajon recuerdan en que ruta se abrieron: al navegar se leen cerrados.
  const [cuentaEn, setCuentaEn] = React.useState<string | null>(null);
  const cuentaAbierta = cuentaEn === pathname;
  const [masEn, setMasEn] = React.useState<string | null>(null);
  const cuentaRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!cuentaAbierta) return undefined;
    const fuera = (e: MouseEvent) => {
      if (!cuentaRef.current?.contains(e.target as Node)) setCuentaEn(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setCuentaEn(null);
      cuentaRef.current?.querySelector<HTMLElement>("button")?.focus();
    };
    document.addEventListener("mousedown", fuera);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", fuera);
      document.removeEventListener("keydown", esc);
    };
  }, [cuentaAbierta]);

  const pie = [...(sidebarPie ?? []), ...(adminHref ? [{ label: t("shell.administracionAtiende"), to: adminHref, icon: ShieldCheck }] : [])];
  const mainRef = React.useRef<HTMLElement>(null);
  const entrada = useEntradaUnica(pathname);
  // Una pantalla sin encabezado propio recibe el del marco (un solo nivel 1 siempre).
  const [sinH1, setSinH1] = React.useState(false);
  // Titulo de la propia pagina: nombra el encabezado movil cuando la ruta no esta en el menu del rol.
  const [tituloPagina, setTituloPagina] = React.useState("");
  // Antes de pintar: medir después dejaba ver la pantalla sin encabezado y luego la bajaba 100 px.
  React.useLayoutEffect(() => {
    const pagina = mainRef.current?.querySelector(":scope > .sk-pagina");
    if (!pagina) return undefined;
    const medir = () => {
      setSinH1(pagina.querySelector('h1:not(.sr-only), [role="heading"][aria-level="1"], [data-sin-encabezado]') === null);
      setTituloPagina(pagina.querySelector("h1")?.textContent?.trim() ?? "");
    };
    medir();
    const observador = new MutationObserver(() => flushSync(medir));
    observador.observe(pagina, { childList: true, subtree: true });
    return () => observador.disconnect();
  }, [pathname, contentKey]);

  const [sobrescrito, fijarTitulo] = React.useState<TituloBarra | null>(null);
  const [marco, fijarMarco] = React.useState<HTMLElement | null>(null);
  const ranuraAvisos = useRanuraAvisosShell();
  const activo = itemActivo(sections, pathname);
  const item = activo?.item ?? null;
  const pestanas = item?.pestanas ?? [];
  const dePie = pie.find((p) => p.to && (pathname === p.to || pathname.startsWith(`${p.to}/`)));
  const nombrePantalla = sobrescrito?.titulo || pestanas.find((p) => p.to === pathname)?.label || item?.label || dePie?.label || tituloPagina || tituloRuta || header.title;
  const sinLeer = typeof notificaciones?.contador === "number" ? notificaciones.contador : 0;
  const etiquetaCampana = sinLeer > 0 ? t("shell.notificacionesSinLeer", { n: sinLeer }) : notificaciones?.hayNoLeidas ? t("shell.notificacionesConAvisos") : t("shell.notificaciones");
  const nombre = user?.nombre?.trim() || user?.email || t("shell.sinSesion");
  const iniciales = nombre.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "?";
  const rol = [user?.rolEtiqueta ?? user?.rol, organizacion].filter(Boolean).join(" · ");
  const inicio = header.resumenTo ?? sections[0]?.items[0]?.to ?? "/";
  const enInicio = pathname.replace(/\/+$/, "") === inicio;
  const enDock = mobileItems.some((d) => d.to === item?.to || (d.end ? pathname === d.to : pathname.startsWith(d.to) && d.to !== inicio)) || pathname === preguntarHref;
  const cerrarMas = () => setMasEn(null);

  return (
    <div className="sk-app" data-vertical={vertical}>
      <Prensa />
      <a href={`#${VERTICAL_SHELL_MAIN_ID}`} className="sk-saltar">
        {t("shell.saltarAlContenido")}
      </a>
      <div className="sk-col" ref={fijarMarco}>
        <header className="sk-top" data-muchos={sections.length > 5 ? "" : undefined} data-caben={sections.length > 1 && sections.length < 6 ? "" : undefined}>
          <div className="sk-marca">
            <Link to={inicio} aria-label={["atiende", header.title].join(" · ")}>
              <AtiendeWordmark variante="tinta" tamano="sidebar" />
            </Link>
            {marca ? (
              <>
                <i aria-hidden="true" />
                {marca}
              </>
            ) : null}
          </div>
          <div className="sk-crumb" data-testid="mobile-header">
            <b>{nombrePantalla}</b>
            {sections.length > 1 && activo?.grupo && activo.grupo !== nombrePantalla ? <span>{activo.grupo}</span> : null}
          </div>
          <BarraGrupos sections={sections} activo={item} enInicio={enInicio} />
          {etiquetaCuenta ? <span className="sk-ctag">{etiquetaCuenta}</span> : null}
          {organizationSelector ? <div className="sk-suc">{organizationSelector}</div> : null}
          {branchSelector ? <div className="sk-suc !min-w-20 !flex-[0_1_auto] max-[860px]:hidden">{branchSelector}</div> : null}
          {mobileSelector ? <div className="sk-suc min-[861px]:hidden">{mobileSelector}</div> : null}
          <button type="button" className="sk-search" aria-label={t(buscarRemoto ? "shell.buscar.campo" : "shell.buscar.campoPantallas")} aria-keyshortcuts="Control+K Meta+K" onClick={abrirBuscador}>
            <Search aria-hidden="true" />
            <span>{t("shell.buscar.corto")}</span>
            <kbd aria-hidden="true">{t("shell.buscar.atajo")}</kbd>
          </button>
          {preguntarHref ? (
            <NavLink to={preguntarHref} className="sk-iconb max-[860px]:hidden" aria-label={t("shell.preguntale")} title={t("shell.preguntale")}>
              <MessageCircle aria-hidden="true" />
            </NavLink>
          ) : null}
          {notificaciones ? (
            <NavLink to={notificaciones.to} className={cn("sk-iconb", notificaciones.centro && "min-[861px]:hidden")} aria-label={etiquetaCampana} title={t("shell.notificaciones")} data-testid="barra-campana">
              <Bell aria-hidden="true" />
              <Contador n={sinLeer} />
            </NavLink>
          ) : null}
          {notificaciones?.centro ? (
            <CentroNotificaciones
              {...notificaciones.centro}
              href={notificaciones.to}
              hayNoLeidas={sinLeer > 0 || notificaciones.hayNoLeidas === true}
              disparador={
                <button type="button" className="sk-iconb max-[860px]:hidden" aria-label={etiquetaCampana} title={t("shell.notificaciones")} data-testid="barra-campana-panel">
                  <Bell aria-hidden="true" />
                  <Contador n={sinLeer} />
                </button>
              }
            />
          ) : null}
          <div className="sk-user" ref={cuentaRef}>
            <button type="button" aria-haspopup="true" aria-expanded={cuentaAbierta} aria-label={`${t("shell.nav.cuenta")}: ${nombre}`} onClick={() => setCuentaEn(cuentaAbierta ? null : pathname)}>
              <span className="av" aria-hidden="true">
                {iniciales}
              </span>
              <span className="nm">{nombre}</span>
            </button>
            <div className={cn("pop", cuentaAbierta && "on")} onKeyDown={(e) => moverFocoConFlechas(e, "a[href], button:not([disabled])")}>
              <div className="cta">
                <span>
                  <b>{nombre}</b>
                  <span className="muted sm">{rol}</span>
                </span>
              </div>
              <hr />
              <FilasCuenta pie={pie} onIr={() => setCuentaEn(null)} />
              <div className="px-2.5 py-1.5">
                <SelectorIdioma />
              </div>
              <hr />
              <button type="button" onClick={onLogout} disabled={loggingOut}>
                <LogOut aria-hidden="true" />
                {loggingOut ? t("shell.saliendo") : t("shell.cerrarSesion")}
              </button>
            </div>
          </div>
        </header>

        {/* `key` remonta la pagina cuando cambia la sucursal activa. */}
        <main ref={mainRef} id={VERTICAL_SHELL_MAIN_ID} tabIndex={-1} key={contentKey} className="sk-view">
          <PestanasNavContext.Provider value={pestanas}>
            {sinH1 ? (
              <div data-testid="encabezado-marco">
                <div className="ph">
                  <h1>{nombrePantalla}</h1>
                </div>
                <PestanasNav items={pestanas} etiqueta={t("shell.nav.secciones")} />
              </div>
            ) : null}
            <div ref={ranuraAvisos.refShell} data-testid="ranura-avisos-shell" className="empty:hidden" />
            <div key={pathname} className={cn("sk-pagina", entrada.animar && "anim")} onPointerDownCapture={entrada.terminar} onKeyDownCapture={entrada.terminar}>
              <TituloBarraContext.Provider value={fijarTitulo}>
                  <MarcoShellContext.Provider value={marco}>
                    <GrupoNavContext.Provider value={activo?.grupo ?? null}>
                      <RanuraAvisosProvider value={ranuraAvisos.valor}>
                        <RutaBoundary resetKey={pathname}>{children}</RutaBoundary>
                      </RanuraAvisosProvider>
                    </GrupoNavContext.Provider>
                  </MarcoShellContext.Provider>
              </TituloBarraContext.Provider>
            </div>
          </PestanasNavContext.Provider>
        </main>
      </div>

      <aside className="sk-rail" aria-label={t("shell.riel")} data-testid="riel-acciones">
        <Link to={inicio} data-tip="Atiende" aria-label={header.title} className={enInicio ? "on" : undefined} aria-current={enInicio ? "page" : undefined}>
          <AtiendeMark variante="tinta" tono={enInicio ? "positivo" : "negativo"} className={cn("h-[22px] w-auto", !enInicio && "[&_[data-atiende-punto]]:fill-white")} />
        </Link>
        <i />
        {preguntarHref ? (
          <Link to={preguntarHref} data-tip={t("shell.preguntale")} aria-label={t("shell.preguntale")} className={pathname === preguntarHref ? "on" : undefined}>
            <MessageCircle aria-hidden="true" />
          </Link>
        ) : null}
        {accionesRapidas.length > 0 && preguntarHref ? <i /> : null}
        {accionesRapidas.map((a) => {
          const Icono = a.icono;
          const on = pathname === a.to;
          return (
            <Link key={a.id} to={a.to} data-tip={a.titulo} aria-label={a.titulo} className={on ? "on" : undefined} aria-current={on ? "page" : undefined}>
              <Icono aria-hidden="true" />
            </Link>
          );
        })}
        {medidor ? (
          <>
            <i />
            <Link to={medidor.to ?? inicio} className="!grid !h-auto !w-[42px] justify-items-center gap-0.5 !rounded-xl py-1.5 text-center text-xs font-semibold leading-tight" data-tip={medidor.etiqueta} aria-label={[medidor.etiqueta, medidor.aviso].filter(Boolean).join(", ")} data-testid="riel-medidor">
              <Comandera abiertos={medidor.abiertos} capacidad={medidor.capacidad} fondo="oscuro" />
              <span aria-hidden="true" className="text-white">
                {medidor.titulo}
                <span className="block whitespace-nowrap">{medidor.texto}</span>
              </span>
              {medidor.aviso ? <span aria-hidden="true" className="text-warning-tint">{medidor.aviso}</span> : null}
            </Link>
          </>
        ) : null}
      </aside>

      <nav className="sk-dock" aria-label={t("shell.navMovil")}>
        {mobileItems.slice(0, preguntarHref ? 3 : 4).map((d) => {
          const on = d.end ? pathname === d.to : pathname === d.to || pathname.startsWith(`${d.to}/`);
          return (
            <Link key={d.to} to={d.to} className={cn("relative", on && "on")} aria-current={on ? "page" : undefined}>
              <d.icon aria-hidden="true" />
              <span>{d.label}</span>
              {d.aviso ? (
                <>
                  <NumeroAviso aviso={d.aviso} />
                  <span className="sr-only">{d.aviso.etiqueta}</span>
                </>
              ) : null}
            </Link>
          );
        })}
        {preguntarHref ? (
          <Link to={preguntarHref} className={pathname === preguntarHref ? "on" : undefined} aria-current={pathname === preguntarHref ? "page" : undefined}>
            <MessageCircle aria-hidden="true" />
            <span>{t("shell.preguntar")}</span>
          </Link>
        ) : null}
        <button type="button" aria-haspopup="dialog" aria-label={[t("shell.abrirMasSecciones"), avisoMas?.etiqueta].filter(Boolean).join(", ")} className={cn("relative", !enDock && "on")} onClick={() => setMasEn(pathname)}>
          <Ellipsis aria-hidden="true" />
          <span>{t("shell.mas")}</span>
          {avisoMas ? <NumeroAviso aviso={avisoMas} /> : null}
        </button>
      </nav>

      <Drawer open={masEn === pathname} onOpenChange={(v) => setMasEn(v ? pathname : null)} titulo={t("shell.masSecciones")}>
        {accesosMas.length > 0 ? (
          <nav aria-label={t("shell.accesos")} className="grid grid-cols-2 gap-2">
            {accesosMas.slice(0, 4).map((a) => (
              <Link key={a.id} to={a.to} onClick={cerrarMas} aria-current={pathname === a.to ? "page" : undefined} className="relative flex h-[72px] min-w-0 flex-col justify-center gap-1 rounded-xl border border-border bg-muted/50 px-3.5 text-sm font-semibold text-foreground hover:bg-muted">
                <a.icono aria-hidden="true" className="size-5 text-primary" strokeWidth={1.8} />
                <span className="truncate">{a.titulo}</span>
                {a.aviso ? (
                  <>
                    <em aria-hidden="true" className={cn("absolute right-3 top-3 grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-xs font-bold not-italic text-white", a.aviso.urgente ? "bg-destructive" : "bg-primary")}>
                      {a.aviso.n > 99 ? "99+" : a.aviso.n}
                    </em>
                    <span className="sr-only">{a.aviso.etiqueta}</span>
                  </>
                ) : null}
              </Link>
            ))}
          </nav>
        ) : null}
        {sections.map((s) => (
          <div key={s.title}>
            {sections.length > 1 ? <p className="sk-grp-t">{s.title}</p> : null}
            {s.items.map((it) => (
              <div key={it.to}>
                <EnlaceMenu item={it} activo={it.to === item?.to} onIr={cerrarMas} />
                {/* Las pantallas hermanas, a la vista: antes había que entrar para saber que existían. */}
                {it.pestanas && it.pestanas.length > 1 ? (
                  <div className="flex flex-wrap gap-x-1.5 pb-1 pl-9">
                    {it.pestanas.filter((p) => p.to !== it.to).map((p) => (
                      <Link key={p.to} to={p.to} onClick={cerrarMas} aria-current={pathname === p.to ? "page" : undefined} className={cn("inline-flex min-h-11 items-center rounded-lg px-2 text-ui", pathname === p.to ? "font-semibold text-primary" : "text-muted-foreground hover:text-foreground")}>
                        {p.label}
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ))}
        <div>
          <p className="sk-grp-t">{t("shell.cuenta")}</p>
          <FilasCuenta pie={pie} onIr={cerrarMas} clase="sk-link w-full" />
          <button type="button" className="sk-link w-full" onClick={onLogout} disabled={loggingOut}>
            <LogOut aria-hidden="true" />
            <span>{loggingOut ? t("shell.saliendo") : t("shell.cerrarSesion")}</span>
          </button>
          <div className="px-2.5 pt-2">
            <SelectorIdioma />
          </div>
        </div>
      </Drawer>

      <BuscadorGlobal abierto={buscador} onOpenChange={setBuscador} sections={sections} destinos={[...pie.flatMap((p) => (p.to ? [{ titulo: p.label, detalle: t("shell.cuenta"), to: p.to }] : [])), ...destinosBusqueda]} buscarRemoto={buscarRemoto} recientes={recientes} />
      {panelLateral}
      {historialChat ? (
        <div data-testid="ranura-historial-chat" className="contents">
          {historialChat}
        </div>
      ) : null}
    </div>
  );
}
