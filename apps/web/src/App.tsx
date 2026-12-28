// Shell mínimo de apps/web para esta fase — solo lo necesario para que la pantalla
// de login del vertical restaurantes sea real y navegable, sin portar el resto del
// dashboard visual (fuera de alcance explícito de Fase 1, ver el brief).
import { useLocation, useNavigate, useOutletContext, useParams } from "react-router-dom";
import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";
import { Suspense, useCallback } from "react";
import type { ComponentProps, ComponentType, LazyExoticComponent, ReactElement, ReactNode } from "react";
import { REDIRECCIONES_SUPERADMIN } from "./superadmin/rutas.ts";
import { rutaTrasEntrar } from "./lib/auth-client.ts";
import { cargaPerezosa, ErrorBoundaryRaiz } from "./lib/carga-perezosa.tsx";
import type { TablaPantallas } from "./lib/precarga-pantallas.ts";
import { EstadoCargando, Toaster, VerticalNoEncontrado } from "@atiende/ui/arranque";

// R-37: cada pantalla es su propio chunk (ver lib/carga-perezosa.tsx: reintento, recarga protegida y ErrorBoundary raíz).
// UNI-R0: catalogo de overlays, SOLO en `vite dev` (import.meta.env.DEV es false y el chunk se descarta en el build).
const CatalogoOverlaysPage = import.meta.env.DEV ? cargaPerezosa(() => import("./pages/CatalogoOverlays.tsx"), "CatalogoOverlaysPage") : null;
const SeguimientoPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Seguimiento.tsx"), "SeguimientoPage");
const RestaurantesLoginPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Login.tsx"), "RestaurantesLoginPage");
const AccesoContrasenaPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/AccesoContrasena.tsx"), "AccesoContrasenaPage");
const AccesoRepartidorPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/AccesoRepartidor.tsx"), "AccesoRepartidorPage");
const RestaurantesDashboardPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Dashboard.tsx"), "RestaurantesDashboardPage");
const RestaurantesShell = cargaPerezosa(() => import("./verticals/restaurantes/RestaurantesShell.tsx"), "RestaurantesShell");
const ProductosPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/ProductosDeSucursal.tsx"), "ProductosDeSucursalPage");
const SucursalesPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Sucursales.tsx"), "SucursalesPage");
const PedidosPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Pedidos.tsx"), "PedidosPage");
const RestaurantesComandasPosPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/ComandasPos.tsx"), "ComandasPosPage");
const HistorialPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Historial.tsx"), "HistorialPage");
const RestaurantesClienteFichaPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Clientes.tsx"), "ClienteFichaPage");
const RestaurantesClientesListPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Clientes.tsx"), "ClientesListPage");
// Panel movil del operador : rutas dentro del shell de restaurantes.
const OperacionColaPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/OperacionCola.tsx"), "OperacionColaPage");
const OperacionNuevoPedidoPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/OperacionNuevoPedido.tsx"), "OperacionNuevoPedidoPage");
const OperacionViajesPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/OperacionViajes.tsx"), "OperacionViajesPage");
const OperacionAgregadosPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/OperacionAgregados.tsx"), "OperacionAgregadosPage");
const OperacionTurnoPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/OperacionTurno.tsx"), "OperacionTurnoPage");
const RepartidorRuta = cargaPerezosa(() => import("./shell/RepartidorRuta.tsx"), "RepartidorRuta");
const StaffPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Staff.tsx"), "StaffPage");
const PromocionesPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Promociones.tsx"), "PromocionesPage");
const RestaurantesAuditoriaPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Auditoria.tsx"), "AuditoriaPage");
const RestaurantesConfiguracionPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Configuracion.tsx"), "ConfiguracionPage");
const RestaurantesAgenteVozPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/AgenteVoz.tsx"), "AgenteVozPage");
const RestaurantesAjustesAgentePage = cargaPerezosa(() => import("./verticals/restaurantes/pages/AjustesAgente.tsx"), "AjustesAgentePage");
const RestaurantesIndicadoresWhatsappPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/IndicadoresWhatsapp.tsx"), "IndicadoresWhatsappPage");
const RestaurantesCierresPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Cierres.tsx"), "CierresPage");
const RestaurantesCampanasPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Campanas.tsx"), "CampanasPage");
const RestaurantesPrivacidadPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Privacidad.tsx"), "PrivacidadPage");
const RestaurantesConversacionesPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Conversaciones.tsx"), "ConversacionesPage");
const RestaurantesTurnosPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Turnos.tsx"), "TurnosPage");
// Rediseño estilo Skipper (14-dic-2026): En vivo (mapa, repartidores, calor y recorrido) y Horarios (semana y puentes).
const RestaurantesEnVivoPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/EnVivo.tsx"), "EnVivoPage");
const RestaurantesHorariosPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Horarios.tsx"), "HorariosPage");
// Paginas ops (migracion 116): Indicadores de operacion, Solicitudes y Disponibilidad por sucursal.
const RestaurantesIndicadoresOperacionPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/IndicadoresOperacion.tsx"), "IndicadoresOperacionPage");
const RestaurantesSolicitudesPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Solicitudes.tsx"), "SolicitudesPage");
const RestaurantesDisponibilidadPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/DisponibilidadSucursales.tsx"), "DisponibilidadSucursalesPage");
// Cobros y conciliacion (N4) y Automatizaciones con aprobacion humana (N8), migracion 117.
const RestaurantesCobrosPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Cobros.tsx"), "CobrosPage");
const RestaurantesAutomatizacionesPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Automatizaciones.tsx"), "AutomatizacionesPage");
// Reparto fase 1 (migracion 119): vigilancia del agente, tiempos de reparto, repartidores externos y su configuracion.
const RestaurantesRepartoPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Reparto.tsx"), "RepartoPage");
const RestaurantesAvisosPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/AvisosStaff.tsx"), "AvisosStaffPage");
const AceptarInvitacionPage = cargaPerezosa(() => import("./shell/AceptarInvitacion.tsx"), "AceptarInvitacionPage");
const GoogleCallbackPage = cargaPerezosa(() => import("./shell/GoogleCallback.tsx"), "GoogleCallbackPage");
const TerminosPage = cargaPerezosa(() => import("./pages/Terminos.tsx"), "TerminosPage");
const NotFoundPage = cargaPerezosa(() => import("./pages/NotFound.tsx"), "NotFoundPage");
const PrivacidadPage = cargaPerezosa(() => import("./pages/Privacidad.tsx"), "PrivacidadPage");
const SuperAdminShell = cargaPerezosa(() => import("./superadmin/SuperAdminShell.tsx"), "SuperAdminShell");
const SuperAdminPrivacidadPestanasPage = cargaPerezosa(() => import("./superadmin/pages/PrivacidadPestanas.tsx"), "SuperAdminPrivacidadPestanasPage");
const SuperAdminSeguridadPestanasPage = cargaPerezosa(() => import("./superadmin/pages/SeguridadPestanas.tsx"), "SuperAdminSeguridadPestanasPage");
const SuperAdminOperacionPage = cargaPerezosa(() => import("./superadmin/pages/OperacionPestanas.tsx"), "SuperAdminOperacionPage");
const SuperAdminAgentesPestanasPage = cargaPerezosa(() => import("./superadmin/pages/AgentesPestanas.tsx"), "SuperAdminAgentesPestanasPage");
const SuperAdminOrganizacionesPage = cargaPerezosa(() => import("./superadmin/pages/Organizaciones.tsx"), "SuperAdminOrganizacionesPage");
const SuperAdminOrganizacionFichaPage = cargaPerezosa(() => import("./superadmin/pages/OrganizacionFicha.tsx"), "SuperAdminOrganizacionFichaPage");
const SuperAdminResumenPage = cargaPerezosa(() => import("./superadmin/pages/Resumen.tsx"), "SuperAdminResumenPage");
const SuperAdminConsolaResumenPage = cargaPerezosa(() => import("./superadmin/pages/ConsolaResumen.tsx"), "SuperAdminConsolaResumenPage");
const SuperAdminWhatsappMetaPage = cargaPerezosa(() => import("./superadmin/pages/WhatsappMeta.tsx"), "SuperAdminWhatsappMetaPage");
const PrivacidadOrganizacionPage = cargaPerezosa(() => import("./pages/PrivacidadOrganizacion.tsx"), "PrivacidadOrganizacionPage");
const SuperAdminCostosFacturacionPage = cargaPerezosa(() => import("./superadmin/pages/CostosFacturacion.tsx"), "SuperAdminCostosFacturacionPage");
const NotificacionesPagina = cargaPerezosa(() => import("./components/NotificacionesPagina.tsx"), "NotificacionesPagina");
const PlanYUsoPagina = cargaPerezosa(() => import("./components/PlanYUsoPagina.tsx"), "PlanYUsoPagina");
const RestaurantesCopilotoPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Copiloto.tsx"), "RestaurantesCopilotoPage");
const RestaurantesCfoPage = cargaPerezosa(() => import("./verticals/restaurantes/cfo/CfoLayout.tsx"), "CfoLayout");
const RestaurantesResumenGeneralPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/ResumenGeneral.tsx"), "ResumenGeneralPage");
const DemoWhatsAppPage = cargaPerezosa(() => import("./verticals/restaurantes/demo/DemoWhatsAppPage.tsx"), "DemoWhatsAppPage");
const RestaurantesRegistroPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/Registro.tsx"), "RestaurantesRegistroPage");
const RestaurantesRegistroConfirmarPage = cargaPerezosa(() => import("./verticals/restaurantes/pages/RegistroConfirmar.tsx"), "RestaurantesRegistroConfirmarPage");
const SinOrganizacionPage = cargaPerezosa(() => import("./shell/SinOrganizacion.tsx"), "SinOrganizacionPage");
const BillingExitoPage = cargaPerezosa(() => import("./shell/BillingRegreso.tsx"), "BillingExitoPage");
const BillingCanceladoPage = cargaPerezosa(() => import("./shell/BillingRegreso.tsx"), "BillingCanceladoPage");
const SeleccionarOrganizacionPage = cargaPerezosa(() => import("./shell/SeleccionarOrganizacion.tsx"), "SeleccionarOrganizacionPage");
const RestablecerContrasenaPage = cargaPerezosa(() => import("./shell/cuenta/CuentaEnlaces.tsx"), "RestablecerContrasenaPage");
const VerificarCorreoPage = cargaPerezosa(() => import("./shell/cuenta/CuentaEnlaces.tsx"), "VerificarCorreoPage");
const SeguridadCuentaPagina = cargaPerezosa(() => import("./shell/cuenta/SeguridadCuentaPagina.tsx"), "SeguridadCuentaPagina");

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8787";

interface ShellRouteProps<Ctx> {
  readonly apiBaseUrl: string;
  readonly orgSlug: string;
  readonly onRequireLogin: (motivo?: "vencida") => void;
  readonly children: (ctx: Ctx) => ReactNode;
}

/** El acceso explica por qué se volvió a él cuando la sesión caducó. */
const rutaLogin = (loginPath: string, motivo?: "vencida"): string => (motivo ? `${loginPath}?sesion=${motivo}` : loginPath);

interface MarcoDePantallaProps<Ctx> {
  readonly Shell: ComponentType<ShellRouteProps<Ctx>> | LazyExoticComponent<ComponentType<ShellRouteProps<Ctx>>>;
  readonly loginPath: string;
  readonly pantalla: (ctx: Ctx, params: Readonly<Record<string, string | undefined>>) => ReactNode;
}

/**
 * Marco + pantalla de una ruta del panel: lee `orgSlug`, vuelve al login de la vertical si falta (nunca se pinta el marco sin cuenta) y le da a la
 * pantalla el contexto del marco.
 *
 * Es UN componente para todas las rutas, y cada ruta le pasa su pantalla: React Router deja en su sitio un elemento del mismo tipo, así que al cambiar
 * de pantalla el marco sigue montado (menú, sucursal, avisos y sondeos) y solo cambia el contenido. Con un componente por ruta, cada clic desmontaba
 * todo, volvía a pedir sucursales, avisos y medidores, y dejaba un destello de carga.
 */
function MarcoDePantalla<Ctx>({ Shell, loginPath, pantalla }: MarcoDePantallaProps<Ctx>) {
  const navigate = useNavigate();
  const params = useParams();
  const { orgSlug } = params;
  if (!orgSlug) return <Navigate to={loginPath} replace />;
  // `key`: al cambiar de cuenta el panel se monta de cero (nunca una sucursal de una cuenta con la otra).
  return (
    <Shell key={orgSlug} apiBaseUrl={API_BASE_URL} orgSlug={orgSlug} onRequireLogin={(motivo?: "vencida") => void navigate(rutaLogin(loginPath, motivo), { replace: true })}>
      {(ctx) => pantalla(ctx, params)}
    </Shell>
  );
}

/** Elemento de ruta del panel. Se escribe `element={XRoute}`, no `<XRoute />`: envolverlo en otro componente volvería a desmontar el marco en cada pantalla. */
function shellRoute<Ctx>(Shell: MarcoDePantallaProps<Ctx>["Shell"], loginPath: string, pantalla: MarcoDePantallaProps<Ctx>["pantalla"]): ReactElement {
  return <MarcoDePantalla Shell={Shell} loginPath={loginPath} pantalla={pantalla} />;
}

function RestaurantesLoginRoute() {
  const navigate = useNavigate();
  return (
    <RestaurantesLoginPage
      apiBaseUrl={API_BASE_URL}
      // Ver comentario de cabecera de apps/web/src/shell/SinOrganizacion.tsx y
      // SeleccionarOrganizacion.tsx: ninguna de las dos páginas genéricas puede
      // adivinar por sí sola de qué vertical es la sesión recién persistida.
      onLoggedIn={(session, landingPath) => navigate(rutaTrasEntrar(window.localStorage, landingPath), { state: { session, vertical: "restaurantes", email: session.email } })}
    />
  );
}

/** Acceso del repartidor con celular + codigo de WhatsApp (docs/LOGIN-CHOFER-WHATSAPP.md). Mismo destino que el login por correo. */
function AccesoRepartidorRoute() {
  const navigate = useNavigate();
  return <AccesoRepartidorPage apiBaseUrl={API_BASE_URL} onLoggedIn={(session, landingPath) => navigate(rutaTrasEntrar(window.localStorage, landingPath), { state: { session, vertical: "restaurantes", email: session.email } })} />;
}

function AccesoContrasenaRoute() {
  const navigate = useNavigate();
  return <AccesoContrasenaPage apiBaseUrl={API_BASE_URL} onLoggedIn={(session, landingPath) => navigate(rutaTrasEntrar(window.localStorage, landingPath), { state: { session, vertical: "restaurantes", email: session.email } })} />;
}

const RestaurantesDashboardRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesDashboardPage {...ctx} />);
const RestaurantesProductosRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <ProductosPage {...ctx} />);
const RestaurantesSucursalesRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <SucursalesPage {...ctx} />);
const RestaurantesPedidosRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <PedidosPage {...ctx} />);
// Captura asistida de SoftRestaurant: cola de comandas que alguien teclea en el POS (owner/admin/staff; el servidor exige MANAGER_ROLES).
const OperacionColaRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <OperacionColaPage {...ctx} />);
const OperacionNuevoPedidoRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <OperacionNuevoPedidoPage {...ctx} />);
const OperacionViajesRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <OperacionViajesPage {...ctx} />);
const OperacionAgregadosRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <OperacionAgregadosPage {...ctx} />);
const OperacionTurnoRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <OperacionTurnoPage {...ctx} />);
const RestaurantesComandasPosRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesComandasPosPage {...ctx} />);
const RestaurantesHistorialRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <HistorialPage {...ctx} />);
const RestaurantesClientesRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesClientesListPage {...ctx} />);

const RestaurantesClienteFichaRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx, { customerId }) => (customerId ? <RestaurantesClienteFichaPage {...ctx} customerId={customerId} /> : null));

/** 404 DENTRO del shell de restaurantes (QA-restaurantes-R1-botones-11): una ruta desconocida bajo `/restaurantes/:orgSlug/` conserva el
 * menu y ofrece volver al resumen. Los prefijos que no son un negocio
 * (`/restaurantes/login/...`, enlaces de correo) caen al 404 global. */
const RestaurantesNoEncontradoShellRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <VerticalNoEncontrado volverA={`/restaurantes/${ctx.orgSlug}`} />);
const PREFIJOS_RESTAURANTES_QUE_NO_SON_NEGOCIO: ReadonlySet<string> = new Set(["login", "restablecer-contrasena", "verificar-correo"]);
function RestaurantesNoEncontradoRoute() {
  const { orgSlug } = useParams<{ orgSlug: string }>();
  if (!orgSlug || PREFIJOS_RESTAURANTES_QUE_NO_SON_NEGOCIO.has(orgSlug)) return <NotFoundPage />;
  return RestaurantesNoEncontradoShellRoute;
}
const RestaurantesStaffRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <StaffPage {...ctx} />);

// Fase 11 — hallazgo de auditoría (severidad ALTA, "Promociones/códigos de
// descuento (Fase 11) sin UI"): mismo patrón exacto de ruta que
// RestaurantesStaffRoute de arriba.
const RestaurantesPromocionesRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <PromocionesPage {...ctx} />);

// FASE 3 (producto) — bitácora de auditoría del staff, mismo patrón exacto que
// RestaurantesStaffRoute/RestaurantesPromocionesRoute de arriba.
const RestaurantesAuditoriaRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesAuditoriaPage {...ctx} />);
// FASE 3 (producto) — configuración editable de WhatsApp/zonas conocidas
// (owner/admin), mismo patrón exacto que RestaurantesAuditoriaRoute de arriba.
const RestaurantesConfiguracionRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesConfiguracionPage {...ctx} />);
// Agente de voz (Gemini Live, sin ElevenLabs): config, vista previa y conversaciones.
const RestaurantesAgenteVozRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesAgenteVozPage {...ctx} />);
// Ajustes del agente por organizacion (modelo, temperatura, voz, fondo, conocimiento automatico), owner/admin.
const RestaurantesAjustesAgenteRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesAjustesAgentePage {...ctx} />);
// R-31: indicadores del agente de WhatsApp (owner/admin).
const RestaurantesIndicadoresWhatsappRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesIndicadoresWhatsappPage {...ctx} />);
const RestaurantesCierresRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesCierresPage {...ctx} />);
const RestaurantesCampanasRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesCampanasPage {...ctx} />);
// PM PR-9 -- privacidad (solicitudes ARCO + aviso/retención/grabación), owner/admin.
const RestaurantesPrivacidadRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesPrivacidadPage {...ctx} />);
// PL-13 -- privacidad de la organizacion (ARCO, retencion, bloqueo de purga, aviso versionado).
const RestaurantesPrivacidadOrganizacionRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <PrivacidadOrganizacionPage apiBaseUrl={ctx.apiBaseUrl} token={ctx.token} />);
// R-21: bandeja de conversaciones con handoff a humano y turnos de personal por sucursal.
const RestaurantesConversacionesRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesConversacionesPage {...ctx} />);
/** URLs viejas de «primeros pasos» y «ruta corta»: llevan al Inicio, que muestra los pasos mientras la sucursal no esté activa. */
function AlPanelDeRestaurantes() {
  const { orgSlug } = useParams();
  return <Navigate to={orgSlug ? `/restaurantes/${orgSlug}` : "/restaurantes/login"} replace />;
}
const RestaurantesTurnosRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesTurnosPage {...ctx} />);
const RestaurantesEnVivoRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesEnVivoPage {...ctx} />);
const RestaurantesHorariosRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesHorariosPage {...ctx} />);
const RestaurantesIndicadoresOperacionRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesIndicadoresOperacionPage {...ctx} />);
const RestaurantesSolicitudesRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesSolicitudesPage {...ctx} />);
const RestaurantesDisponibilidadRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesDisponibilidadPage {...ctx} />);
const RestaurantesCobrosRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesCobrosPage {...ctx} />);
const RestaurantesAutomatizacionesRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesAutomatizacionesPage {...ctx} />);
const RestaurantesRepartoRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesRepartoPage {...ctx} />);
// R-16: avisos del staff (Mis avisos para todos; matriz del equipo y umbral de entrega tardia para owner/admin).
const RestaurantesAvisosRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesAvisosPage {...ctx} />);
// CHAT-08 -- Copiloto ("Pregúntale a tus datos"): pagina generica de @atiende/ui conectada al chat-datos real de restaurantes.
const RestaurantesCopilotoRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesCopilotoPage {...ctx} />);
// CFO-07 -- apartado CFO (Resumen, Ventas, Sucursales, Estado de resultados); owner/admin (el marco también lo exige: fail-closed).
const RestaurantesCfoRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesCfoPage {...ctx} />);
// Resumen general: todas las sucursales de la organizacion en una vista (dueño/admin, mismas cifras y alcance que el CFO).
const RestaurantesResumenGeneralRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <RestaurantesResumenGeneralPage {...ctx} />);

// Demo de WhatsApp (R-19): chat publico contra el agente real, solo para organizaciones marcadas como demo.
function DemoWhatsAppRoute() {
  const { orgSlug = "" } = useParams();
  return <DemoWhatsAppPage apiBaseUrl={API_BASE_URL} orgSlug={orgSlug} />;
}

/** Ruta pública genérica (Fase 14) — ver comentario de cabecera de
 * shell/AceptarInvitacion.tsx: fuera de cualquier shell autenticado, mismo patrón
 * que `*LoginRoute` de abajo (esta página tampoco puede adivinar por sí sola a qué
 * vertical navegar después de aceptar — usa el `vertical` real de la organización
 * que la sesión aceptada ya trae, ver decideLandingPathForInvite). */
function AceptarInvitacionRoute() {
  const navigate = useNavigate();
  return (
    <AceptarInvitacionPage
      apiBaseUrl={API_BASE_URL}
      onAccepted={(session, landingPath) => navigate(landingPath, { state: { session, vertical: session.organizations[0]?.vertical, email: session.email } })}
    />
  );
}

/** Puente genérico de retorno de "Sign in with Google" (ver
 * `apps/api/src/routes/auth-google.ts` + `shell/GoogleCallback.tsx`) — una sola
 * ruta, `:vertical` viene del propio path que el backend arma al
 * redirigir de vuelta. */
function GoogleCallbackRoute() {
  return <GoogleCallbackPage apiBaseUrl={API_BASE_URL} />;
}

/** Contexto que el layout del back office (`SuperAdminLayoutRoute`) entrega a cada pagina: API, token y datos de la sesion. */
type SuperAdminCtx = Parameters<ComponentProps<typeof SuperAdminShell>["children"]>[0];
function useSuperAdminCtx(): SuperAdminCtx {
  return useOutletContext<SuperAdminCtx>();
}

/** Layout de TODAS las rutas /superadmin/*: el shell (sidebar, barra, banner de impersonacion y dialogo de step-up) se monta UNA
 * sola vez y las paginas entran por el `Outlet`; navegar no lo desmonta, asi el panel conserva su conversacion (CHAT-17). */
function SuperAdminLayoutRoute() {
  const navigate = useNavigate();
  // `sesion=cerrada`: se queda en el acceso aunque en este navegador siga abierta la sesión de un restaurante.
  const alPedirLogin = useCallback(() => navigate("/restaurantes/login?sesion=cerrada", { replace: true }), [navigate]);
  return (
    <SuperAdminShell apiBaseUrl={API_BASE_URL} onRequireLogin={alPedirLogin}>
      {(ctx) => (
        <Suspense fallback={<EstadoCargando variante="pantalla" />}>
          <Outlet context={ctx} />
        </Suspense>
      )}
    </SuperAdminShell>
  );
}

/** Back office de plataforma — igual patrón de shell+ruta que cada vertical,
 * pero sin `orgSlug` (el superadmin no está dentro de ninguna organización). */
function SuperAdminRoute() {
  const ctx = useSuperAdminCtx();
  return <SuperAdminConsolaResumenPage {...ctx} />;
}

/** El parte diario (antes en la raíz): ruta propia sin item de menú; el Resumen lo enlaza con "Ver parte diario". */
function SuperAdminParteDiarioRoute() {
  const ctx = useSuperAdminCtx();
  return <SuperAdminResumenPage {...ctx} />;
}

/** SA-L-01: el listado de organizaciones (antes en la raíz /superadmin) vive en su propia ruta; la raíz es el Resumen. */
function SuperAdminOrganizacionesRoute() {
  const ctx = useSuperAdminCtx();
  return <SuperAdminOrganizacionesPage {...ctx} />;
}

/** SA-07: ficha 360 de una organizacion. */
function SuperAdminOrganizacionFichaRoute() {
  const ctx = useSuperAdminCtx();
  return <SuperAdminOrganizacionFichaPage {...ctx} />;
}


/** Credenciales de Meta por organizacion (migracion 0090): apps de WhatsApp propias de la organizacion y sus numeros. */
function SuperAdminWhatsappMetaRoute() {
  const ctx = useSuperAdminCtx();
  return <SuperAdminWhatsappMetaPage {...ctx} />;
}

function SuperAdminAgentesPestanasRoute() {
  const ctx = useSuperAdminCtx();
  return <SuperAdminAgentesPestanasPage {...ctx} />;
}

function SuperAdminOperacionRoute() {
  const ctx = useSuperAdminCtx();
  return <SuperAdminOperacionPage {...ctx} />;
}

function SuperAdminSeguridadPestanasRoute() {
  const ctx = useSuperAdminCtx();
  return <SuperAdminSeguridadPestanasPage {...ctx} />;
}

function SuperAdminPrivacidadPestanasRoute() {
  const ctx = useSuperAdminCtx();
  return <SuperAdminPrivacidadPestanasPage {...ctx} />;
}

function SuperAdminCostosFacturacionRoute() {
  const ctx = useSuperAdminCtx();
  return <SuperAdminCostosFacturacionPage {...ctx} />;
}

function SuperAdminNotificacionesRoute() {
  const ctx = useSuperAdminCtx();
  return <NotificacionesPagina {...ctx} />;
}

// Pagina de notificaciones (campana): una sola pagina compartida, montada en el shell de cada vertical.
const RestaurantesNotificacionesRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <NotificacionesPagina apiBaseUrl={ctx.apiBaseUrl} token={ctx.token} />);
// Plan y uso (PL-16): una sola pagina compartida, montada en el shell de cada vertical.
const RestaurantesPlanRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <PlanYUsoPagina apiBaseUrl={ctx.apiBaseUrl} token={ctx.token} />);
// Seguridad de la cuenta (PL-21): pagina compartida (correo, contrasena, Google, sesiones) en el shell de cada vertical.
const RestaurantesSeguridadRoute = shellRoute(RestaurantesShell, "/restaurantes/login", (ctx) => <SeguridadCuentaPagina apiBaseUrl={ctx.apiBaseUrl} token={ctx.token} orgSlug={ctx.orgSlug} vertical="restaurantes" />);

/** Lo que se baja por adelantado al apuntar a un enlace del panel (lib/precarga-pantallas.ts). Una ruta que falte aquí solo pierde el adelanto. */
const estadisticas = {
  "resumen": cargaPerezosa(() => import("./verticals/restaurantes/cfo/CfoResumen.tsx"), "CfoResumen"),
  "ventas": cargaPerezosa(() => import("./verticals/restaurantes/cfo/CfoVentas.tsx"), "CfoVentas"),
  "sucursales": cargaPerezosa(() => import("./verticals/restaurantes/cfo/CfoSucursales.tsx"), "CfoSucursales"),
  "estado-resultados": cargaPerezosa(() => import("./verticals/restaurantes/cfo/CfoEstadoResultados.tsx"), "CfoEstadoResultados"),
  "clientes": cargaPerezosa(() => import("./verticals/restaurantes/cfo/CfoClientes.tsx"), "CfoClientes"),
  "analisis-clientes": cargaPerezosa(() => import("./verticals/restaurantes/cfo/CfoAnalisisClientes.tsx"), "CfoAnalisisClientes"),
  "platillos": cargaPerezosa(() => import("./verticals/restaurantes/cfo/CfoPlatillos.tsx"), "CfoPlatillos"),
  "patrones": cargaPerezosa(() => import("./verticals/restaurantes/cfo/CfoPatrones.tsx"), "CfoPatrones"),
  "operacion": cargaPerezosa(() => import("./verticals/restaurantes/cfo/CfoOperacion.tsx"), "CfoOperacion"),
};
export const PANTALLAS_DEL_PANEL: TablaPantallas = {
  "": [RestaurantesDashboardPage],
  "/productos": [ProductosPage],
  "/sucursales": [SucursalesPage],
  "/pedidos": [PedidosPage],
  "/operacion": [OperacionColaPage],
  "/operacion/nuevo": [OperacionNuevoPedidoPage],
  "/operacion/viajes": [OperacionViajesPage],
  "/operacion/agregados": [OperacionAgregadosPage],
  "/operacion/turno": [OperacionTurnoPage],
  "/comandas-pos": [RestaurantesComandasPosPage],
  "/historial": [HistorialPage],
  "/clientes": [RestaurantesClientesListPage],
  "/staff": [StaffPage],
  "/promociones": [PromocionesPage],
  "/auditoria": [RestaurantesAuditoriaPage],
  "/configuracion": [RestaurantesConfiguracionPage],
  "/agente-voz": [RestaurantesAgenteVozPage],
  "/agente-ajustes": [RestaurantesAjustesAgentePage],
  "/agente-whatsapp": [RestaurantesIndicadoresWhatsappPage],
  "/cierres": [RestaurantesCierresPage],
  "/campanas": [RestaurantesCampanasPage],
  "/privacidad": [RestaurantesPrivacidadPage],
  "/privacidad-organizacion": [PrivacidadOrganizacionPage],
  "/conversaciones": [RestaurantesConversacionesPage],
  "/turnos": [RestaurantesTurnosPage],
  "/en-vivo": [RestaurantesEnVivoPage],
  "/horarios": [RestaurantesHorariosPage],
  "/reportes/operacion": [RestaurantesIndicadoresOperacionPage],
  "/reportes/solicitudes": [RestaurantesSolicitudesPage],
  "/menu/disponibilidad": [RestaurantesDisponibilidadPage],
  "/finanzas/cobros": [RestaurantesCobrosPage],
  "/agentes/automatizaciones": [RestaurantesAutomatizacionesPage],
  "/reparto": [RestaurantesRepartoPage],
  "/avisos": [RestaurantesAvisosPage],
  "/copiloto": [RestaurantesCopilotoPage],
  "/general": [RestaurantesResumenGeneralPage],
  "/notificaciones": [NotificacionesPagina],
  "/plan": [PlanYUsoPagina],
  "/seguridad": [SeguridadCuentaPagina],
  "/cfo": [RestaurantesCfoPage, estadisticas.resumen],
  ...Object.fromEntries(Object.entries(estadisticas).map(([slug, pieza]) => [`/cfo/${slug}`, [RestaurantesCfoPage, pieza]])),
};

/** R-37: con pantallas perezosas, React Router cambia la URL al instante pero confirma la ruta (contenido, barra superior, h1)
 * cuando baja el chunk. Este marcador invisible refleja la ruta ya confirmada, para que las pruebas E2E esperen a la pantalla
 * asentada en vez de leer el DOM a medio navegar. No pinta nada. */
function RutaConfirmada() {
  const { pathname } = useLocation();
  return <span hidden data-ruta-confirmada={pathname} />;
}

export function App() {
  return (
    <BrowserRouter>
      <RutaConfirmada />
      {/* Hallazgo real (verificado con grep, no supuesto): ningún `<Toaster />`
          estaba montado en toda la app -- cada `toast(...)` (BotonChatDatos,
          los 6 Login.tsx de "Continuar con Google", etc.) empujaba a la cola
          interna de sonner pero nada la pintaba en pantalla. Montado UNA sola
          vez aquí, a nivel raíz, para que TODA notificación de toda vertical
          se vea de verdad. */}
      <Toaster />
      {/* R-37: las pantallas son chunks cargados bajo demanda; mientras baja el chunk de la ruta se pinta el estado de carga estándar. */}
      <ErrorBoundaryRaiz>
      <Suspense fallback={<div data-atiende-carga-ruta><EstadoCargando variante="pantalla" /></div>}>
      <Routes>
        {CatalogoOverlaysPage ? <Route path="/dev/catalogo" element={<CatalogoOverlaysPage />} /> : null}
        <Route path="/restaurantes/login" element={<RestaurantesLoginRoute />} />
        <Route path="/restaurantes/acceso-repartidor" element={<AccesoRepartidorRoute />} />
        <Route path="/restaurantes/acceso-contrasena" element={<AccesoContrasenaRoute />} />
        {/* PL-21: enlaces del correo de restaurantes (restablecer contraseña / verificar correo): públicos, sin shell ni sesión. */}
        <Route path="/restaurantes/restablecer-contrasena" element={<RestablecerContrasenaPage apiBaseUrl={API_BASE_URL} vertical="restaurantes" />} />
        <Route path="/restaurantes/verificar-correo" element={<VerificarCorreoPage apiBaseUrl={API_BASE_URL} vertical="restaurantes" />} />
        <Route path="/restaurantes/registro" element={<RestaurantesRegistroPage apiBaseUrl={API_BASE_URL} />} />
        <Route path="/restaurantes/registro/confirmar" element={<RestaurantesRegistroConfirmarPage apiBaseUrl={API_BASE_URL} />} />
        <Route path="/restaurantes/:orgSlug" element={RestaurantesDashboardRoute} />
        <Route path="/restaurantes/:orgSlug/productos" element={RestaurantesProductosRoute} />
        <Route path="/restaurantes/:orgSlug/sucursales" element={RestaurantesSucursalesRoute} />
        <Route path="/restaurantes/:orgSlug/pedidos" element={RestaurantesPedidosRoute} />
        <Route path="/restaurantes/:orgSlug/operacion" element={OperacionColaRoute} />
        <Route path="/restaurantes/:orgSlug/operacion/nuevo" element={OperacionNuevoPedidoRoute} />
        <Route path="/restaurantes/:orgSlug/operacion/viajes" element={OperacionViajesRoute} />
        <Route path="/restaurantes/:orgSlug/operacion/agregados" element={OperacionAgregadosRoute} />
        <Route path="/restaurantes/:orgSlug/operacion/turno" element={OperacionTurnoRoute} />
        <Route path="/restaurantes/:orgSlug/comandas-pos" element={RestaurantesComandasPosRoute} />
        <Route path="/restaurantes/:orgSlug/historial" element={RestaurantesHistorialRoute} />
        <Route path="/restaurantes/:orgSlug/clientes" element={RestaurantesClientesRoute} />
        <Route path="/restaurantes/:orgSlug/clientes/:customerId" element={RestaurantesClienteFichaRoute} />
        {/* Fase 8 — panel real del rol "repartidor" (ver domain-restaurantes/src/
            roles.ts::REPARTIDOR_ROLES), deliberadamente FUERA del nav de
            RestaurantesShell (ver comentario de cabecera de Repartidor.tsx). */}
        <Route path="/restaurantes/:orgSlug/repartidor" element={<RepartidorRuta />} />
        <Route path="/restaurantes/:orgSlug/staff" element={RestaurantesStaffRoute} />
        <Route path="/restaurantes/:orgSlug/promociones" element={RestaurantesPromocionesRoute} />
        <Route path="/restaurantes/:orgSlug/auditoria" element={RestaurantesAuditoriaRoute} />
        <Route path="/restaurantes/:orgSlug/configuracion" element={RestaurantesConfiguracionRoute} />
        <Route path="/restaurantes/:orgSlug/agente-voz" element={RestaurantesAgenteVozRoute} />
        <Route path="/restaurantes/:orgSlug/agente-ajustes" element={RestaurantesAjustesAgenteRoute} />
        <Route path="/restaurantes/:orgSlug/agente-whatsapp" element={RestaurantesIndicadoresWhatsappRoute} />
        <Route path="/restaurantes/:orgSlug/cierres" element={RestaurantesCierresRoute} />
        <Route path="/restaurantes/:orgSlug/campanas" element={RestaurantesCampanasRoute} />
        <Route path="/restaurantes/:orgSlug/privacidad" element={RestaurantesPrivacidadRoute} />
        <Route path="/restaurantes/:orgSlug/privacidad-organizacion" element={RestaurantesPrivacidadOrganizacionRoute} />
        <Route path="/restaurantes/:orgSlug/conversaciones" element={RestaurantesConversacionesRoute} />
        <Route path="/restaurantes/:orgSlug/turnos" element={RestaurantesTurnosRoute} />
        <Route path="/restaurantes/:orgSlug/en-vivo" element={RestaurantesEnVivoRoute} />
        <Route path="/restaurantes/:orgSlug/horarios" element={RestaurantesHorariosRoute} />
        <Route path="/restaurantes/:orgSlug/reportes/operacion" element={RestaurantesIndicadoresOperacionRoute} />
        <Route path="/restaurantes/:orgSlug/reportes/solicitudes" element={RestaurantesSolicitudesRoute} />
        <Route path="/restaurantes/:orgSlug/menu/disponibilidad" element={RestaurantesDisponibilidadRoute} />
        <Route path="/restaurantes/:orgSlug/finanzas/cobros" element={RestaurantesCobrosRoute} />
        <Route path="/restaurantes/:orgSlug/agentes/automatizaciones" element={RestaurantesAutomatizacionesRoute} />
        <Route path="/restaurantes/:orgSlug/reparto" element={RestaurantesRepartoRoute} />
        <Route path="/restaurantes/:orgSlug/avisos" element={RestaurantesAvisosRoute} />
        <Route path="/restaurantes/:orgSlug/copiloto" element={RestaurantesCopilotoRoute} />
        <Route path="/restaurantes/:orgSlug/cfo/*" element={RestaurantesCfoRoute} />
        <Route path="/restaurantes/:orgSlug/general" element={RestaurantesResumenGeneralRoute} />
        <Route path="/restaurantes/:orgSlug/primeros-pasos" element={<AlPanelDeRestaurantes />} />
        <Route path="/restaurantes/:orgSlug/primer-valor" element={<AlPanelDeRestaurantes />} />
        <Route path="/restaurantes/:orgSlug/notificaciones" element={RestaurantesNotificacionesRoute} />
        <Route path="/restaurantes/:orgSlug/plan" element={RestaurantesPlanRoute} />
        <Route path="/restaurantes/:orgSlug/seguridad" element={RestaurantesSeguridadRoute} />
        <Route path="/restaurantes/:orgSlug/*" element={<RestaurantesNoEncontradoRoute />} />
        {/* Fase 14 — genérica, fuera de cualquier shell/vertical (ver shell/
            AceptarInvitacion.tsx): el invitado todavía no tiene sesión. */}
        <Route path="/aceptar-invitacion" element={<AceptarInvitacionRoute />} />
        <Route path="/terminos" element={<TerminosPage />} />
        <Route path="/privacidad" element={<PrivacidadPage />} />
        {/* Enlace de seguimiento para el cliente: sin sesión (migración 220). */}
        <Route path="/seguir/:codigo" element={<SeguimientoPage apiBaseUrl={API_BASE_URL} />} />
        <Route path="/demo/:orgSlug" element={<DemoWhatsAppRoute />} />
        {/* La tienda en línea (/pedir/*) ya no existe: los pedidos entran por WhatsApp o por llamada. */}
        <Route path="/pedir/*" element={<Navigate to="/" replace />} />
        <Route element={<SuperAdminLayoutRoute />}>
          <Route path="/superadmin" element={<SuperAdminRoute />} />
          <Route path="/superadmin/parte-diario" element={<SuperAdminParteDiarioRoute />} />
          <Route path="/superadmin/organizaciones" element={<SuperAdminOrganizacionesRoute />} />
          <Route path="/superadmin/organizaciones/:id" element={<SuperAdminOrganizacionFichaRoute />} />
          <Route path="/superadmin/organizaciones/:id/whatsapp" element={<SuperAdminWhatsappMetaRoute />} />
          <Route path="/superadmin/costos-facturacion" element={<SuperAdminCostosFacturacionRoute />} />
          <Route path="/superadmin/agentes" element={<SuperAdminAgentesPestanasRoute />} />
          <Route path="/superadmin/operacion" element={<SuperAdminOperacionRoute />} />
          <Route path="/superadmin/seguridad" element={<SuperAdminSeguridadPestanasRoute />} />
          <Route path="/superadmin/privacidad" element={<SuperAdminPrivacidadPestanasRoute />} />
          <Route path="/superadmin/notificaciones" element={<SuperAdminNotificacionesRoute />} />
        </Route>
        {/* Rutas que cambiaron de lugar (SA-L-01): la vieja redirige a la nueva, sin 404. */}
        {Object.entries(REDIRECCIONES_SUPERADMIN).map(([desde, hacia]) => (
          <Route key={desde} path={desde} element={<Navigate to={hacia} replace />} />
        ))}
        <Route path="/:vertical/auth/google/callback" element={<GoogleCallbackRoute />} />
        <Route path="/sin-organizacion" element={<SinOrganizacionPage />} />
        {/* Regreso de Stripe Checkout (success_url / cancel_url de apps/api/src/routes/billing.ts): antes caian en NotFound. */}
        <Route path="/billing/success" element={<BillingExitoPage />} />
        <Route path="/billing/cancel" element={<BillingCanceladoPage />} />
        <Route path="/seleccionar-organizacion" element={<SeleccionarOrganizacionPage apiBaseUrl={API_BASE_URL} />} />
        <Route path="/" element={<Navigate to="/restaurantes/login" replace />} />
        {/* Cualquier URL sin ruta propia: 404 real en vez de pantalla en blanco. */}
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      </Suspense>
      </ErrorBoundaryRaiz>
    </BrowserRouter>
  );
}
