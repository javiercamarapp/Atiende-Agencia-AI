// Shell del back office de plataforma. Igual que restaurantes, el chrome -- Sidebar,
// MobileHeader + menu de cuenta, BottomNav con "Mas", cabecera de escritorio y UN solo <main>
// con "Saltar al contenido" -- vive en `VerticalShell` de @atiende/ui. Lo propio de la
// plataforma se queda aqui: la sesion del superadmin (`atiende.superadmin.session`, sin
// organizacion ni sucursal activa: el superadmin ve TODAS a la vez), el mapa de navegacion,
// el banner de impersonacion y el dialogo de step-up. Las notificaciones se abren con la pildora "Notificaciones" del pie.
// El shell es un LAYOUT: App.tsx lo monta una sola vez para todas las rutas /superadmin/*.
import { Fragment, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Bell } from "@atiende/ui/iconos";
import { useT, VerticalShell, VerticalShellEstado } from "@atiende/ui";
import type { BottomNavItem, Clave, DestinoBusqueda, SidebarPiePildora, SidebarSection, Traductor } from "@atiende/ui";
import { logout } from "../lib/auth-client.ts";
import { useNotifications } from "../lib/useNotifications.ts";
import { MARGEN_RENOVACION_MS, clearSuperadminSession, persistSuperadminSession, readPersistedSuperadminSession, renovarSesionSuperadmin, venceTokenEnMs } from "./lib/auth-client.ts";
import type { LoginSession } from "./lib/auth-client.ts";
import { ImpersonacionBanner } from "./components/ImpersonacionBanner.tsx";
import { AvisoCifrasCerradas, StepUpDialog } from "./components/StepUpDialog.tsx";
import { MOVIL_SUPERADMIN, PAGINAS_SUPERADMIN, PARTE_DIARIO } from "./rutas.ts";
import { claveRutaSuperadmin } from "./rutas-i18n.ts";
import { limpiarStepUp } from "./lib/stepup.ts";
import { nav } from "@atiende/ui/i18n/nav";
import { shell } from "@atiende/ui/i18n/shell";
import { consola } from "@atiende/ui/i18n/consola";
import { superadminOrganizaciones } from "@atiende/ui/i18n/superadmin/organizaciones";
import { superadminPaginas } from "@atiende/ui/i18n/superadmin/paginas";
import { superadminResumen } from "@atiende/ui/i18n/superadmin/resumen";

export interface SuperAdminShellProps {
  readonly apiBaseUrl: string;
  readonly onRequireLogin: () => void;
  readonly children: (ctx: { readonly apiBaseUrl: string; readonly token: string; readonly staffFullName?: string; readonly staffEmail?: string }) => ReactNode;
}

// Las siete paginas planas, sin grupos (rutas.ts, fuente unica): una sola seccion raiz, sin cabecera ni acordeon.
// i18n ES/EN: rutas.ts guarda el nombre canonico en espanol; rutas-i18n.ts le asocia su clave y aqui se pinta `t(clave)`.
const etiqueta = (t: Traductor, r: { readonly to: string; readonly label: string }) => {
  const clave = claveRutaSuperadmin(r.to, r.label);
  return clave ? t(clave) : r.label;
};

export function construirSecciones(t: Traductor): SidebarSection[] {
  return [{ title: t("consola.consolaAtiende"), siempreAbierto: true, items: PAGINAS_SUPERADMIN.map((i) => ({ ...i, label: etiqueta(t, i) })) }];
}

/** Pestañas de cada pagina (`?tab=`), para que el buscador las encuentre: ruta de la pagina, valor de la pestaña y clave de su nombre. */
const PESTANAS_BUSCABLES: readonly (readonly [ruta: string, valor: string, clave: Clave])[] = [
  ["/superadmin/organizaciones", "gestion", "superadmin.organizaciones.tab.gestion"],
  ["/superadmin/organizaciones", "entradas", "superadmin.paginas.cuentas.tab.entradas"],
  ["/superadmin/agentes", "whatsapp", "superadmin.paginas.agentes.tab.whatsapp"],
  ["/superadmin/agentes", "modelos", "superadmin.paginas.agentes.tab.modelos"],
  ["/superadmin/costos-facturacion", "consumo", "superadmin.paginas.costos.tab.consumo"],
  ["/superadmin/costos-facturacion", "facturacion", "superadmin.paginas.costos.tab.facturacion"],
  ["/superadmin/costos-facturacion", "costos", "superadmin.paginas.costos.tab.costos"],
  ["/superadmin/costos-facturacion", "pyl", "superadmin.paginas.costos.tab.pyl"],
  ["/superadmin/costos-facturacion", "contratos", "superadmin.paginas.costos.tab.contratos"],
  ["/superadmin/costos-facturacion", "planes", "superadmin.paginas.costos.tab.planes"],
  ["/superadmin/operacion", "salud", "superadmin.paginas.operacion.tab.salud"],
  ["/superadmin/operacion", "interruptores", "superadmin.paginas.operacion.tab.interruptores"],
  ["/superadmin/operacion", "integraciones", "superadmin.paginas.operacion.tab.integraciones"],
  ["/superadmin/seguridad", "mfa", "superadmin.paginas.seguridad.tab.mfa"],
  ["/superadmin/seguridad", "denegaciones", "superadmin.paginas.seguridad.tab.denegaciones"],
  ["/superadmin/privacidad", "arco", "superadmin.paginas.privacidad.tab.arco"],
  ["/superadmin/privacidad", "cuentas", "superadmin.paginas.privacidad.tab.cuentas"],
  ["/superadmin/privacidad", "supresion", "superadmin.paginas.privacidad.tab.supresion"],
  ["/superadmin/privacidad", "purgas", "superadmin.paginas.privacidad.tab.purgas"],
];

/** Destinos del buscador que no son del menu: las pestañas de cada pagina y el parte diario. */
export function construirDestinos(t: Traductor): DestinoBusqueda[] {
  const pestanas = PESTANAS_BUSCABLES.map(([ruta, valor, clave]) => {
    const pagina = PAGINAS_SUPERADMIN.find((p) => p.to === ruta);
    return { titulo: t(clave), detalle: pagina ? etiqueta(t, pagina) : undefined, to: `${ruta}?tab=${valor}` };
  });
  return [...pestanas, { titulo: t("superadmin.resumen.titulo"), detalle: t("nav.resumen"), to: PARTE_DIARIO }];
}

/** Barra inferior móvil: los destinos de uso diario; el último lugar es "Más" (lo agrega `VerticalShell`) y lista el menú completo. */
const construirMovil = (t: Traductor): BottomNavItem[] => MOVIL_SUPERADMIN.map((i) => ({ ...i, label: etiqueta(t, i) }));

export function SuperAdminShell({ apiBaseUrl, onRequireLogin, children }: SuperAdminShellProps) {
  const [session, setSession] = useState<LoginSession | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [resuelto, setResuelto] = useState(false);
  const [recarga, setRecarga] = useState(0);
  const t = useT(nav, shell, consola, superadminPaginas, superadminOrganizaciones, superadminResumen);
  const SECTIONS = useMemo(() => construirSecciones(t), [t]);
  const DESTINOS = useMemo(() => construirDestinos(t), [t]);
  const MOBILE_ITEMS = useMemo(() => construirMovil(t), [t]);
  useEffect(() => {
    let vivo = true;
    const s = readPersistedSuperadminSession(window.localStorage);
    if (!s) {
      setResuelto(true);
      onRequireLogin();
      return;
    }
    const vence = venceTokenEnMs(s.token);
    if (vence === null || vence - Date.now() > MARGEN_RENOVACION_MS) {
      setSession(s);
      setResuelto(true);
      return;
    }
    // Token vencido (o por vencer) al abrir: se renueva antes de pintar; si ya no se puede, se manda a iniciar sesion en
    // vez de dejar cada tarjeta en "No se pudo cargar" por un 401.
    void renovarSesionSuperadmin(fetch, apiBaseUrl, s, () => readPersistedSuperadminSession(window.localStorage)).then((nueva) => {
      if (!vivo) return;
      if (nueva) {
        persistSuperadminSession(window.localStorage, nueva);
        setSession(nueva);
      } else {
        limpiarStepUp();
        clearSuperadminSession(window.localStorage);
        onRequireLogin();
      }
      setResuelto(true);
    });
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, onRequireLogin]);

  // Con la consola abierta, la sesion se renueva un minuto antes de que venza el token.
  useEffect(() => {
    if (!session) return;
    const vence = venceTokenEnMs(session.token);
    if (vence === null) return;
    const espera = Math.max(0, vence - Date.now() - MARGEN_RENOVACION_MS);
    const timer = window.setTimeout(() => {
      void renovarSesionSuperadmin(fetch, apiBaseUrl, session, () => readPersistedSuperadminSession(window.localStorage)).then((nueva) => {
        if (nueva) {
          persistSuperadminSession(window.localStorage, nueva);
          setSession(nueva);
        } else {
          limpiarStepUp();
          clearSuperadminSession(window.localStorage);
          setSession(null);
          onRequireLogin();
        }
      });
    }, espera);
    return () => window.clearTimeout(timer);
  }, [session, apiBaseUrl, onRequireLogin]);

  async function handleLogout() {
    if (!session) return;
    setLoggingOut(true);
    try {
      await logout(fetch, apiBaseUrl, (readPersistedSuperadminSession(window.localStorage) ?? session).refreshToken);
    } finally {
      limpiarStepUp();
      clearSuperadminSession(window.localStorage);
      setSession(null);
      onRequireLogin();
    }
  }

  // Campana de notificaciones (mismo header compartido que el panel) --
  // llamada AQUÍ, antes de los returns condicionales de abajo (reglas de hooks).
  // `session?.token ?? ""` deja montar el hook mientras la sesión resuelve/no
  // existe; useNotifications ya tolera un token vacío (ver su cabecera).
  const notif = useNotifications(apiBaseUrl, session?.token ?? "");

  if (!resuelto) return <VerticalShellEstado estado="cargando" mensaje={t("shell.cargando")} />;
  if (!session) return null; // onRequireLogin ya disparó la redirección

  const rotuloRol = loggingOut ? t("shell.saliendo") : t("consola.superadmin");
  const user = { email: session.email, rol: rotuloRol, nombre: session.fullName, rolEtiqueta: rotuloRol };
  // La campana del encabezado se quito: la pildora "Notificaciones" del pie (escritorio y "Mas" > "Cuenta" en movil) lleva el punto de sin leer.
  const pie: SidebarPiePildora[] = [
    { label: t("nav.notificaciones"), to: "/superadmin/notificaciones", icon: Bell, indicador: notif.hayNoLeidas },
  ];

  return (
    <>
      <VerticalShell
        vertical="superadmin"
        sections={SECTIONS}
        sidebarPie={pie}
        destinosBusqueda={DESTINOS}
        mobileItems={MOBILE_ITEMS}
        user={user}
        etiquetaCuenta={t("consola.superadmin")}
        accionesRapidas={PAGINAS_SUPERADMIN.filter((r) => !r.end).map((r) => ({ id: r.to, to: r.to, titulo: etiqueta(t, r), icono: r.icon }))}
        onLogout={() => void handleLogout()}
        loggingOut={loggingOut}
        header={{ title: t("consola.consolaAtiende"), resumenTo: "/superadmin" }}
        // Campana con contador en la cabecera movil.
        notificaciones={{ to: "/superadmin/notificaciones", contador: notif.unreadCount, hayNoLeidas: notif.hayNoLeidas }}
      >
        <div className="contents [&>:not(:last-child)]:mb-4">
          <ImpersonacionBanner apiBaseUrl={apiBaseUrl} token={session.token} />
          <StepUpDialog />
          <AvisoCifrasCerradas apiBaseUrl={apiBaseUrl} token={session.token} onAbierto={() => setRecarga((n) => n + 1)} />
          <Fragment key={recarga}>{children({ apiBaseUrl, token: session.token, staffFullName: session.fullName, staffEmail: session.email })}</Fragment>
        </div>
      </VerticalShell>
    </>
  );
}
