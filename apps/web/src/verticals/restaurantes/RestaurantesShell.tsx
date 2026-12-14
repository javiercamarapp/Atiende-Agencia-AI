// Shell del back-office CORE de restaurantes (landing post-login) — resuelve sesión +
// propertyId UNA vez y le da a todas las páginas (Panel de KPIs, Productos, Sucursales,
// Pedidos, Historial, Clientes, ...) la misma navegación.
//
// PR-5 del plan de diseño-ux (R-22): restaurantes, primer cliente PM, migra al shell
// único. La sesión (lectura persistida, SESSION_EXPIRED_EVENT, sucursales, sucursal
// activa, rol, logout) vive en `useVerticalSession` y el chrome (Sidebar, MobileHeader +
// menú de cuenta, BottomNav con "Más", cabecera de escritorio, <main>) en
// `VerticalShell` de @atiende/ui; este archivo solo aporta lo propio de restaurantes:
// el adaptador de sesión, el mapa de navegación, la redirección del repartidor, el chat
// con datos y el contexto que reciben las páginas.
import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import {
  Bike,
  BellRing,
  Building2,
  CalendarCheck,
  CalendarClock,
  ClipboardCheck,
  ClipboardList,
  ClipboardPaste,
  History,
  Clock,
  Gauge,
  Inbox,
  LayoutDashboard,
  LineChart,
  ListPlus,
  Lock,
  Megaphone,
  MessageSquare,
  MessageCircle,
  Mic,
  PlusCircle,
  Receipt,
  Radio,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Store,
  Tag,
  Truck,
  UserCog,
  Users,
  UtensilsCrossed,
  Activity,
  LayoutGrid,
  ListChecks,
} from "lucide-react";
import { MarcaNegocio, SelectorSucursal, useAmbitoVertical, useT, VarianteEstadoVacioProvider, VerticalShellEstado } from "@atiende/ui";
import type { BottomNavItem, SidebarSection, Traductor } from "@atiende/ui";
import { VerticalShellConectado } from "../../components/VerticalShellConectado.tsx";
import type { ChatDatosConexion } from "../../components/PanelChateaConTusDatos.tsx";
import { clearSession, decideLandingPath, logout, readPersistedSession } from "../../lib/auth-client.ts";
import { etiquetaRol } from "../../lib/roles.ts";
import { OPERACION_PANEL_ACTIVO } from "./lib/operacion-flag.ts";
import { puedeEn } from "./lib/permisos.ts";
import { useVerticalSession } from "../../lib/useVerticalSession.ts";
import type { VerticalSessionAdapter } from "../../lib/useVerticalSession.ts";
import { useDocumentTitle } from "../../shell/use-document-title.ts";
import { fetchBranches, resolveActivePropertyId } from "./dashboard-client.ts";
import type { BranchOption } from "./dashboard-client.ts";
import { SUGERENCIAS_RESTAURANTES, ejecutarConsultaDirecta, fetchDataChatDisponible, preguntarDatos } from "./data-chat-client.ts";
import { persistPropertyId, readPersistedPropertyId } from "./lib/property-selection.ts";
import { BannerAgregados } from "./components/operacion/BannerAgregados.tsx";
import { nav } from "@atiende/ui/i18n/nav";
import { shell } from "@atiende/ui/i18n/shell";
import { consola } from "@atiende/ui/i18n/consola";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";
import { accionesRapidas } from "./acciones-rapidas.ts";
import { useMedidorCocina } from "./components/envivo/useMedidorCocina.ts";
import { buscarGlobal } from "./mapas-client.ts";
import { etiquetaEstado } from "./lib/en-vivo-presentacion.ts";

/** Adaptador de sesión de restaurantes. DEBE ser una constante de módulo (el hook lo usa como dependencia de sus efectos). */
const RESTAURANTES_SESSION: VerticalSessionAdapter<BranchOption> = {
  vertical: "restaurantes",
  readSession: readPersistedSession,
  clearSession,
  logout,
  fetchBranches,
  readPropertyId: readPersistedPropertyId,
  persistPropertyId,
  resolveActivePropertyId,
};

export interface RestaurantesShellContext {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  readonly orgSlug: string;
  /** Rol de la vertical del staff en ESTA organización (owner/admin/staff/repartidor,
   * ver domain-restaurantes/src/roles.ts) — Fase 14, mismo criterio ya usado por
   * DespachosShell.tsx/LicitacionesShell.tsx: cosmético, para ocultar en el nav/UI
   * acciones que el servidor rechazaría igual (STAFF_INVITE_ROLES en admin-staff.ts
   * es SIEMPRE el enforcement real). */
  readonly role: string;
  /** Nombre/correo reales del staff en sesión, para el saludo de la landing
   * (`saludoConNombre`, ver Dashboard.tsx) — antes este contexto no exponía nada de
   * `session` más allá de `token`. `staffFullName` puede venir ausente (ver el
   * comentario de `LoginSession.fullName` en auth-client.ts), `saludoConNombre` ya
   * cae a `staffEmail` en ese caso. */
  readonly staffFullName: string | undefined;
  readonly staffEmail: string;
  /** Nombre de la sucursal activa (encabezado del chat de prueba y de la vista previa de voz). Opcional: los contextos de prueba pueden omitirlo. */
  readonly nombreSucursal?: string;
}

export interface RestaurantesShellProps {
  readonly apiBaseUrl: string;
  readonly orgSlug: string;
  readonly onRequireLogin: () => void;
  readonly children: (ctx: RestaurantesShellContext) => ReactNode;
}

/** Fase 14 — mismo `STAFF_INVITE_ROLES` que `domain-restaurantes/src/roles.ts`
 * (duplicado aquí a propósito, ver el comentario de `StaffVerticalRole` en
 * lib/staff-client.ts): solo oculta el link "Staff" del nav para quien el servidor
 * rechazaría de todas formas (403 en admin-staff.ts) — nunca la única barrera. */
const STAFF_NAV_ROLES: ReadonlySet<string> = new Set(["owner", "admin"]);

/** Roles con acceso al Copiloto = `MANAGER_ROLES` de domain-restaurantes/src/roles.ts (duplicado aquí a propósito, igual que
 * STAFF_NAV_ROLES): solo oculta la entrada del Sidebar, la pildora y el botón a quien el servidor rechazaría con 403
 * (admin-data-chat.ts); nunca es la única barrera. Un repartidor ya es redirigido a `/repartidor` antes de pintar el nav. */
const COPILOTO_ROLES: ReadonlySet<string> = new Set(["owner", "admin", "staff"]);

// Rediseño estilo Skipper (14-dic-2026): seis grupos de la barra superior (Inicio, Operación, Menú y clientes, Números, Agentes,
// Ajustes), cada uno de 7 destinos o menos. Mismas rutas y mismos filtros de rol que antes: ningún enlace nuevo salvo En vivo y
// Horarios (pantallas nuevas con backend real); solo se reagrupan. Agentes y los de gestión siguen detrás de STAFF_NAV_ROLES.
export function buildSections(t: Traductor, orgSlug: string, canSeeStaff: boolean, canSeeCopiloto: boolean, canSeePromociones = true, canSeeCfo = false, canSeeOperacion = false, canSeeAgregados = false): SidebarSection[] {
  const base = `/restaurantes/${orgSlug}`;
  const sections: SidebarSection[] = [
    {
      title: t("nav.inicio"),
      siempreAbierto: true,
      items: [
        { to: base, label: t("nav.resumen"), icon: LayoutDashboard, end: true },
        // En vivo: pedidos abiertos y repartidores en el mapa (lecturas de MANAGER_ROLES, igual que el servidor).
        { to: `${base}/en-vivo`, label: t("nav.enVivo"), icon: Radio },
        // Resumen general: todas las sucursales en una vista (mismo permiso que el CFO, `cfo.ver`: dueño/admin; el API responde 403 a los demás).
        ...(canSeeCfo ? [{ to: `${base}/general`, label: t("nav.resumenGeneral"), icon: Building2 }] : []),
        // CHAT-08: el Copiloto ("Pregúntale a tus datos").
        ...(canSeeCopiloto ? [{ to: `${base}/copiloto`, label: t("nav.copiloto"), icon: Sparkles }] : []),
      ],
    },
    {
      title: t("nav.operacion"),
      items: [
        { to: `${base}/pedidos`, label: t("nav.pedidos"), icon: ClipboardList },
        // Reparto fase 1 (migracion 119): repartidores externos, tiempos y vigilancia del agente (lee el equipo; cambia owner/admin, como el servidor).
        { to: `${base}/reparto`, label: t("nav.reparto"), icon: Bike },
        // Agregados por validar (099): lo que un cliente pide agregar a un pedido ya enviado (`pedidos.agregados`).
        ...(canSeeAgregados ? [{ to: `${base}/operacion/agregados`, label: t("nav.agregados"), icon: ListPlus }] : []),
        // Panel movil del operador (cola, captura, viajes, turno): solo con el interruptor encendido y `pedidos.capturar`.
        ...(canSeeOperacion
          ? [
              { to: `${base}/operacion`, label: t("nav.cola"), icon: Inbox, end: true },
              { to: `${base}/operacion/nuevo`, label: t("nav.nuevoPedido"), icon: PlusCircle },
              { to: `${base}/operacion/viajes`, label: t("nav.viajes"), icon: Truck },
              { to: `${base}/operacion/turno`, label: t("nav.turno"), icon: Gauge },
            ]
          : []),
        // R-21: bandeja de conversaciones (WhatsApp y llamadas) con toma por una persona, y turnos de personal.
        { to: `${base}/conversaciones`, label: t("nav.conversaciones"), icon: MessageSquare },
        // Captura asistida de SoftRestaurant (MANAGER_ROLES, igual que el servidor).
        { to: `${base}/comandas-pos`, label: t("nav.comandasPos"), icon: ClipboardPaste },
        { to: `${base}/turnos`, label: t("nav.turnos"), icon: Clock },
        // R-16: "Mis avisos" para quien no ve Ajustes (el staff de piso); owner/admin lo tienen en Ajustes.
        ...(canSeeStaff ? [] : [{ to: `${base}/avisos`, label: t("nav.avisos"), icon: BellRing }]),
        // N8 (117): el staff de piso decide agotados y avisos de retraso de su sucursal (owner/admin lo tienen en Agentes).
        ...(canSeeStaff ? [] : [{ to: `${base}/agentes/automatizaciones`, label: t("nav.automatizaciones"), icon: Sparkles }]),
      ],
    },
    {
      title: t("nav.menuYClientes"),
      items: [
        { to: `${base}/productos`, label: t("nav.productos"), icon: UtensilsCrossed },
        // PL-23: las promociones son de owner/admin (el servidor las rechaza con 403 para staff).
        ...(canSeePromociones ? [{ to: `${base}/promociones`, label: t("nav.promociones"), icon: Tag }] : []),
        { to: `${base}/clientes`, label: t("nav.clientes"), icon: Users },
        // Paginas ops (migracion 116): matriz producto x sucursal; la edicion es de owner/admin y el staff general la lee.
        { to: `${base}/menu/disponibilidad`, label: t("nav.disponibilidad"), icon: LayoutGrid },
        // Autopiloto 2: campañas de reactivación (solo owner/admin: el servidor exige el mismo umbral).
        ...(canSeeStaff ? [{ to: `${base}/campanas`, label: t("nav.campanas"), icon: Megaphone }] : []),
      ],
    },
    {
      title: t("nav.numeros"),
      items: [
        // CFO-07: tablero financiero (solo owner/admin, `cfo.ver`).
        ...(canSeeCfo ? [{ to: `${base}/cfo`, label: t("nav.cfo"), icon: LineChart }] : []),
        // N4 (117): cobros por metodo y conciliacion contra cierre, SoftRestaurant y plataformas (`cfo.ver`, igual que el servidor).
        ...(canSeeCfo ? [{ to: `${base}/finanzas/cobros`, label: t("nav.cobros"), icon: Receipt }] : []),
        // R-42: cierre del día y resumen semanal (solo owner/admin).
        ...(canSeeStaff ? [{ to: `${base}/cierres`, label: t("nav.cierreDelDia"), icon: CalendarCheck }] : []),
        { to: `${base}/historial`, label: t("nav.historial"), icon: History },
        // FASE 3: bitácora de auditoría, lectura SOLO owner/admin (mismo mandato que el servidor).
        ...(canSeeStaff ? [{ to: `${base}/auditoria`, label: t("nav.auditoria"), icon: ClipboardCheck }] : []),
        // Paginas ops (migracion 116): indicadores de operacion y solicitudes (owner/admin, igual que el servidor).
        ...(canSeeStaff
          ? [
              { to: `${base}/reportes/operacion`, label: t("nav.indicadoresOperacion"), icon: Activity },
              { to: `${base}/reportes/solicitudes`, label: t("nav.solicitudes"), icon: ListChecks },
            ]
          : []),
      ],
    },
  ];
  if (canSeeStaff) {
    // Agente de voz y de WhatsApp: configuración de gestión (owner/admin).
    sections.push({
      title: t("nav.agentes"),
      items: [
        { to: `${base}/agente-whatsapp`, label: t("nav.agenteWhatsapp"), icon: MessageCircle },
        { to: `${base}/agente-voz`, label: t("nav.agenteVoz"), icon: Mic },
        { to: `${base}/agente-ajustes`, label: t("nav.ajustesAgente"), icon: SlidersHorizontal },
        // N8 (117): propuestas del agente que una persona aprueba o rechaza.
        { to: `${base}/agentes/automatizaciones`, label: t("nav.automatizaciones"), icon: Sparkles },
      ],
    });
  }
  sections.push({
    title: t("nav.ajustes"),
    items: [
      { to: `${base}/sucursales`, label: t("nav.sucursales"), icon: Store },
      // Horario semanal y puentes (política de sucursal: owner/admin, igual que el servidor en admin-modelo-pm.ts).
      ...(canSeeStaff
        ? [
            { to: `${base}/horarios`, label: t("nav.horarios"), icon: CalendarClock },
            { to: `${base}/configuracion`, label: t("nav.configuracion"), icon: Settings },
            { to: `${base}/staff`, label: t("nav.staff"), icon: UserCog },
            // R-16: avisos por persona y tiempo de gracia de la entrega tardía por sucursal.
            { to: `${base}/avisos`, label: t("nav.avisos"), icon: BellRing },
            // PM PR-9 -- solicitudes ARCO y privacidad (owner/admin); PL-13 -- privacidad de TODA la organización.
            { to: `${base}/privacidad`, label: t("nav.privacidad"), icon: Lock },
            { to: `${base}/privacidad-organizacion`, label: t("nav.privacidadOrganizacion"), icon: ShieldCheck },
          ]
        : []),
    ],
  });
  return sections;
}

/** Barra inferior móvil: los 4 destinos operativos de cada día; el 5.º lugar es "Más" (lo agrega `VerticalShell`) y lista TODAS
 * las secciones, así Clientes, Conversaciones, Turnos, Promociones, Sucursales y las de gestión también se alcanzan en móvil
 * (antes eran 5 destinos fijos y el resto no tenía acceso móvil). Ningún ítem nuevo: los 4 ya existen en `buildSections`. */
function buildMobileItems(t: Traductor, orgSlug: string): BottomNavItem[] {
  const base = `/restaurantes/${orgSlug}`;
  return [
    { to: base, label: t("nav.resumen"), icon: LayoutDashboard, end: true },
    { to: `${base}/pedidos`, label: t("nav.pedidos"), icon: ClipboardList },
    { to: `${base}/historial`, label: t("nav.historial"), icon: History },
    { to: `${base}/productos`, label: t("nav.productos"), icon: UtensilsCrossed },
  ];
}

export function RestaurantesShell({ apiBaseUrl, orgSlug, onRequireLogin, children }: RestaurantesShellProps) {
  // Título de pestaña por vertical/organización (ver use-document-title.ts). El hook va ANTES de los returns condicionales.
  const t = useT(nav, shell, consola, restaurantesEnVivo);
  useDocumentTitle(t("consola.vertical.restaurantes"), orgSlug);
  // Ambito visual del repo suelto (UNI-R0b): tokens, botones en pildora y overlays; el sidebar conserva su paleta.
  useAmbitoVertical("restaurantes");
  const s = useVerticalSession({ adapter: RESTAURANTES_SESSION, apiBaseUrl, orgSlug, onRequireLogin });
  // Medidor de carga de cocina del riel (114): solo roles con lectura de mapas y con la sesion lista; sin dato real no se dibuja.
  const medidor = useMedidorCocina(
    s.fase === "listo" && s.session && COPILOTO_ROLES.has(s.role)
      ? { apiBaseUrl, token: s.session.token, propertyId: s.propertyId, to: `/restaurantes/${orgSlug}/pedidos` }
      : null,
  );

  if (s.fase === "resolviendo") return <VerticalShellEstado estado="cargando" mensaje={t("shell.cargando")} />;
  if (s.fase === "sin-sesion") return null; // onRequireLogin ya disparó la redirección
  // Organización ajena en la URL (otra cuenta, p. ej. otro grupo): va a la propia (o al selector con la sesión, si tiene varias),
  // sin pintar el panel ni pedir datos de la ajena.
  if (s.fase === "sin-acceso") return <Navigate to={decideLandingPath(s.session)} state={{ session: s.session, vertical: "restaurantes" }} replace />;
  if (s.fase === "error") return <VerticalShellEstado estado="error" mensaje={s.error ?? undefined} onReintentar={s.reintentar} />;
  if (s.fase === "cargando") return <VerticalShellEstado estado="cargando" mensaje={t("consola.cargandoSucursales")} />;
  if (s.fase === "vacio") return <VerticalShellEstado estado="vacio" mensaje={t("consola.vacio.sinSucursal")} />;

  const { session, branches, activeBranch, propertyId, role } = s;

  // Ronda 13 — hallazgo de auditoría (severidad ALTA): un repartidor que entra por URL directa a
  // `/restaurantes/:orgSlug` (no por el link de su invitación, que ya lo manda a `/repartidor`, ver
  // shell-landing-path.spec.ts) llegaba hasta aquí con el nav de gestión completo, y el `<Dashboard>` respondía 403
  // porque el backend sí aplica `MANAGER_ROLES`. Se redirige ANTES de pintar ese nav al único panel que el backend le
  // permite (mismo REPARTIDOR_ROLES). Cualquier rol vertical que no se reconozca cae a "staff" (`defaultRole`), así
  // que solo "repartidor" exacto dispara esto; "Repartidor" nunca aparece como ítem del Sidebar.
  if (role === "repartidor") {
    return <Navigate to={`/restaurantes/${orgSlug}/repartidor`} replace />;
  }

  // "Pregúntale a tus datos": conexión real con el backend de restaurantes (piloto del motor compartido).
  // El servidor decide el alcance a partir del token; aquí solo van la sucursal activa y el texto.
  const chatConexion: ChatDatosConexion = {
    clave: propertyId,
    disponible: () => fetchDataChatDisponible(fetch, apiBaseUrl, session.token, propertyId),
    enviar: (pregunta, historial) => preguntarDatos(fetch, apiBaseUrl, session.token, propertyId, pregunta, historial),
    ejecutarOpcion: (tool) => ejecutarConsultaDirecta(fetch, apiBaseUrl, session.token, propertyId, tool),
    sugerencias: SUGERENCIAS_RESTAURANTES,
  };

  // Selector real, visible solo cuando hay más de una sucursal (si no, solo el nombre). Se ofrece en el bloque de
  // cuenta del Sidebar (escritorio) y en el MobileHeader, para no perder la función en viewport angosto.
  // El MISMO selector se pinta en el Sidebar y en el MobileHeader (ambos viven en el DOM; CSS oculta uno): cada copia lleva su
  // propio id y su propio <label for>, para que no haya ids duplicados y el select visible tenga nombre accesible
  // (QA-restaurantes-R1-botones-03).
  const sucursalSelector = (idSelect: string) => (
    <SelectorSucursal id={idSelect} etiqueta={t("consola.selector.sucursal")} valor={propertyId} onCambia={s.selectBranch} opciones={branches.map((b) => ({ valor: b.propertyId, etiqueta: b.name }))} />
  );

  // Buscador Ctrl K: clientes, pedidos y productos del endpoint real (`/admin/buscar`, MANAGER_ROLES y alcance por sucursal en la base).
  const buscarRemoto = (q: string, senal: AbortSignal) =>
    buscarGlobal(fetch, apiBaseUrl, session.token, propertyId, orgSlug, q, {
      pedidos: (n) => t("restaurantes.enVivo.buscar.pedidos", { count: n }),
      pedido: (numero) => t("restaurantes.enVivo.pedido", { numero }),
      estado: (estado) => etiquetaEstado(estado),
      agotado: t("restaurantes.enVivo.buscar.agotado"),
      sinNombre: t("restaurantes.enVivo.buscar.sinNombre"),
    }, senal);
  const operacion = OPERACION_PANEL_ACTIVO && puedeEn(role, "pedidos.capturar");

  return (
    <VerticalShellConectado
      disposicion="superior"
      medidor={medidor}
      marca={<MarcaNegocio nombre={activeBranch.name} logoUrl={activeBranch.logoUrl ?? null} />}
      accionesRapidas={accionesRapidas(orgSlug, { operacion, gestion: STAFF_NAV_ROLES.has(role) })}
      buscarRemoto={COPILOTO_ROLES.has(role) ? buscarRemoto : undefined}
      apiBaseUrl={apiBaseUrl}
      token={session.token}
      notificacionesHref={`/restaurantes/${orgSlug}/notificaciones`}
      chat={chatConexion}
      vertical="restaurantes"
      copilotoHref={`/restaurantes/${orgSlug}/copiloto`}
      ocultarChat={!COPILOTO_ROLES.has(role)}
      sections={buildSections(t, orgSlug, STAFF_NAV_ROLES.has(role), COPILOTO_ROLES.has(role), puedeEn(role, "promociones.ver"), puedeEn(role, "cfo.ver"), operacion, puedeEn(role, "pedidos.agregados"))}
      mobileItems={buildMobileItems(t, orgSlug)}
      user={{ email: session.email, rol: role, nombre: session.fullName, rolEtiqueta: etiquetaRol(role, t) }}
      onLogout={() => void s.logout()}
      loggingOut={s.loggingOut}
      header={{ icon: <UtensilsCrossed className="size-[15px] text-muted-foreground" strokeWidth={1.75} />, title: t("consola.titulo", { vertical: t("consola.vertical.restaurantes"), nombre: orgSlug }), resumenTo: `/restaurantes/${orgSlug}` }}
      branchSelector={sucursalSelector("restaurantes-sucursal-activa")}
      mobileSelector={branches.length > 1 ? sucursalSelector("restaurantes-sucursal-activa-movil") : null}
      contentKey={propertyId}
    >
      <VarianteEstadoVacioProvider value="centrado">
        {/* Banner persistente de agregados por validar en cualquier pantalla (solo con permiso; se oculta en la propia pantalla de Agregados). */}
        <BannerAgregados apiBaseUrl={apiBaseUrl} token={session.token} propertyId={propertyId} orgSlug={orgSlug} activo={puedeEn(role, "pedidos.agregados")} />
        {children({ apiBaseUrl, token: session.token, propertyId, orgSlug, role, staffFullName: session.fullName, staffEmail: session.email, nombreSucursal: activeBranch.name })}
      </VarianteEstadoVacioProvider>
    </VerticalShellConectado>
  );
}
