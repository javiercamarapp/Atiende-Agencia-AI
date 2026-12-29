// Acciones rapidas del riel (rediseño estilo Skipper, 14-dic-2026). Solo destinos que ya existen y que el rol puede abrir: con el panel
// movil de operacion encendido (OPERACION_PANEL_ACTIVO + `pedidos.capturar`) son Nuevo pedido, Cola y Turno; sin el, Pedidos y En vivo.
// El cierre del dia solo para owner/admin (el servidor exige el mismo umbral). Nunca una accion sin pantalla real detras.
import { CalendarCheck, ClipboardList, Gauge, Inbox, Layers, LineChart, MessageSquare, PlusCircle, Radio, Truck } from "@atiende/ui/iconos";
import { traductorActivo, type AccionRiel } from "@atiende/ui";
import { nav } from "@atiende/ui/i18n/nav";

const t = traductorActivo(nav);

export function accionesRapidas(orgSlug: string, o: { readonly operacion: boolean; readonly gestion: boolean }): AccionRiel[] {
  const base = `/restaurantes/${orgSlug}`;
  const acciones: AccionRiel[] = o.operacion
    ? [
        { id: "nuevo", titulo: t("nav.nuevoPedido"), icono: PlusCircle, to: `${base}/operacion/nuevo` },
        { id: "cola", titulo: t("nav.cola"), icono: Inbox, to: `${base}/operacion` },
        { id: "turno", titulo: t("nav.turno"), icono: Gauge, to: `${base}/operacion/turno` },
      ]
    : [
        { id: "pedidos", titulo: t("nav.pedidos"), icono: ClipboardList, to: `${base}/pedidos` },
        { id: "en-vivo", titulo: t("nav.enVivo"), icono: Radio, to: `${base}/en-vivo` },
      ];
  if (o.gestion) acciones.push({ id: "cierre", titulo: t("nav.cierreDelDia"), icono: CalendarCheck, to: `${base}/cierres` });
  return acciones;
}

/** Los cuatro accesos grandes del cajón «Más»: lo que cada quien abre a diario. Quien ve ventas revisa el negocio; el mostrador mueve pedidos. */
export function accesosDelCajon(orgSlug: string, o: { readonly operacion: boolean; readonly gestion: boolean; readonly ventas: boolean }): AccionRiel[] {
  const base = `/restaurantes/${orgSlug}`;
  const conversaciones: AccionRiel = { id: "conversaciones", titulo: t("nav.conversaciones"), icono: MessageSquare, to: `${base}/conversaciones` };
  if (o.ventas)
    return [
      { id: "grupo", titulo: t("nav.todasSucursales"), icono: Layers, to: `${base}/general` },
      { id: "estadisticas", titulo: t("nav.estadisticas"), icono: LineChart, to: `${base}/cfo` },
      conversaciones,
      ...(o.gestion ? [{ id: "cierre", titulo: t("nav.cierreDelDia"), icono: CalendarCheck, to: `${base}/cierres` }] : []),
    ];
  return [
    ...(o.operacion
      ? [
          { id: "nuevo", titulo: t("nav.nuevoPedido"), icono: PlusCircle, to: `${base}/operacion/nuevo` },
          { id: "cola", titulo: t("nav.cola"), icono: Inbox, to: `${base}/operacion` },
          { id: "viajes", titulo: t("nav.viajes"), icono: Truck, to: `${base}/operacion/viajes` },
        ]
      : [{ id: "en-vivo", titulo: t("nav.enVivo"), icono: Radio, to: `${base}/en-vivo` }]),
    conversaciones,
  ];
}
