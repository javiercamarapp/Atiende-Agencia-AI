// Shell del back office de plataforma. PR-10 del plan de diseno-ux (DS v2): igual que las
// verticales (restaurantes, hoteles, rentas, despachos, licitaciones) el chrome -- Sidebar,
// MobileHeader + menu de cuenta, BottomNav con "Mas", cabecera de escritorio y UN solo <main>
// con "Saltar al contenido" -- vive en `VerticalShell` de @atiende/ui. Lo propio de la
// plataforma se queda aqui: la sesion del superadmin (`atiende.superadmin.session`, sin
// organizacion ni sucursal activa: el superadmin ve TODAS a la vez), el mapa de navegacion,
// el banner de impersonacion y el dialogo de step-up. Las notificaciones se abren con la pildora "Notificaciones" del pie.
// El shell es un LAYOUT: App.tsx lo monta una sola vez para todas las rutas /superadmin/*.
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Bell, LayoutGrid } from "lucide-react";
import { limpiarProgresoGuia, useT, vaciarGuardadoGuia, VerticalShell, VerticalShellEstado } from "@atiende/ui";
import type { BottomNavItem, SidebarPiePildora, SidebarSection, Traductor } from "@atiende/ui";
import { logout } from "../lib/auth-client.ts";
import { servidorProgresoGuia } from "../lib/guia-progreso.ts";
import { useNotifications } from "../lib/useNotifications.ts";
import { clearSuperadminSession, readPersistedSuperadminSession } from "./lib/auth-client.ts";
import type { LoginSession } from "./lib/auth-client.ts";
import { ImpersonacionBanner } from "./components/ImpersonacionBanner.tsx";
import { StepUpDialog } from "./components/StepUpDialog.tsx";
import { MOVIL_SUPERADMIN, PIE_SUPERADMIN, RESUMEN, SECCIONES } from "./rutas.ts";
import { CLAVE_SECCION_SUPERADMIN, claveRutaSuperadmin } from "./rutas-i18n.ts";
import { limpiarStepUp } from "./lib/stepup.ts";
import { GuiaDiferida } from "../components/GuiaDiferida.tsx";
import { nav } from "@atiende/ui/i18n/nav";
import { shell } from "@atiende/ui/i18n/shell";
import { consola } from "@atiende/ui/i18n/consola";

/** ds3 «Guía» de la consola: clave local de la plataforma y nombre de la marca (no se traduce). */
const ORG_PLATAFORMA = "plataforma";
const MARCA_PLATAFORMA = "Atiende";
const cargarGuiaSuperadmin = () => import("./guia-superadmin.ts").then((m) => ({ contenido: m.GUIA_SUPERADMIN, esenciales: m.ESENCIALES_SUPERADMIN }));

export interface SuperAdminShellProps {
  readonly apiBaseUrl: string;
  readonly onRequireLogin: () => void;
  readonly children: (ctx: { readonly apiBaseUrl: string; readonly token: string; readonly staffFullName?: string; readonly staffEmail?: string }) => ReactNode;
}

// Resumen arriba (raiz, sin cabecera) + las secciones de Likida con paginas reales (rutas.ts, fuente unica).
// i18n ES/EN: rutas.ts guarda el nombre canonico en espanol; rutas-i18n.ts le asocia su clave y aqui se pinta `t(clave)`.
const etiqueta = (t: Traductor, r: { readonly to: string; readonly label: string }) => {
  const clave = claveRutaSuperadmin(r.to, r.label);
  return clave ? t(clave) : r.label;
};

export function construirSecciones(t: Traductor): SidebarSection[] {
  return [
    { title: t("nav.resumen"), siempreAbierto: true, items: [{ ...RESUMEN, label: etiqueta(t, RESUMEN) }] },
    ...SECCIONES.map((s) => {
      const clave = CLAVE_SECCION_SUPERADMIN[s.title];
      return { title: clave ? t(clave) : s.title, items: s.items.map((i) => ({ ...i, label: etiqueta(t, i) })) };
    }),
  ];
}

const construirPie = (t: Traductor): SidebarPiePildora[] => PIE_SUPERADMIN.map((p) => ({ ...p, label: etiqueta(t, p) }));

/** Barra inferior móvil: los 4 destinos de uso diario; el 5.º lugar es "Más" (lo agrega `VerticalShell`) y lista TODAS las secciones. */
const construirMovil = (t: Traductor): BottomNavItem[] => MOVIL_SUPERADMIN.map((i) => ({ ...i, label: etiqueta(t, i) }));

export function SuperAdminShell({ apiBaseUrl, onRequireLogin, children }: SuperAdminShellProps) {
  const [session, setSession] = useState<LoginSession | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [resuelto, setResuelto] = useState(false);
  const t = useT(nav, shell, consola);
  const SECTIONS = useMemo(() => construirSecciones(t), [t]);
  const PIE_BASE = useMemo(() => construirPie(t), [t]);
  const MOBILE_ITEMS = useMemo(() => construirMovil(t), [t]);
  useEffect(() => {
    const s = readPersistedSuperadminSession(window.localStorage);
    setSession(s);
    setResuelto(true);
    if (!s) onRequireLogin();
  }, [onRequireLogin]);

  async function handleLogout() {
    if (!session) return;
    setLoggingOut(true);
    // ds3 «Guía»: lo pendiente del progreso sale ANTES de revocar la sesion.
    vaciarGuardadoGuia();
    try {
      await logout(fetch, apiBaseUrl, session.refreshToken);
    } finally {
      limpiarStepUp();
      limpiarProgresoGuia(window.localStorage);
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
  // ds3 «Guía»: puente del progreso con el servidor, memorizado (igual que VerticalShellConectado) para no recrearlo en cada render.
  const servidorGuia = useMemo(() => (session ? servidorProgresoGuia(fetch, apiBaseUrl, session.token, "superadmin", null) : null), [apiBaseUrl, session]);

  if (!resuelto) return <VerticalShellEstado estado="cargando" mensaje={t("shell.cargando")} />;
  if (!session) return null; // onRequireLogin ya disparó la redirección

  const rotuloRol = loggingOut ? t("shell.saliendo") : t("consola.superadmin");
  const user = { email: session.email, rol: rotuloRol, nombre: session.fullName, rolEtiqueta: rotuloRol };
  // La campana del encabezado se quito: la pildora "Notificaciones" del pie (escritorio y "Mas" > "Cuenta" en movil) lleva el punto de sin leer.
  const pie: SidebarPiePildora[] = [
    ...PIE_BASE,
    { label: t("nav.notificaciones"), to: "/superadmin/notificaciones", icon: Bell, indicador: notif.hayNoLeidas },
  ];

  return (
    <>
      <VerticalShell
        vertical="superadmin"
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
      {/* ds3 «Guía»: el recorrido sale del mismo menu (SECTIONS); el progreso se guarda por persona con la pista «superadmin». */}
      {/* Sin `rolEtiqueta`: la guía pone «Superadmin» desde su diccionario ES/EN. Contenido y componente se cargan solo con ds3. */}
      <GuiaDiferida
        sections={SECTIONS}
        base="/superadmin"
        pista="superadmin"
        persona={session.email}
        organizacion={ORG_PLATAFORMA}
        organizacionNombre={MARCA_PLATAFORMA}
        cargar={cargarGuiaSuperadmin}
        servidor={servidorGuia}
      />
    </>
  );
}
