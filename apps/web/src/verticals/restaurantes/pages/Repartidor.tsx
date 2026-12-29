// Fase 8 — panel mínimo, real (no maqueta) del rol "repartidor": acotado a SUS
// pedidos asignados, nunca gestión (ver domain-restaurantes/src/roles.ts::
// REPARTIDOR_ROLES). Deliberadamente SIN el shell de nav de RestaurantesShell.tsx:
// ese sidebar apunta a Productos/Sucursales/Historial/Clientes, todas rutas
// MANAGER_ROLES que un repartidor real nunca puede abrir (le devolverían 403) — este
// componente resuelve su propia sesión/property, mismo patrón de useEffect que
// RestaurantesShell, pero sin ese nav.
//
// Presentación real desde esta ronda: los `style={{...}}` inline de antes pasan a los
// primitivos de `@atiende/ui` — `Card` por entrega, `StatusBadge` para el estado, `Button`
// para Mapa/Llamar/avanzar/reportar — y el `window.prompt` del navegador que pedía la
// nota de incidencia pasa a `useConfirm().pedirTexto` del sistema de diseño (UNI-C):
// cancelar o Escape = no-op, el campo es obligatorio (la nota vacía ya no se puede enviar)
// y una nota con texto = la misma llamada a `updateAssignedOrderStatus(..., "problema", nota.trim())`.
//
// Ronda 13 — hallazgo de auditoría (severidad ALTA, "único consumidor autenticado de
// apps/web que no escucha SESSION_EXPIRED_EVENT"): al estar FUERA de
// RestaurantesShell (por lo de arriba: un repartidor nunca debe ver ese nav de
// gestión), este componente nunca heredó el listener que sí tiene RestaurantesShell
// (ver su comentario ~línea 92) para cuando `withAuthRefresh` (repartidor-client.ts,
// usado por fetchAssignedOrders/updateAssignedOrderStatus) agota su refresh y dispara
// `SESSION_EXPIRED_EVENT`. Sin ese listener, `SessionExpiredError.message` se pintaba
// como cualquier otro error de carga (`setError(err.message)` en `load()`/
// `handleAvanzar()`/`handleReportarIncidencia()` de `RepartidorPedidosView`, sin
// tocar) y el repartidor se quedaba viendo "Tu sesión expiró..." sin botón ni
// redirección — el mismo síntoma que el hallazgo original, aunque la ronda 12 ya
// había corregido el refresh en sí. El fix es el MISMO patrón que RestaurantesShell:
// escuchar el evento en `RepartidorPedidosPage` (el componente de nivel de ruta, con
// acceso a `useNavigate`), filtrar por vertical con `isSessionExpiredEventForRepartidor`
// (repartidor-client.ts) y, si aplica, `clearSession` + `navigate("/restaurantes/
// login", { replace: true })` — igual que el `useEffect` de "sin sesión" que ya tenía
// esta página unas líneas abajo.
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  Button,
  Card,
  CardContent,
  EstadoCargando,
  EstadoError,
  EstadoVacio,
  PageContainer,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  formatMoney,
  statusTone,
  useConfirm,
  useT,
} from "@atiende/ui";
import { restaurantesChofer } from "@atiende/ui/i18n/restaurantes/chofer";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import { Navigation, WifiOff } from "lucide-react";
import { AlertTriangle, Check, MapPin } from "@atiende/ui/iconos";
import { fechaCortaHoraEsMx } from "../../../lib/formato-fecha.ts";
import { clearSession, logout, readPersistedSession } from "../../../lib/auth-client.ts";
import type { LoginSession } from "../../../lib/auth-client.ts";
import { fetchBranches } from "../dashboard-client.ts";
import { fetchAssignedOrders, isSessionExpiredEventForRepartidor, nuevaLlaveIdempotencia, pedirTelefonoCliente, REPARTIDOR_NEXT_STATUS, updateAssignedOrderStatus } from "../lib/repartidor-client.ts";
import { enlaceTelefono } from "../lib/chofer-entregas.ts";
import type { RepartidorOrder, RepartidorOrderStatus } from "../lib/repartidor-client.ts";
import { enlacesDeNotas } from "../lib/destino-mapa.ts";
import { ORDER_STATUS_TONES } from "../lib/status-tones.ts";
import { CerrarSesionChofer, HistorialDiaTab, MiPerfilTab } from "../components/RepartidorPestanas.tsx";
import { almacenDelNavegador, claveCola, leerPendientes, purgarColas } from "../lib/cola-entrega-offline.ts";
import { identidadDeSesion } from "../lib/identidad-sesion.ts";
import { fetchHistorialDia } from "../lib/repartidor-perfil-client.ts";
import { EfectivoQueTraes, NavegarYLlamar } from "../components/chofer/AccionesEntrega.tsx";
import { AvisoPedidoNuevo, SonidoPedidos, useAvisoPedidos } from "../components/chofer/AvisoPedidoNuevo.tsx";
import { CobroEntrega, ComoLlegar } from "../components/chofer/CobroEntrega.tsx";
import { telefonoLegible } from "../components/pedidos/formato.ts";
import { SONDEO_BASE_MS } from "../lib/sondeo-pedidos.ts";
import { useSondeoPedidos } from "../lib/use-sondeo-pedidos.ts";
import { FilaEntrega, useEntregaAbierta } from "../components/chofer/FilaEntrega.tsx";
import { PanelChofer } from "../components/chofer/PanelChofer.tsx";
import { CompartirUbicacion, UBICACION_AUTORIZADA } from "../components/chofer/CompartirUbicacion.tsx";
import { SESSION_EXPIRED_EVENT } from "../../../lib/authed-fetch.ts";
import type { SessionExpiredEventDetail } from "../../../lib/authed-fetch.ts";

/** Estado del pedido -> clave compartida de restaurantes (`restaurantes.estado.*`: Recibido, Preparando, En camino...). */
const STATUS_CLAVE = {
  pending: "restaurantes.estado.pending",
  preparando: "restaurantes.estado.preparando",
  en_camino: "restaurantes.estado.en_camino",
  entregado: "restaurantes.estado.entregado",
  completado: "restaurantes.estado.completado",
  cancelado: "restaurantes.estado.cancelado",
  problema: "restaurantes.estado.problema",
} as const satisfies Record<RepartidorOrderStatus, string>;

/** Botón para avanzar el pedido, con las mismas palabras que la pantalla nueva; solo los estados con siguiente paso. */
const SIGUIENTE = {
  preparando: { clave: "restaurantes.chofer.tarjeta.yaSali", aria: "restaurantes.chofer.tarjeta.yaSaliAria", Icono: Navigation },
  en_camino: { clave: "restaurantes.chofer.tarjeta.entregado", aria: "restaurantes.chofer.tarjeta.entregadoAria", Icono: Check },
} as const;

/** Pedidos que el repartidor todavía tiene que entregar (o recoger en cocina). */
const POR_ENTREGAR: ReadonlySet<RepartidorOrderStatus> = new Set(["pending", "preparando", "en_camino"]);

/** Vista de las entregas del repartidor (exportada para probarla sin sesión/router; la ruta usa `RepartidorPedidosPage`). */
export function RepartidorPedidosView({ apiBaseUrl, token, propertyId, onCerrarSesion }: { apiBaseUrl: string; token: string; propertyId: string; onCerrarSesion?: () => Promise<void> }) {
  const [orders, setOrders] = useState<readonly RepartidorOrder[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hoy, setHoy] = useState<{ readonly entregas: number; readonly efectivo: number } | null>(null);
  const [changingId, setChangingId] = useState<string | null>(null);
  const t = useT(restaurantesComun, restaurantesChofer);
  // La nota de incidencia se pide con `pedirTexto` (`useConfirm`, con `AlertDialog`); el diálogo lo monta `dialogo`.
  const { pedirTexto, dialogo } = useConfirm();

  async function load() {
    setError(null);
    try {
      setOrders(await fetchAssignedOrders(fetch, apiBaseUrl, token, propertyId));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.chofer.legado.errorCarga"));
    }
  }

  useEffect(() => {
    void load();
  }, [apiBaseUrl, token, propertyId]);

  // Cuánto efectivo trae: es un extra, si no llega la lista sigue igual. Se pide otra vez cuando cambia lo que falta por entregar.
  const porEntregar = orders?.filter((o) => POR_ENTREGAR.has(o.status)).map((o) => o.id).join(",");
  useEffect(() => {
    if (porEntregar === undefined) return undefined;
    let vivo = true;
    fetchHistorialDia(fetch, apiBaseUrl, token, propertyId)
      .then((h) => vivo && setHoy({ entregas: h.totales.pedidos, efectivo: h.totales.efectivoCentavos / 100 }))
      .catch(() => vivo && setHoy(null));
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, porEntregar]);

  // Se actualiza sola cada 20 s con la pantalla visible (espera más si falla y consulta al volver). Un fallo no borra lo que ya se ve.
  const sondeo = useSondeoPedidos({
    clave: `${apiBaseUrl}|${propertyId}|${token}`,
    activo: true,
    baseMs: SONDEO_BASE_MS,
    consulta: async () => {
      const lista = await fetchAssignedOrders(fetch, apiBaseUrl, token, propertyId);
      setOrders(lista);
      setError(null);
    },
  });
  const aviso = useAvisoPedidos(orders ? orders.filter((o) => POR_ENTREGAR.has(o.status)).map((o) => o.id) : null);

  async function handleAvanzar(order: RepartidorOrder) {
    const next = REPARTIDOR_NEXT_STATUS[order.status];
    if (!next) return;
    setChangingId(order.id);
    setError(null);
    try {
      await updateAssignedOrderStatus(fetch, apiBaseUrl, token, propertyId, order.id, next);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.chofer.legado.errorActualizar"));
    } finally {
      setChangingId(null);
    }
  }

  // «Llamar»: el listado trae el telefono enmascarado; el numero real se pide aqui (auditado, con tope por pedido) y se marca sin pintarlo.
  async function handleLlamar(order: RepartidorOrder) {
    setChangingId(order.id);
    setError(null);
    try {
      const { telefono } = await pedirTelefonoCliente(fetch, apiBaseUrl, token, propertyId, order.id, nuevaLlaveIdempotencia());
      const enlace = enlaceTelefono(telefono);
      if (enlace) window.location.href = enlace;
      else setError(t("restaurantes.chofer.numeroInvalido"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.chofer.errorNumero"));
    } finally {
      setChangingId(null);
    }
  }

  async function handleReportarIncidencia(order: RepartidorOrder) {
    const nota = await pedirTexto({
      titulo: order.orderNumber != null ? t("restaurantes.chofer.problema.titulo", { numero: order.orderNumber }) : t("restaurantes.chofer.tarjeta.noPude"),
      descripcion: t("restaurantes.chofer.legado.incidenciaDescripcion"),
      tono: "danger",
      confirmar: t("restaurantes.chofer.problema.reportar"),
      cancelar: t("restaurantes.volver"),
      campo: { etiqueta: t("restaurantes.chofer.legado.notaAdmin"), placeholder: t("restaurantes.chofer.legado.notaEjemplo"), multilinea: true, maxLength: 2000 },
    });
    if (nota === null) return; // Volver, Escape o cerrar: no se llama al API
    setChangingId(order.id);
    setError(null);
    try {
      await updateAssignedOrderStatus(fetch, apiBaseUrl, token, propertyId, order.id, "problema", nota.trim());
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.chofer.legado.errorIncidencia"));
    } finally {
      setChangingId(null);
    }
  }

  // Primero lo que ya va en camino. Lo entregado no se repite aquí: está en «Historial del día».
  const ORDEN: readonly RepartidorOrderStatus[] = ["en_camino", "preparando", "pending", "problema", "cancelado"];
  const visibles = ORDEN.flatMap((s) => orders?.filter((o) => o.status === s) ?? []);
  const [abiertaId, abrirEntrega] = useEntregaAbierta(visibles.filter((o) => POR_ENTREGAR.has(o.status)).map((o) => o.id));

  return (
    <main id="contenido-principal" tabIndex={-1} className="min-h-screen bg-background focus:outline-none">
      <PageContainer padding="default" className="mx-auto max-w-2xl gap-4">
      <h1 className="m-0 font-display text-xl font-semibold text-foreground">{t("restaurantes.chofer.titulo")}</h1>
      {UBICACION_AUTORIZADA && <CompartirUbicacion apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} />}

      {/* R-15: tres pestanas. "Mis pedidos" es la vista de siempre; las otras dos cargan solo al abrirse (Radix monta su contenido al activarlas). */}
      <Tabs defaultValue="pedidos" className="flex flex-col gap-3">
      <TabsList className="mb-0">
        <TabsTrigger value="pedidos">{t("restaurantes.chofer.tab.pedidos")}</TabsTrigger>
        <TabsTrigger value="historial">{t("restaurantes.chofer.tab.historial")}</TabsTrigger>
        <TabsTrigger value="perfil">{t("restaurantes.chofer.tab.perfil")}</TabsTrigger>
      </TabsList>

      <TabsContent value="pedidos" className="mt-0 flex flex-col gap-4">
      <AvisoPedidoNuevo aviso={aviso} />
      {sondeo.fallosSeguidos > 0 && orders ? (
        <p role="status" className="m-0 flex items-center gap-2 text-sm font-semibold text-destructive">
          <WifiOff className="size-4 shrink-0" aria-hidden="true" />
          {t("restaurantes.chofer.sinConexion")}
        </p>
      ) : orders ? (
        <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.chofer.seActualiza", { s: SONDEO_BASE_MS / 1000 })}</p>
      ) : null}
      {hoy && <EfectivoQueTraes entregas={hoy.entregas} efectivo={hoy.efectivo} />}
      {error && <EstadoError mensaje={error} onReintentar={() => void load()} />}
      {!orders && !error && <EstadoCargando etiqueta={t("restaurantes.chofer.cargandoEntregas")} />}
      {orders && visibles.length === 0 && <EstadoVacio imagen="moto" titulo={t("restaurantes.chofer.vacioTitulo")} mensaje={t("restaurantes.chofer.legado.sinPedidos")} />}

      {visibles.map((o) => {
        if (o.id !== abiertaId && POR_ENTREGAR.has(o.status)) {
          return (
            <FilaEntrega
              key={o.id}
              numero={o.orderNumber != null ? String(o.orderNumber) : o.customerName}
              lugar={o.customerAddress}
              total={o.total}
              forma={o.paymentMethod}
              porConfirmar={o.paymentMethod === "transferencia" && o.pagoTransferenciaEstado !== "verificado"}
              estado={o.status === "en_camino" ? undefined : t(STATUS_CLAVE[o.status])}
              nuevo={aviso.nuevos.has(o.id)}
              onAbrir={() => abrirEntrega(o.id)}
            />
          );
        }
        const siguiente = o.status === "preparando" || o.status === "en_camino" ? SIGUIENTE[o.status] : null;
        const numero = o.orderNumber != null ? String(o.orderNumber) : o.customerName;
        const ocupado = changingId === o.id;
        return (
          <Card key={o.id}>
            <CardContent>
              {o.customerAddress && (
                <p className="mb-2 flex items-start gap-1.5 text-lg font-semibold leading-snug text-foreground">
                  <MapPin className="mt-1 size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                  <span className="[overflow-wrap:anywhere]">{o.customerAddress}</span>
                </p>
              )}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="m-0 font-semibold text-foreground">
                    {o.orderNumber != null ? `#${o.orderNumber} · ` : ""}
                    {o.customerName}
                    {POR_ENTREGAR.has(o.status) ? "" : ` · $${formatMoney(o.total)}`}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {telefonoLegible(o.customerPhone)} · {fechaCortaHoraEsMx(o.createdAt)}
                  </p>
                </div>
                <div className="flex flex-wrap justify-end gap-1.5 self-start">
                  {aviso.nuevos.has(o.id) && <StatusBadge tone="info">{t("restaurantes.chofer.nuevo.insignia")}</StatusBadge>}
                  <StatusBadge tone={statusTone(ORDER_STATUS_TONES, o.status)}>{t(STATUS_CLAVE[o.status])}</StatusBadge>
                </div>
              </div>

              {POR_ENTREGAR.has(o.status) && (
                <div className="mt-2 flex flex-col gap-2">
                  {o.indicacionesEntrega && <ComoLlegar texto={o.indicacionesEntrega} />}
                  <CobroEntrega forma={o.paymentMethod} total={o.total} pagaCon={o.pagaCon} transferencia={o.pagoTransferenciaEstado} />
                </div>
              )}
              <p className="mt-1.5 text-sm text-foreground">{o.items.map((it) => `${it.quantity}× ${it.name}`).join(", ")}</p>
              {o.incidentNote && (
                <p className="mt-1.5 flex items-start gap-1.5 text-sm text-destructive">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  {o.incidentNote}
                </p>
              )}

              {/* Mismo orden que la pantalla nueva: navegar y llamar, avanzar a todo el ancho y, al final, lo que salió mal. */}
              <div className="mt-3 flex flex-col gap-2">
                {o.status !== "entregado" && o.status !== "cancelado" && (
                  <NavegarYLlamar numero={numero} navegar={enlacesDeNotas(o.notes, o.customerAddress)} ocupado={ocupado} llamando={false} onLlamar={() => void handleLlamar(o)} />
                )}
                {siguiente && (
                  <Button type="button" className="h-14 w-full text-base" onClick={() => void handleAvanzar(o)} loading={ocupado} aria-label={t(siguiente.aria, { numero })}>
                    <siguiente.Icono />
                    {t(siguiente.clave)}
                  </Button>
                )}
                {POR_ENTREGAR.has(o.status) && (
                  <Button type="button" variant="ghost" className="h-11 w-full text-destructive" onClick={() => void handleReportarIncidencia(o)} disabled={ocupado} aria-label={t("restaurantes.chofer.tarjeta.noPudeAria", { numero })}>
                    {t("restaurantes.chofer.tarjeta.noPude")}
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        );
      })}
      {orders && <SonidoPedidos aviso={aviso} />}
      </TabsContent>

      <TabsContent value="historial" className="mt-0">
        <HistorialDiaTab apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} />
      </TabsContent>
      <TabsContent value="perfil" className="mt-0">
        <MiPerfilTab apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} />
        {onCerrarSesion && <CerrarSesionChofer onCerrarSesion={onCerrarSesion} />}
      </TabsContent>
      </Tabs>

      {dialogo}
      </PageContainer>
    </main>
  );
}

export function RepartidorPedidosPage() {
  // Esta ruta vive fuera de todo shell (el que aplica el tema): se aplica aqui, con la bandera de diseno apagada o no (BUG-E2E-REST-004).
  const navigate = useNavigate();
  const t = useT(restaurantesChofer);
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "http://localhost:8787";

  const [session, setSession] = useState<LoginSession | null | undefined>(undefined);
  const [propertyId, setPropertyId] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [intento, setIntento] = useState(0);
  const { confirmar, dialogo } = useConfirm();

  useEffect(() => {
    const s = readPersistedSession(window.localStorage);
    setSession(s);
    if (!s) navigate("/restaurantes/login", { replace: true });
  }, [navigate]);

  // Ver comentario de cabecera de este archivo — mismo criterio exacto que el
  // `useEffect` de RestaurantesShell.tsx que escucha `SESSION_EXPIRED_EVENT`.
  useEffect(() => {
    function handleSessionExpired(event: Event) {
      const detail = (event as CustomEvent<SessionExpiredEventDetail>).detail;
      if (!isSessionExpiredEventForRepartidor(detail)) return;
      clearSession(window.localStorage);
      purgarColas(almacenDelNavegador(), null); // sesion vencida: nada pendiente de esta persona queda en el celular
      setSession(null);
      navigate("/restaurantes/login", { replace: true });
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
  }, [navigate]);

  useEffect(() => {
    if (!session || !orgSlug) return;
    let cancelado = false;
    setError(null);
    (async () => {
      try {
        const branches = await fetchBranches(fetch, apiBaseUrl, session.token, orgSlug);
        if (cancelado) return;
        if (branches.length === 0) {
          setError(t("restaurantes.chofer.legado.sinSucursal"));
          return;
        }
        // Igual que RestaurantesShell.tsx: usa la primera sucursal hasta que haya un
        // selector visual real. Para repartidor esto solo ancla la resolución de
        // organización/rol (ver requirePropertyMembership) -- la lista de pedidos NO
        // se filtra por esta sucursal, es SIEMPRE "lo que tengo asignado" (ver
        // repartidor-orders.ts).
        setPropertyId(branches[0]!.propertyId);
      } catch (err) {
        if (!cancelado) setError(err instanceof Error ? err.message : t("restaurantes.chofer.legado.errorSucursales"));
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [session, orgSlug, apiBaseUrl, intento]);

  if (!orgSlug) return null;
  if (session === undefined) return null;
  if (!session) return null; // ya redirigió a login

  if (error) {
    return (
      <PageContainer as="main" padding="default" className="mx-auto max-w-2xl gap-6 min-h-screen bg-background">
        <EstadoError mensaje={error} onReintentar={() => setIntento((n) => n + 1)} />
      </PageContainer>
    );
  }

  if (!propertyId) {
    return (
      <PageContainer as="main" padding="default" className="mx-auto max-w-2xl gap-6 min-h-screen bg-background">
        <EstadoCargando etiqueta={t("restaurantes.chofer.cargando")} />
      </PageContainer>
    );
  }

  const identidad = identidadDeSesion(session);

  // El celular puede ser compartido: al salir no queda ni la sesion ni la cola de esta persona. Si hay entregas sin enviar, se pregunta antes.
  async function cerrarSesion() {
    if (!session || !propertyId) return;
    const almacen = almacenDelNavegador();
    const pendientes = leerPendientes(almacen, claveCola(propertyId, identidad), Date.now()).length;
    if (pendientes > 0) {
      const ok = await confirmar({
        titulo: t("restaurantes.chofer.sesion.pendientesTitulo"),
        descripcion: t("restaurantes.chofer.sesion.pendientesTexto", { count: pendientes }),
        tono: "danger",
        confirmar: t("restaurantes.chofer.sesion.cerrar"),
      });
      if (!ok) return;
    }
    // La guardada: el refresh token cambia en cada renovación y el del estado puede ser uno ya gastado.
    await logout(fetch, apiBaseUrl, (readPersistedSession(window.localStorage) ?? session).refreshToken);
    clearSession(window.localStorage);
    purgarColas(almacen, null);
    setSession(null);
    navigate("/restaurantes/login", { replace: true });
  }

  // Panel nuevo del chofer (PLAN-PANEL-OPERADOR, paquete C1); cae a la vista anterior si el servidor aun no tiene sus rutas (501).
  return (
    <>
      <PanelChofer
        apiBaseUrl={apiBaseUrl}
        token={session.token}
        propertyId={propertyId}
        identidad={identidad}
        onCerrarSesion={cerrarSesion}
        legado={<RepartidorPedidosView apiBaseUrl={apiBaseUrl} token={session.token} propertyId={propertyId} onCerrarSesion={cerrarSesion} />}
      />
      {dialogo}
    </>
  );
}
