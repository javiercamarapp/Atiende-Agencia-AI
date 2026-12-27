// Conecta el <VerticalShell> de @atiende/ui (que no hace fetch) con las piezas de
// apps/web que si lo hacen: el aviso de notificaciones sin leer (useNotifications) y la
// disponibilidad del chat "Pregúntale a tus datos". Campana, chat y fecha ya NO van en el
// encabezado: son pildoras del pie del Sidebar (y seccion "Cuenta" de la hoja "Mas" movil). Cada vertical migrada monta este componente en
// lugar de armar a mano el Sidebar, el MobileHeader y el BottomNav.
import { Suspense, useState } from "react";
import { Bell, CreditCard, MessageCircle, ShieldCheck } from "lucide-react";
import { useT, VerticalShell } from "@atiende/ui";
import type { SidebarPiePildora, VerticalShellProps } from "@atiende/ui";
import { useNotifications } from "../lib/useNotifications.ts";
import { useChatDatosDisponible } from "./chat-datos-disponible.ts";
import { BannerPlan } from "./BannerPlan.tsx";
import { cargaPerezosa } from "../lib/carga-perezosa.tsx";
import type { ChatDatosConexion } from "./PanelChateaConTusDatos.tsx";
import { nav } from "@atiende/ui/i18n/nav";

// Se abre con un clic: no viaja con el marco de cada pantalla.
const PanelChateaConTusDatos = cargaPerezosa(() => import("./PanelChateaConTusDatos.tsx"), "PanelChateaConTusDatos");

export type VerticalShellConectadoProps = VerticalShellProps & {
  readonly apiBaseUrl: string;
  readonly token: string;
  /** Pagina de notificaciones de la consola (`/<vertical>/<orgSlug>/notificaciones`): destino de la pildora "Notificaciones" del pie. */
  readonly notificacionesHref: string;
  /** Conexion real al chat de la vertical (solo restaurantes por ahora); sin ella el boton dice "Pronto". */
  readonly chat?: ChatDatosConexion;
  /** Ruta de la pagina del Copiloto (CHAT-08): la pildora "Pregúntale a tus datos" del pie pasa a ser un enlace a ella. */
  readonly copilotoHref?: string;
  /** Rol sin acceso al Copiloto: no se ofrece la pildora (el servidor igual responde 403). */
  readonly ocultarChat?: boolean;
};

/** `/<vertical>/<orgSlug>/notificaciones` -> `/<vertical>/<orgSlug>/plan` (la pantalla Plan y uso vive junto a las notificaciones). */
export function planHrefDe(notificacionesHref: string): string {
  return notificacionesHref.replace(/\/notificaciones\/?$/, "/plan");
}

/** `/<vertical>/<orgSlug>/notificaciones` -> `/<vertical>/<orgSlug>/seguridad` (Seguridad de la cuenta, PL-21). */
export function seguridadHrefDe(notificacionesHref: string): string {
  return notificacionesHref.replace(/\/notificaciones\/?$/, "/seguridad");
}

export function VerticalShellConectado({ apiBaseUrl, token, notificacionesHref, chat: chatProp, copilotoHref, ocultarChat = false, children, ...shell }: VerticalShellConectadoProps) {
  const notif = useNotifications(apiBaseUrl, token);
  const t = useT(nav);
  const chat = ocultarChat ? undefined : chatProp;
  // Pildora "Pregúntale a tus datos" del pie del Sidebar (gemela de la de Likida): abre el panel real (o la pagina del Copiloto) y solo existe cuando el servidor confirma que el asistente esta activo (nunca una pildora "Pronto").
  const chatDisponible = useChatDatosDisponible(chat);
  const [chatAbierto, setChatAbierto] = useState(false);
  // PL-21: destino de "Seguridad de la cuenta" en el pie del Sidebar (y en la hoja "Mas" del movil, seccion "Cuenta").
  // Si el shell ya lo trae como item de navegacion no se duplica.
  const seguridadHref = seguridadHrefDe(notificacionesHref);
  const enNavegacion = (ruta: string | undefined) => shell.sections.some((sec) => sec.items.some((item) => item.to === ruta));
  const pie: SidebarPiePildora[] = [
    ...(shell.sidebarPie ?? []),
    // La campana del encabezado se quito: las notificaciones (y su punto de "sin leer") viven aqui, en escritorio y en "Mas" > "Cuenta".
    { label: t("nav.notificaciones"), to: notificacionesHref, icon: Bell, indicador: notif.hayNoLeidas, contador: notif.unreadCount },
    // El plan y la facturación los lleva el dueño (o quien administra).
    ...(shell.user?.rol === "owner" || shell.user?.rol === "admin" ? [{ label: t("nav.planYUso"), to: planHrefDe(notificacionesHref), icon: CreditCard }] : []),
    ...(enNavegacion(seguridadHref) ? [] : [{ label: t("nav.seguridadCuenta"), to: seguridadHref, icon: ShieldCheck }]),
    ...(chat && chatDisponible && !enNavegacion(copilotoHref) ? [copilotoHref ? { label: t("nav.preguntaleATusDatos"), to: copilotoHref, icon: MessageCircle } : { label: t("nav.preguntaleATusDatos"), onClick: () => setChatAbierto(true), icon: MessageCircle }] : []),
  ];
  return (
    <>
      <VerticalShell
        {...shell}
        sidebarPie={pie}
        // (decision de Omar 7-nov-2026): campana con contador en la cabecera movil y «Preguntar» como destino fijo de la barra
        // inferior, solo para roles con chat de datos y con el asistente confirmado por el servidor. Sin la bandera existen ocultos.
        notificaciones={{ to: notificacionesHref, contador: notif.unreadCount, hayNoLeidas: notif.hayNoLeidas }}
        preguntarHref={chat && chatDisponible && copilotoHref ? copilotoHref : undefined}
      >
        {/* PL-16: aviso de fin de prueba / tope de mensajes del plan. */}
        <BannerPlan apiBaseUrl={apiBaseUrl} token={token} planHref={planHrefDe(notificacionesHref)} />
        {children}
      </VerticalShell>
      {chatAbierto && chat && (
        <Suspense fallback={null}>
          <PanelChateaConTusDatos onClose={() => setChatAbierto(false)} chat={chat} />
        </Suspense>
      )}
    </>
  );
}
