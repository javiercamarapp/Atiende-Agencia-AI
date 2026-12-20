// Shell del back office de plataforma. Igual que restaurantes, el chrome -- Sidebar,
// MobileHeader + menu de cuenta, BottomNav con "Mas", cabecera de escritorio y UN solo <main>
// con "Saltar al contenido" -- vive en `VerticalShell` de @atiende/ui. Lo propio de la
// plataforma se queda aqui: la sesion del superadmin (`atiende.superadmin.session`, sin
// organizacion ni sucursal activa: el superadmin ve TODAS a la vez), el mapa de navegacion,
// el banner de impersonacion y el dialogo de step-up. Las notificaciones se abren con la pildora "Notificaciones" del pie.
// El shell es un LAYOUT: App.tsx lo monta una sola vez para todas las rutas /superadmin/*.
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Bell, LayoutGrid } from "lucide-react";
import { useT, VerticalShell, VerticalShellEstado } from "@atiende/ui";
import type { BottomNavItem, SidebarPiePildora, SidebarSection, Traductor } from "@atiende/ui";
import { logout } from "../lib/auth-client.ts";
import { useNotifications } from "../lib/useNotifications.ts";
import { MARGEN_RENOVACION_MS, clearSuperadminSession, persistSuperadminSession, readPersistedSuperadminSession, renovarSesionSuperadmin, venceTokenEnMs } from "./lib/auth-client.ts";
import type { LoginSession } from "./lib/auth-client.ts";
import { ImpersonacionBanner } from "./components/ImpersonacionBanner.tsx";
import { StepUpDialog } from "./components/StepUpDialog.tsx";
import { MOVIL_SUPERADMIN, PAGINAS_SUPERADMIN } from "./rutas.ts";
import { claveRutaSuperadmin } from "./rutas-i18n.ts";
import { limpiarStepUp } from "./lib/stepup.ts";
import { nav } from "@atiende/ui/i18n/nav";
import { shell } from "@atiende/ui/i18n/shell";
import { consola } from "@atiende/ui/i18n/consola";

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
  return [{ title: t("nav.resumen"), siempreAbierto: true, items: PAGINAS_SUPERADMIN.map((i) => ({ ...i, label: etiqueta(t, i) })) }];
}

/** Barra inferior móvil: los destinos de uso diario; el último lugar es "Más" (lo agrega `VerticalShell`) y lista el menú completo. */
const construirMovil = (t: Traductor): BottomNavItem[] => MOVIL_SUPERADMIN.map((i) => ({ ...i, label: etiqueta(t, i) }));

export function SuperAdminShell({ apiBaseUrl, onRequireLogin, children }: SuperAdminShellProps) {
  const [session, setSession] = useState<LoginSession | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [resuelto, setResuelto] = useState(false);
  const t = useT(nav, shell, consola);
  const SECTIONS = useMemo(() => construirSecciones(t), [t]);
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
    void renovarSesionSuperadmin(fetch, apiBaseUrl, s).then((nueva) => {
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
      void renovarSesionSuperadmin(fetch, apiBaseUrl, session).then((nueva) => {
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
      await logout(fetch, apiBaseUrl, session.refreshToken);
    } finally {
      limpiarStepUp();
      clearSuperadminSession(window.localStorage);
      setSession(null);
      onRequireLogin();
    }
  }

  // Campana de notificaciones (mismo header compartido que las 6 verticales) --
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
        // Rediseño estilo Skipper: en escritorio la barra superior con sus 7 destinos en linea y el riel con Buscar (Ctrl K, solo pantallas).
        disposicion="superior"
        sections={SECTIONS}
        sidebarPie={pie}
        mobileItems={MOBILE_ITEMS}
        user={user}
        onLogout={() => void handleLogout()}
        loggingOut={loggingOut}
        header={{ icon: <LayoutGrid className="size-[15px] text-muted-foreground" strokeWidth={1.75} />, title: t("consola.consolaAtiende"), resumenTo: "/superadmin" }}
        // Campana con contador en la cabecera movil.
        notificaciones={{ to: "/superadmin/notificaciones", contador: notif.unreadCount, hayNoLeidas: notif.hayNoLeidas }}
      >
        <div className="grid min-w-0 gap-4">
          <ImpersonacionBanner apiBaseUrl={apiBaseUrl} token={session.token} />
          <StepUpDialog />
          {children({ apiBaseUrl, token: session.token, staffFullName: session.fullName, staffEmail: session.email })}
        </div>
      </VerticalShell>
    </>
  );
}
