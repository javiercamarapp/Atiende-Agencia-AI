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
import { useEffect, type ReactNode } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { Bot } from "lucide-react";
import { Activity, ClipboardList, LayoutDashboard, LineChart, Megaphone, MessageCircle, MessageSquare, Radio, Receipt, Settings, Sparkles, Store, Tag, UserCog, Users, UtensilsCrossed } from "@atiende/ui/iconos";
import { MarcaNegocio, SelectorSucursal, useT, VarianteEstadoVacioProvider, VerticalShellEstado } from "@atiende/ui";
import type { BottomNavItem, MedidorRiel, PestanaNav, SidebarItem, SidebarSection, Traductor } from "@atiende/ui";
import { VerticalShellConectado } from "../../components/VerticalShellConectado.tsx";
import type { ChatDatosConexion } from "../../components/PanelChateaConTusDatos.tsx";
import { cuentaPropia, entrarAlPanel } from "../../lib/entrar-panel.ts";
import { clearSession, decideLandingPath, logout, readPersistedSession } from "../../lib/auth-client.ts";
import { formatoRelativo } from "../../lib/notificaciones-presentacion.ts";
import { etiquetaRol } from "../../lib/roles.ts";
import { OPERACION_PANEL_ACTIVO } from "./lib/operacion-flag.ts";
import { puedeEn } from "./lib/permisos.ts";
import { cargaPerezosa } from "../../lib/carga-perezosa.tsx";
import { useVerticalSession } from "../../lib/useVerticalSession.ts";
import type { VerticalSessionAdapter } from "../../lib/useVerticalSession.ts";
import { useDocumentTitle } from "../../shell/use-document-title.ts";
import { fetchBranches, resolveActivePropertyId } from "./dashboard-client.ts";
import type { BranchOption, CapacidadesCuenta, PermisosOperador } from "./dashboard-client.ts";
import { SUGERENCIAS_RESTAURANTES, ejecutarConsultaDirecta, fetchDataChatDisponible, preguntarDatos } from "./data-chat-client.ts";
import { persistPropertyId, readPersistedPropertyId } from "./lib/property-selection.ts";
import { BannerAgregados } from "./components/operacion/BannerAgregados.tsx";
import { nav } from "@atiende/ui/i18n/nav";
import { shell } from "@atiende/ui/i18n/shell";
import { consola } from "@atiende/ui/i18n/consola";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";
import { accesosDelCajon, accionesRapidas } from "./acciones-rapidas.ts";
import { leerRecientes, nombrarRecientes, olvidarRecientes, recienteDeRuta, recordarReciente } from "./lib/recientes.ts";
import { useMedidorCocina } from "./components/envivo/useMedidorCocina.ts";
import { buscarGlobal } from "./mapas-client.ts";
import { numerosDeBarra, useEsperaPanel, type EsperaPanel, type NumeroDeBarra } from "./lib/use-espera-panel.ts";
import { etiquetaEstado } from "./lib/en-vivo-presentacion.ts";

const PrimeraSucursal = cargaPerezosa(() => import("./components/sucursales/PrimerosPasos.tsx"), "PrimeraSucursal");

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
  recuperarSesion: entrarAlPanel,
};

export interface RestaurantesShellContext {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  readonly orgSlug: string;
  /** Rol de la vertical del staff en ESTA organización (owner/admin/staff/repartidor,
   * ver domain-restaurantes/src/roles.ts) — cosmético, para ocultar en el nav/UI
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
  /** La sucursal activa del panel todavía no abre (restaurante recién registrado): el Inicio muestra lo que falta para activarla. */
  readonly sucursalInactiva?: boolean;
  /** Las sucursales del panel, con su logo si lo tienen. Opcional: los contextos de prueba pueden omitirlas. */
  readonly sucursales?: readonly { readonly propertyId: string; readonly name: string; readonly logoUrl?: string | null }[];
  /** Vuelve a leer las sucursales del panel (tras dar de alta o activar una). */
  readonly recargarSucursales?: () => void;
  /** Que usa la cuenta (voz, transferencias). Ausente o sin el campo = no se sabe: se muestra todo. */
  readonly capacidades?: CapacidadesCuenta;
  /** Permisos del perfil operativo. Ausente = puede todo lo de su rol; el servidor decide siempre. */
  readonly operador?: PermisosOperador | undefined;
  /** Cola y conversaciones en espera que ya lee el marco: el Inicio no las vuelve a pedir. Ausente (pruebas) = la pantalla lee por su cuenta. */
  readonly espera?: EsperaPanel;
  /** Carga de la cocina que ya lee el marco; `null` = sin dato. */
  readonly medidor?: MedidorRiel | null;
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

/** Valor del selector para «Todo el grupo» (los demás son ids de sucursal). */
const TODO_EL_GRUPO = "grupo";

/** Un destino del menú con sus pantallas hermanas como pestañas; las que el rol no ve no llegan aquí. Sin ninguna, no hay destino. */
function tarea(label: string, icon: SidebarItem["icon"], pantallas: readonly (PestanaNav | false)[], end = false): SidebarItem[] {
  const visibles = pantallas.filter((p): p is PestanaNav => p !== false);
  const primera = visibles[0];
  if (!primera) return [];
  return [{ to: primera.to, label: visibles.length === 1 && primera.label !== label && pantallas.length > 1 ? primera.label : label, icon, end, pestanas: visibles.length > 1 ? visibles : undefined }];
}

// Esqueleto por tareas del portal de Rappi (decisión de Javier, 23-dic-2026): Inicio (el día), Análisis, Marketing, Administrar y
// Agentes. Cada destino junta sus pantallas hermanas en pestañas: ninguna ruta cambia ni desaparece. Los filtros de rol son los del
// servidor: aquí solo se oculta lo que él rechazaría.
export function buildSections(t: Traductor, orgSlug: string, canSeeStaff: boolean, canSeeCopiloto: boolean, canSeePromociones = true, canSeeCfo = false, canSeeOperacion = false, canSeeAgregados = false, conVoz = true): SidebarSection[] {
  const base = `/restaurantes/${orgSlug}`;
  const p = (ruta: string, clave: Parameters<Traductor>[0]): PestanaNav => ({ to: `${base}${ruta}`, label: t(clave) });
  const secciones: SidebarSection[] = [
    {
      title: t("nav.inicio"),
      items: [
        ...tarea(t("nav.resumen"), LayoutDashboard, [p("", "nav.resumen"), canSeeCfo && p("/general", "nav.todasSucursales")], true),
        ...tarea(t("nav.ordenes"), ClipboardList, [
          p("/pedidos", "nav.pedidos"),
          // La Cola (una lista con sonido para la cocina) no es pestaña: mostraria los mismos pedidos que «Pedidos». Se abre desde el boton de Pedidos, el Inicio
          // del personal y las acciones rapidas.
          canSeeOperacion && p("/operacion/nuevo", "nav.nuevoPedido"),
          canSeeAgregados && p("/operacion/agregados", "nav.agregados"),
          canSeeOperacion && p("/operacion/viajes", "nav.viajes"),
          canSeeOperacion && p("/operacion/turno", "nav.turno"),
          p("/historial", "nav.historial"),
          p("/comandas-pos", "nav.comandasPos"),
        ]),
        ...tarea(t("nav.enVivo"), Radio, [p("/en-vivo", "nav.mapa"), p("/reparto", "nav.reparto")]),
        ...tarea(t("nav.conversaciones"), MessageSquare, [p("/conversaciones", "nav.conversaciones")]),
        ...tarea(t("nav.pagos"), Receipt, [canSeeCfo && p("/finanzas/cobros", "nav.cobros"), canSeeStaff && p("/cierres", "nav.cierreDelDia")]),
      ],
    },
    {
      title: t("nav.analisis"),
      items: [
        ...tarea(t("nav.estadisticas"), LineChart, [canSeeCfo && p("/cfo", "nav.estadisticas")]),
        ...tarea(t("nav.operacion"), Activity, [canSeeStaff && p("/reportes/operacion", "nav.indicadores"), canSeeStaff && p("/reportes/solicitudes", "nav.solicitudes")]),
      ],
    },
    {
      title: t("nav.marketing"),
      items: [
        ...tarea(t("nav.campanas"), Megaphone, [canSeeStaff && p("/campanas", "nav.campanas")]),
        ...tarea(t("nav.promociones"), Tag, [canSeePromociones && p("/promociones", "nav.promociones")]),
        ...tarea(t("nav.clientes"), Users, [p("/clientes", "nav.clientes")]),
      ],
    },
    {
      title: t("nav.administrar"),
      items: [
        ...tarea(t("nav.productos"), UtensilsCrossed, [p("/productos", "nav.catalogoMarca"), p("/menu/disponibilidad", "nav.disponibilidad")]),
        ...tarea(t("nav.sucursales"), Store, [p("/sucursales", "nav.sucursales"), canSeeStaff && p("/horarios", "nav.horarios")]),
        ...tarea(t("nav.equipo"), UserCog, [canSeeStaff && p("/staff", "nav.personas"), p("/turnos", "nav.turnos")]),
        ...tarea(t("nav.configuracion"), Settings, [
          canSeeStaff && p("/configuracion", "nav.general"),
          p("/avisos", "nav.avisos"),
          canSeeStaff && p("/privacidad", "nav.privacidad"),
          canSeeStaff && p("/privacidad-organizacion", "nav.organizacionCorta"),
          canSeeStaff && p("/auditoria", "nav.auditoria"),
        ]),
      ],
    },
    {
      title: t("nav.agentes"),
      items: [
        ...tarea(t(conVoz ? "nav.whatsappYVoz" : "nav.whatsapp"), Bot, [canSeeStaff && p("/agente-whatsapp", "nav.whatsapp"), canSeeStaff && conVoz && p("/agente-voz", "nav.voz"), canSeeStaff && p("/agente-ajustes", "nav.ajustes")]),
        ...tarea(t("nav.automatizaciones"), Sparkles, [p("/agentes/automatizaciones", "nav.automatizaciones")]),
        ...tarea(t("nav.preguntale"), MessageCircle, [canSeeCopiloto && p("/copiloto", "nav.preguntale")]),
      ],
    },
  ];
  return secciones.filter((s) => s.items.length > 0);
}

/** Nombre de la pantalla de una ruta aunque el rol no la tenga en su menú: el encabezado móvil nunca pone el nombre del negocio en su lugar.
 * Sale del menú completo (todas las pantallas) y, de sus pestañas, gana la ruta más específica. */
export function tituloDeRuta(t: Traductor, orgSlug: string, pathname: string): string | undefined {
  const secciones = buildSections(t, orgSlug, true, true, true, true, true, true);
  let mejor: PestanaNav | undefined;
  for (const { items } of secciones)
    for (const it of items)
      for (const p of [it, ...(it.pestanas ?? [])]) if ((pathname === p.to || (p.to !== `/restaurantes/${orgSlug}` && pathname.startsWith(`${p.to}/`))) && p.to.length >= (mejor?.to.length ?? 0)) mejor = p;
  return mejor?.label;
}

/** Dock móvil: los destinos de cada día. Después van «Preguntar» y «Más», que lista todo el menú. */
function buildMobileItems(t: Traductor, orgSlug: string, porAceptar: NumeroDeBarra | null): BottomNavItem[] {
  const base = `/restaurantes/${orgSlug}`;
  return [
    { to: base, label: t("nav.inicio"), icon: LayoutDashboard, end: true },
    { to: `${base}/pedidos`, label: t("nav.ordenes"), icon: ClipboardList, aviso: porAceptar && { ...porAceptar, etiqueta: t("shell.aviso.porAceptar", { count: porAceptar.n, n: porAceptar.n }) } },
    { to: `${base}/en-vivo`, label: t("nav.enVivo"), icon: Radio },
    { to: `${base}/productos`, label: t("nav.productos"), icon: UtensilsCrossed },
  ];
}

export function RestaurantesShell({ apiBaseUrl, orgSlug, onRequireLogin, children }: RestaurantesShellProps) {
  // Título de pestaña por vertical/organización (ver use-document-title.ts). El hook va ANTES de los returns condicionales.
  const t = useT(nav, shell, consola, restaurantesEnVivo);
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  useDocumentTitle(t("consola.vertical.restaurantes"), orgSlug);
  const s = useVerticalSession({ adapter: RESTAURANTES_SESSION, apiBaseUrl, orgSlug, onRequireLogin, ruta: pathname });
  // Medidor de carga de cocina del riel (114): cuenta pedidos, no ventas, asi que lo ve todo el que opera pedidos; sin dato real no se dibuja.
  const conexion = s.fase === "listo" && s.session && puedeEn(s.role, "pedidos.gestionar") ? { apiBaseUrl, token: s.session.token, propertyId: s.propertyId } : null;
  const medidor = useMedidorCocina(conexion && { ...conexion, to: `/restaurantes/${orgSlug}/pedidos` });
  // Una sola lectura de lo que espera a alguien: la barra del teléfono y los Inicios comen de aquí.
  const espera = useEsperaPanel(conexion);
  const sucursalConectada = conexion?.propertyId ?? null;
  useEffect(() => {
    const visto = sucursalConectada === null ? null : recienteDeRuta(orgSlug, pathname, search);
    if (visto) recordarReciente(window.sessionStorage, orgSlug, sucursalConectada!, visto);
  }, [sucursalConectada, orgSlug, pathname, search]);
  const sinSesion = s.fase === "sin-sesion";
  useEffect(() => {
    if (sinSesion) olvidarRecientes(window.sessionStorage);
  }, [sinSesion]);

  if (s.fase === "resolviendo") return <VerticalShellEstado estado="cargando" mensaje={t("shell.cargando")} />;
  if (s.fase === "sin-sesion") return null; // onRequireLogin ya disparó la redirección
  // Organización ajena en la URL (otra cuenta, p. ej. otro grupo): va a la propia (o al selector con la sesión, si tiene varias),
  // sin pintar el panel ni pedir datos de la ajena.
  if (s.fase === "sin-acceso") return <Navigate to={decideLandingPath(s.session)} state={{ session: s.session, vertical: "restaurantes" }} replace />;
  if (s.fase === "error") return <VerticalShellEstado estado="error" mensaje={s.error ?? undefined} onReintentar={s.reintentar} />;
  if (s.fase === "cargando") return <VerticalShellEstado estado="cargando" mensaje={t("consola.cargandoSucursales")} />;
  if (s.fase === "vacio") {
    // Sin ninguna sucursal: quien la puede crear la crea aquí; a los demás se les dice y ya.
    const puedeCrear = STAFF_NAV_ROLES.has(s.session?.organizations.find((o) => o.slug === orgSlug)?.rol ?? "");
    return puedeCrear && s.session ? <PrimeraSucursal apiBaseUrl={apiBaseUrl} token={s.session.token} orgSlug={orgSlug} onLista={s.reintentar} /> : <VerticalShellEstado estado="vacio" mensaje={t("consola.vacio.sinSucursal")} />;
  }

  const { session, branches, activeBranch, propertyId, role } = s;

  // Ronda 13 — hallazgo de auditoría (severidad ALTA): un repartidor que entra por URL directa a
  // `/restaurantes/:orgSlug` (no por el link de su invitación, que ya lo manda a `/repartidor`, ver
  // shell-landing-path.spec.ts) llegaba hasta aquí con el nav de gestión completo, y el `<Dashboard>` respondía 403
  // porque el backend no le deja ver ventas. Se redirige ANTES de pintar ese nav al único panel que el backend le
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

  // «Pregúntale» contesta con ventas: solo quien puede verlas (el servidor responde 403 a los demas en admin-data-chat.ts). Tampoco se le dice a los
  // demás cuándo fue la última venta de cada sucursal.
  const veVentas = puedeEn(role, "ventas.ver");

  // Un restaurante o todo el grupo. «Todo el grupo» es la vista de todas las sucursales (solo dueño y administración); elegir uno
  // desde ahí vuelve a su Inicio. Cada copia (escritorio y móvil) lleva su propio id y su <label for>.
  const general = `/restaurantes/${orgSlug}/general`;
  const veGrupo = branches.length > 1 && puedeEn(role, "cfo.ver");
  const enGrupo = veGrupo && pathname === general;
  const elegir = (valor: string) => {
    if (valor === TODO_EL_GRUPO) return navigate(general);
    s.selectBranch(valor);
    if (enGrupo) navigate(`/restaurantes/${orgSlug}`);
  };
  const sucursalSelector = (idSelect: string) => (
    <SelectorSucursal
      id={idSelect}
      etiqueta={t("consola.selector.sucursal")}
      valor={enGrupo ? TODO_EL_GRUPO : propertyId}
      onCambia={elegir}
      opciones={[...(veGrupo ? [{ valor: TODO_EL_GRUPO, etiqueta: t("consola.selector.todoElGrupo"), grupo: true }] : []), ...branches.map((b) => ({ valor: b.propertyId, etiqueta: b.name, logoUrl: b.logoUrl ?? null, detalle: veVentas && b.ultimaVenta ? t("shell.sucursal.ultimaVenta", { cuando: formatoRelativo(b.ultimaVenta) }) : null }))]}
    />
  );
  // Quien tiene más de una cuenta cambia desde su menú, sin volver a iniciar sesión.
  const otrasCuentas = session.organizations.filter((o) => o.vertical === "restaurantes" && o.slug !== orgSlug).map((o) => ({ label: o.nombre, to: `/restaurantes/${o.slug}`, icon: Store }));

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
  const capacidades = activeBranch.capacidades ?? {};
  // Sin voz configurada no se anuncia. La plataforma, que es quien la da de alta, la ve siempre que entra a la cuenta.
  const conVoz = capacidades.voz !== false || cuentaPropia(window.localStorage, orgSlug) !== null;

  const numeros = numerosDeBarra(espera);
  const avisoConversaciones = numeros.conversaciones && { ...numeros.conversaciones, etiqueta: t("shell.aviso.conversaciones", { count: numeros.conversaciones.n, n: numeros.conversaciones.n }) };
  const secciones = buildSections(t, orgSlug, STAFF_NAV_ROLES.has(role), veVentas, puedeEn(role, "promociones.ver"), puedeEn(role, "cfo.ver"), operacion, puedeEn(role, "pedidos.agregados"), conVoz).map((sec) => ({
    ...sec,
    items: sec.items.map((it) => (it.to === `/restaurantes/${orgSlug}/conversaciones` ? { ...it, aviso: avisoConversaciones } : it)),
  }));

  return (
    <VerticalShellConectado
      medidor={medidor}
      sidebarPie={otrasCuentas}
      adminHref={cuentaPropia(window.localStorage, orgSlug) ? "/superadmin" : undefined}
      marca={enGrupo ? undefined : <MarcaNegocio nombre={activeBranch.name} logoUrl={activeBranch.logoUrl ?? null} />}
      accionesRapidas={accionesRapidas(orgSlug, { operacion, gestion: STAFF_NAV_ROLES.has(role) })}
      accesosMas={accesosDelCajon(orgSlug, { operacion, gestion: STAFF_NAV_ROLES.has(role), ventas: veVentas }).map((a) => (a.id === "conversaciones" ? { ...a, aviso: avisoConversaciones } : a))}
      recientes={puedeEn(role, "pedidos.gestionar") ? () => nombrarRecientes(fetch, apiBaseUrl, session.token, propertyId, orgSlug, leerRecientes(window.sessionStorage, orgSlug, propertyId), t("restaurantes.enVivo.buscar.sinNombre")) : undefined}
      buscarRemoto={puedeEn(role, "pedidos.gestionar") ? buscarRemoto : undefined}
      apiBaseUrl={apiBaseUrl}
      token={session.token}
      notificacionesHref={`/restaurantes/${orgSlug}/notificaciones`}
      chat={chatConexion}
      vertical="restaurantes"
      copilotoHref={`/restaurantes/${orgSlug}/copiloto`}
      ocultarChat={!veVentas}
      sections={secciones}
      mobileItems={buildMobileItems(t, orgSlug, numeros.pedidos)}
      avisoMas={avisoConversaciones}
      user={{ email: session.email, rol: role, nombre: session.fullName, rolEtiqueta: etiquetaRol(role, t) }}
      onLogout={() => {
        olvidarRecientes(window.sessionStorage);
        void s.logout();
      }}
      loggingOut={s.loggingOut}
      header={{ title: session.organizations.find((o) => o.slug === orgSlug)?.nombre ?? orgSlug, resumenTo: `/restaurantes/${orgSlug}` }}
      etiquetaCuenta={branches.length > 1 ? undefined : session.organizations.find((o) => o.slug === orgSlug)?.nombre}
      branchSelector={branches.length > 1 ? sucursalSelector("restaurantes-sucursal-activa") : undefined}
      mobileSelector={branches.length > 1 ? sucursalSelector("restaurantes-sucursal-activa-movil") : null}
      contentKey={propertyId}
      tituloRuta={tituloDeRuta(t, orgSlug, pathname)}
    >
      <VarianteEstadoVacioProvider value="centrado">
        {/* Banner persistente de agregados por validar en cualquier pantalla (solo con permiso; se oculta en la propia pantalla de Agregados). */}
        <BannerAgregados apiBaseUrl={apiBaseUrl} token={session.token} propertyId={propertyId} orgSlug={orgSlug} activo={puedeEn(role, "pedidos.agregados")} />
        {children({ apiBaseUrl, token: session.token, propertyId, orgSlug, role, staffFullName: session.fullName, staffEmail: session.email, nombreSucursal: activeBranch.name, sucursalInactiva: activeBranch.status === "inactive", sucursales: branches, recargarSucursales: s.reintentar, capacidades: { ...capacidades, voz: conVoz }, operador: activeBranch.operador, espera, medidor })}
      </VarianteEstadoVacioProvider>
    </VerticalShellConectado>
  );
}
