// Conecta el <VerticalShell> de @atiende/ui (que no hace fetch) con las piezas de
// apps/web que si lo hacen: el aviso de notificaciones sin leer (useNotifications) y la
// disponibilidad del chat "Pregúntale a tus datos". Campana, chat y fecha ya NO van en el
// encabezado: son pildoras del pie del Sidebar (y seccion "Cuenta" de la hoja "Mas" movil). Cada vertical migrada monta este componente en
// lugar de armar a mano el Sidebar, el MobileHeader y el BottomNav.
import { Suspense, useCallback, useRef, useState } from "react";
import { Bell, CreditCard, MessageCircle, ShieldCheck } from "@atiende/ui/iconos";
import { useT, VerticalShell } from "@atiende/ui";
import type { CampanaMovilProps, CentroNotificacionItem, SidebarPiePildora, VerticalShellProps } from "@atiende/ui";
import { listarNotificaciones, marcarLeida, marcarTodasLeidas } from "../lib/notificaciones-client.ts";
import type { NotificacionFila } from "../lib/notificaciones-client.ts";
import { accionDeEnlace, formatoRelativo, iconoCategoria, ordenarNotificaciones } from "../lib/notificaciones-presentacion.ts";
import { anunciarCambioNotificaciones, useNotifications } from "../lib/useNotifications.ts";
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

const RECIENTES = 8;

/** El panel de la campana: las recientes se leen al abrirlo, no en cada pantalla. Leer una es optimista; si el servidor falla, se vuelve a leer la lista. */
function useCentroNotificaciones(apiBaseUrl: string, token: string): NonNullable<CampanaMovilProps["centro"]> {
  const [filas, setFilas] = useState<readonly NotificacionFila[]>([]);
  const [estado, setEstado] = useState<"cargando" | "error" | "listo">("cargando");
  const carga = useRef(0);
  const cargar = useCallback(async () => {
    const mia = ++carga.current;
    setEstado((e) => (e === "listo" ? e : "cargando"));
    try {
      const r = await listarNotificaciones(fetch, apiBaseUrl, token, { soloNoLeidas: false, categoria: null, limit: RECIENTES });
      if (mia !== carga.current) return;
      setFilas(r.notificaciones);
      setEstado("listo");
      anunciarCambioNotificaciones({ unreadCount: r.unreadCount, origen: "pagina" });
    } catch {
      if (mia === carga.current) setEstado("error");
    }
  }, [apiBaseUrl, token]);
  const leer = async (hacer: () => Promise<number>, marcar: (n: NotificacionFila) => boolean) => {
    const ahora = new Date().toISOString();
    setFilas((f) => f.map((n) => (n.readAt === null && marcar(n) ? { ...n, readAt: ahora } : n)));
    try {
      anunciarCambioNotificaciones({ unreadCount: await hacer(), origen: "pagina" });
    } catch {
      void cargar();
    }
  };
  return {
    estado,
    items: ordenarNotificaciones(filas).map((n): CentroNotificacionItem => ({
      id: n.id,
      titulo: n.titulo,
      cuerpo: n.cuerpo,
      cuando: formatoRelativo(n.createdAt),
      severidad: n.severidad,
      sinLeer: n.readAt === null,
      enlace: n.enlace,
      icono: iconoCategoria(n.categoria),
      ...(n.enlace ? { accion: accionDeEnlace(n.enlace) } : {}),
    })),
    onAbrir: () => void cargar(),
    onReintentar: () => void cargar(),
    onLeer: (id) => void leer(() => marcarLeida(fetch, apiBaseUrl, token, id), (n) => n.id === id),
    onMarcarTodas: () => void leer(async () => (await marcarTodasLeidas(fetch, apiBaseUrl, token), 0), () => true),
  };
}

export function VerticalShellConectado({ apiBaseUrl, token, notificacionesHref, chat: chatProp, copilotoHref, ocultarChat = false, children, ...shell }: VerticalShellConectadoProps) {
  const notif = useNotifications(apiBaseUrl, token);
  const centro = useCentroNotificaciones(apiBaseUrl, token);
  const t = useT(nav);
  const chat = ocultarChat ? undefined : chatProp;
  // Pildora "Pregúntale a tus datos" del pie del Sidebar (gemela de la de Likida): abre el panel real (o la pagina del Copiloto) y solo existe cuando el servidor confirma que el asistente esta activo (nunca una pildora "Pronto").
  const chatDisponible = useChatDatosDisponible(chat);
  const [chatAbierto, setChatAbierto] = useState(false);
  // PL-21: destino de "Seguridad de la cuenta" en el pie del Sidebar (y en la hoja "Mas" del movil, seccion "Cuenta").
  // Si el shell ya lo trae como item de navegacion no se duplica.
  const seguridadHref = seguridadHrefDe(notificacionesHref);
  const enNavegacion = (ruta: string | undefined) => shell.sections.some((sec) => sec.items.some((item) => item.to === ruta));
  const administra = shell.user?.rol === "owner" || shell.user?.rol === "admin";
  const pie: SidebarPiePildora[] = [
    ...(shell.sidebarPie ?? []),
    // La campana del encabezado se quito: las notificaciones (y su punto de "sin leer") viven aqui, en escritorio y en "Mas" > "Cuenta".
    { label: t("nav.notificaciones"), to: notificacionesHref, icon: Bell, indicador: notif.hayNoLeidas, contador: notif.unreadCount },
    // El plan y la facturación los lleva el dueño (o quien administra).
    ...(administra ? [{ label: t("nav.planYUso"), to: planHrefDe(notificacionesHref), icon: CreditCard }] : []),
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
        notificaciones={{ to: notificacionesHref, contador: notif.unreadCount, hayNoLeidas: notif.hayNoLeidas, centro }}
        preguntarHref={chat && chatDisponible && copilotoHref ? copilotoHref : undefined}
      >
        {/* PL-16: aviso de fin de prueba / tope de mensajes del plan. Solo a quien administra: el servidor no le da el plan a los demás. */}
        {administra ? <BannerPlan apiBaseUrl={apiBaseUrl} token={token} planHref={planHrefDe(notificacionesHref)} /> : null}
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
