// Pedidos en operacion (Fase 5 + UNI-R1) — tablero de despacho IDENTICO al del repo suelto: «N en total» a la izquierda y tres pildoras a la
// derecha (Ordenes recibidas / enviadas / programadas), lista a la izquierda y la tarjeta «Entrega en curso» con el mapa a la derecha;
// clic en una fila = detalle del pedido a pagina completa. Por debajo van las MISMAS llamadas reales de siempre: el cambio de estado pasa por
// la maquina de estados de order-lifecycle.ts (el servidor SIEMPRE re-valida la transicion; los botones ofrecidos son solo un espejo de
// NEXT_STATUSES para no mostrar una accion que el servidor rechazaria).
//
// Mapeo de estados reales -> pildoras: «Ordenes recibidas» = todo lo que sigue en el restaurante antes de salir (Recibido, Preparando, Listo
// para recoger, No recogido, Incidencia; mas «Por aprobar» del autopiloto, como filtro); «Ordenes enviadas» = En camino; «Ordenes programadas» =
// Programado. Las funciones del monorepo que el original no tiene (sondeo, sonido, auto-impresion, vista previa, reglas del autopiloto) se
// compactan en el boton «Herramientas».
import { Fragment, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, Inbox, MapPin, Package, Truck } from "@atiende/ui/iconos";
import { Button, Chips, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EstadoCargando, EstadoError, EstadoVacio, PageContainer, PageHeader, Tarjeta, TicketCocinaDialog, construirTicketCocina, imprimirTicketsCocina, notify, pedidosPorImprimir, useT } from "@atiende/ui";
import type { Clave, TicketCocina } from "@atiende/ui";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import { restaurantesPedidos } from "@atiende/ui/i18n/restaurantes/pedidos";
import { nav } from "@atiende/ui/i18n/nav";
import { OPERACION_PANEL_ACTIVO } from "../lib/operacion-flag.ts";
import { puedeEn } from "../lib/permisos.ts";
import { fetchAvisos, sonidoPedidoNuevoPermitido } from "../lib/avisos-client.ts";
import { fetchAutopilotoConfig, fetchSolicitudes, fetchTiempoPrometido, registrarTicketImpreso } from "../lib/autopiloto-client.ts";
import type { AutopilotoConfigRespuesta, MotivoCancelacion, SolicitudesRespuesta, TiempoPrometido } from "../lib/autopiloto-client.ts";
import { fetchTransferenciasPorVerificar, marcarListo, assignRepartidor, etiquetaFolio, fetchOrders, fetchRepartidorSugerido, fetchScheduledOrders, updateOrderStatus } from "../lib/orders-client.ts";
import type { OrderStatus, OrderSummary, RepartidorSugerido } from "../lib/orders-client.ts";
import { guardarSonido, idsNuevos, leerSonido, etiquetaActualizado, reproducirAviso, SONDEO_BASE_MS } from "../lib/sondeo-pedidos.ts";
import { useFotosCatalogo } from "../lib/use-fotos-catalogo.ts";
import { useAngosto } from "../components/operacion/useEscritorio.ts";
import { usePedidoAbierto } from "../lib/use-pedido-abierto.ts";
import { useSondeoPedidos } from "../lib/use-sondeo-pedidos.ts";
import { ProgramadosPanel, sigueProgramado } from "./ProgramadosPanel.tsx";
import { AprobacionesPanel } from "./AprobacionesPanel.tsx";
import { AutopilotoReglasDialogo } from "../components/AutopilotoReglasDialogo.tsx";
import { HistorialPedidoDialogo } from "../components/HistorialPedidoDialogo.tsx";
import { MotivoDialogo } from "../components/MotivoDialogo.tsx";
import { esDeOtroDia } from "../components/pedidos/formato.ts";
import { FilaPedido } from "../components/pedidos/FilaPedido.tsx";
import { HerramientasPedidos } from "../components/pedidos/HerramientasPedidos.tsx";
import { IncidenciaDialogo } from "../components/pedidos/IncidenciaDialogo.tsx";
import { MapaEntrega } from "../components/pedidos/MapaEntrega.tsx";
import { PedidoDetalle } from "../components/pedidos/PedidoDetalle.tsx";
import { useRevisarTransferencia } from "../components/pedidos/Transferencia.tsx";
import { fetchEstadosComandaPorPedido } from "../lib/pos-comandas-client.ts";
import type { EstadoComandaWire } from "../lib/pos-comandas-client.ts";
import { fetchRepartidores } from "../lib/staff-client.ts";
import type { RepartidorMember } from "../lib/staff-client.ts";
import { clavePrefsTicketCocina, conCandadoDeImpresion, guardarPrefs, leerPrefs, liberarReclamo, PREFS_VACIAS, marcarImpresos, reclamarImpresion, registrarReimpresion, storageDisponible } from "../lib/ticket-cocina-prefs.ts";
import type { PrefsTicketCocina } from "../lib/ticket-cocina-prefs.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

/** Las tres pildoras del tablero (repo suelto). */
type Vista = "recibidas" | "enviadas" | "programadas";
/** Filtro de estado dentro de «Ordenes recibidas» (chips): conserva los estados reales que el original no tiene. */
type FiltroRecibidas = "todos" | "por_aprobar" | "transferencia" | "pending" | "preparando" | "listo_para_recoger" | "no_recogido" | "problema";
/** Lo que se pide al servidor: un estado, la union de las recibidas, la lista de programados o la bandeja de aprobaciones. */
type PestanaPedidos = OrderStatus | "todos" | "programados" | "transferencia";

/** Estados que siguen «en el restaurante» (todas las recibidas). */
const RECIBIDAS_STATUSES: readonly OrderStatus[] = ["pending", "preparando", "listo_para_recoger", "no_recogido", "problema"];

const VISTAS: readonly { readonly id: Vista; readonly clave: Clave }[] = [
  { id: "recibidas", clave: "restaurantes.pedidos.vista.recibidas" },
  { id: "enviadas", clave: "restaurantes.pedidos.vista.enviadas" },
  { id: "programadas", clave: "restaurantes.pedidos.vista.programadas" },
];

// Los chips de estado dicen lo mismo que la etiqueta del estado (restaurantes.estado.*).
const CHIPS_RECIBIDAS: readonly { readonly id: FiltroRecibidas; readonly clave: Clave }[] = [
  { id: "todos", clave: "restaurantes.pedidos.filtro.todos" },
  { id: "por_aprobar", clave: "restaurantes.estado.por_aprobar" },
  { id: "transferencia", clave: "restaurantes.pedidos.transferencia.filtro" },
  { id: "pending", clave: "restaurantes.estado.pending" },
  { id: "preparando", clave: "restaurantes.estado.preparando" },
  { id: "listo_para_recoger", clave: "restaurantes.estado.listo_para_recoger" },
  { id: "no_recogido", clave: "restaurantes.estado.no_recogido" },
  { id: "problema", clave: "restaurantes.estado.problema" },
];

/** Minutos que se le dan a una entrega al confirmar el envio (igual que el original). */
const MINUTOS_ENTREGA_ESTIMADA = 35;
/** Cada cuanto se consulta la lista de programados (la consulta promueve al servidor los que ya les toca). */
const PROGRAMADOS_REVISION_MS = 60_000;

/** Cada cuánto consulta el panel los pedidos nuevos para la auto-impresión de cocina. */
const AUTO_IMPRESION_INTERVALO_MS = 20_000;

function storageLocal(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Enlace directo desde Inicio: `?filtro=transferencia` abre las transferencias por verificar. */
function filtroDeEnlace(): FiltroRecibidas {
  return typeof window !== "undefined" && new URLSearchParams(window.location.search).get("filtro") === "transferencia" ? "transferencia" : "todos";
}

export function PedidosPage({ apiBaseUrl, token, propertyId, orgSlug, role, capacidades, operador, nombreSucursal }: RestaurantesShellContext) {
  const t = useT(restaurantesComun, restaurantesPedidos, nav);
  const [vista, setVista] = useState<Vista>("recibidas");
  const [filtro, setFiltro] = useState<FiltroRecibidas>(() => (capacidades?.transferencias === false ? "todos" : filtroDeEnlace()));
  // Transferencias que nadie ha revisado (número del filtro). `null` = no se sabe: el filtro sale sin número.
  const [porVerificar, setPorVerificar] = useState<number | null>(null);
  // Una cuenta que no recibe transferencias no ve su filtro ni las consulta. Sin el dato, todo sigue como siempre.
  const conTransferencias = capacidades?.transferencias !== false;
  // Lo que se consulta segun la pildora y el chip activos.
  const status: PestanaPedidos | "por_aprobar" = vista === "enviadas" ? "en_camino" : vista === "programadas" ? "programados" : filtro;
  const [orders, setOrders] = useState<readonly OrderSummary[] | null>(null);
  /** Cuántos hay por estado, de la última vez que se leyeron todos; `null` en uno = hay más de los que caben en una página. */
  const [conteos, setConteos] = useState<Partial<Record<FiltroRecibidas, number | null>>>({});
  const fotos = useFotosCatalogo(apiBaseUrl, token, propertyId);
  const angosto = useAngosto();
  // En el teléfono el mapa ocupaba una pantalla entera después de dos pedidos: se abre cuando se pide.
  const [rutaAbierta, setRutaAbierta] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changingId, setChangingId] = useState<string | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  // Detalle a pagina completa: vive en la direccion (?pedido=); «Volver» y «Atrás» regresan a la lista.
  const { detalleId, abrir: abrirPedido, cambiar: cambiarPedido, cerrar: cerrarDetalle } = usePedidoAbierto();
  const [incidencia, setIncidencia] = useState<OrderSummary | null>(null);
  const [errorIncidencia, setErrorIncidencia] = useState<string | null>(null);
  const ultimoRevisionProgramados = useRef(0);
  // R-11: pestana Programados + tiempo real (sondeo). `programadosDisponible=false` = base sin la migracion 034.
  const [programados, setProgramados] = useState<readonly OrderSummary[] | null>(null);
  const [programadosDisponible, setProgramadosDisponible] = useState(true);
  // Autopiloto (migracion 050): pestana "Por aprobar" (pedido grande, cancelacion pedida por el cliente, quejas con compensacion) y reglas por sucursal.
  const [aprobaciones, setAprobaciones] = useState<SolicitudesRespuesta | null>(null);
  const [autoConfig, setAutoConfig] = useState<AutopilotoConfigRespuesta | null>(null);
  // QA-restaurantes-R2-botones-02: si la carga de las reglas falla, el dialogo muestra el error con Reintentar en vez de 'Cargando reglas…' eterno.
  const [autoConfigError, setAutoConfigError] = useState<string | null>(null);
  const [reglasAbiertas, setReglasAbiertas] = useState(false);
  // Historial de transiciones del pedido (A-03): quien lo movio, cuando y por que.
  const [historialDe, setHistorialDe] = useState<OrderSummary | null>(null);
  // Tiempo prometido hoy por canal (aprendido de las entregas de la franja, nunca menos que el piso del dueno). Un fallo solo oculta la linea.
  const [tiempos, setTiempos] = useState<{ readonly domicilio: TiempoPrometido; readonly recoger: TiempoPrometido } | null>(null);
  // Cancelar un pedido exige un motivo de la lista cerrada (taxonomia de cancelacion): el dialogo guarda el pedido a cancelar.
  const [cancelando, setCancelando] = useState<OrderSummary | null>(null);
  const [errorCancelar, setErrorCancelar] = useState<string | null>(null);
  const [sonido, setSonido] = useState<boolean>(() => leerSonido(storageLocal(), orgSlug, propertyId));
  // R-16: la preferencia de la persona (Avisos) manda sobre la casilla local: con el aviso de pedido nuevo o su sonido apagados no suena.
  // Sin respuesta (base sin migrar, error de red) conserva el comportamiento de siempre.
  const [sonidoPermitido, setSonidoPermitido] = useState<boolean>(true);
  const [nuevosAviso, setNuevosAviso] = useState<number>(0);
  const [ahoraMs, setAhoraMs] = useState<number>(() => Date.now());
  const pendientesVistos = useRef<ReadonlySet<string> | null>(null);
  // Fase 12 — hallazgo de auditoría (severidad ALTA, "asignar repartidor a un pedido
  // no tiene UI"): lista de repartidores REALES de la organización (ver
  // admin-staff.ts::GET .../admin/staff/repartidores) para poblar el selector de abajo.
  // Estado separado de `orders`/`error` a propósito: si este fetch falla, el selector
  // simplemente no aparece -- nunca debe tumbar la lista de pedidos, que es la función
  // principal de esta página.
  const [repartidores, setRepartidores] = useState<readonly RepartidorMember[] | null>(null);
  const [repartidoresError, setRepartidoresError] = useState<string | null>(null);
  const [assigningId, setAssigningId] = useState<string | null>(null);
  // Autopiloto (semiautomatico): repartidor SUGERIDO por el servidor para los pedidos a domicilio en preparando sin repartidor.
  // Solo sugiere: asignar es un clic del gerente (el mismo PATCH assign-repartidor). Si el fetch falla no se muestra nada.
  const [sugeridos, setSugeridos] = useState<Readonly<Record<string, RepartidorSugerido>>>({});
  // Estado de la comanda al POS de cada pedido de la lista (lectura liviana, solo ids). Sin respuesta (base sin migrar, error de red) no se pinta
  // ninguna insignia: nunca bloquea ni tumba la lista de pedidos.
  const [comandaEstados, setComandaEstados] = useState<Readonly<Record<string, EstadoComandaWire>>>({});
  // Insignia "En POS" / "Capturar a mano" / "Falló": se consulta cada vez que cambia el conjunto de pedidos visibles.
  const idsVisibles = orders ? [...new Set(orders.map((o) => o.id))].join(",") : "";
  useEffect(() => {
    if (idsVisibles === "") {
      setComandaEstados({});
      return;
    }
    let cancelado = false;
    fetchEstadosComandaPorPedido(fetch, apiBaseUrl, token, propertyId, idsVisibles.split(","))
      .then((r) => !cancelado && setComandaEstados(r.disponible ? r.estados : {}))
      .catch(() => !cancelado && setComandaEstados({}));
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, idsVisibles]);
  // Aviso OPCIONAL por WhatsApp al marcar "listo para recoger" (por defecto sí avisa; el staff puede apagarlo
  // por pedido, p. ej. si el cliente ya está en mostrador).
  const [sinAvisoPorPedido, setSinAvisoPorPedido] = useState<ReadonlySet<string>>(new Set());

  // PM PR-7 -- ticket de cocina imprimible. El estado de impresión (auto-impresión por
  // sucursal, pedidos ya impresos, reimpresiones) vive en el navegador que imprime; no
  // hay cola en el servidor (ver lib/ticket-cocina-prefs.ts).
  const [prefs, setPrefs] = useState<PrefsTicketCocina>(() => {
    const st = storageLocal();
    return st ? leerPrefs(st, orgSlug, propertyId) : PREFS_VACIAS;
  });
  const prefsRef = useRef(prefs);
  const [vistaPrevia, setVistaPrevia] = useState<{ ticket: TicketCocina; orderId: string } | null>(null);
  const [avisoImpresion, setAvisoImpresion] = useState<string | null>(null);
  const autoEnCurso = useRef(false);
  // `load` cambia con el filtro de estado; el ciclo de auto-impresión debe refrescar
  // siempre con el filtro vigente, no con el del momento en que se activó.
  const loadRef = useRef<(silencioso?: boolean) => Promise<void>>(async () => undefined);
  const errorDeCarga = useRef(false);
  // Generacion de la carga vigente (QA-restaurantes-R1-botones-01): una respuesta vieja (p. ej. la lenta de "Todos" tras
  // elegir "Preparando") se descarta en vez de pisar la lista de la pestana actual.
  const cargaGenRef = useRef(0);

  function actualizarPrefs(next: PrefsTicketCocina): void {
    prefsRef.current = next;
    setPrefs(next);
    const st = storageLocal();
    if (st) guardarPrefs(st, orgSlug, propertyId, next);
  }

  // Al cambiar de sucursal u organización se recargan las preferencias de ESA sucursal.
  useEffect(() => {
    const st = storageLocal();
    const cargadas = st ? leerPrefs(st, orgSlug, propertyId) : prefsRef.current;
    prefsRef.current = cargadas;
    setPrefs(cargadas);
  }, [orgSlug, propertyId]);

  // Las preferencias de impresion viven en localStorage y las comparten todas las pestanas del equipo: antes de
  // decidir/escribir se re-leen (QA-restaurantes-R1-caos-18) para no pisar lo que otra pestana ya marco.
  function prefsActuales(): PrefsTicketCocina {
    const st = storageLocal();
    return st ? leerPrefs(st, orgSlug, propertyId) : prefsRef.current;
  }

  // Otra pestana cambio las preferencias (auto-impresion, pedidos ya impresos): la copia en memoria las sigue.
  useEffect(() => {
    const clave = clavePrefsTicketCocina(orgSlug, propertyId);
    function alCambiarStorage(e: StorageEvent): void {
      if (e.key !== clave) return;
      const st = storageLocal();
      if (!st) return;
      const cargadas = leerPrefs(st, orgSlug, propertyId);
      prefsRef.current = cargadas;
      setPrefs(cargadas);
    }
    window.addEventListener("storage", alCambiarStorage);
    return () => window.removeEventListener("storage", alCambiarStorage);
  }, [orgSlug, propertyId]);

  // Sin POS, imprimir el ticket es lo que habilita la aceptacion automatica (QA R2 features-05): se avisa al servidor de cada pedido PENDIENTE impreso.
  // Es de mejor esfuerzo: si falla, el ticket ya salio y el pedido sigue pendiente (se acepta a mano); se dice, no se calla.
  async function avisarTicketsImpresos(pedidos: readonly OrderSummary[]): Promise<void> {
    const pendientes = pedidos.filter((o) => o.status === "pending");
    const resultados = await Promise.allSettled(pendientes.map((o) => registrarTicketImpreso(fetch, apiBaseUrl, token, propertyId, o.id)));
    if (resultados.some((r) => r.status === "rejected")) {
      setAvisoImpresion(t("restaurantes.pedidos.aviso.ticketSinSistema"));
    }
  }

  function imprimirPedido(order: OrderSummary): void {
    const base = prefsActuales();
    const yaImpreso = base.impresos.includes(order.id);
    const reimpresion = yaImpreso ? (base.reimpresiones[order.id] ?? 0) + 1 : 0;
    const ok = imprimirTicketsCocina([construirTicketCocina(order, { reimpresion })]);
    if (!ok) {
      setAvisoImpresion(t("restaurantes.pedidos.aviso.impresionNoAbrio"));
      return;
    }
    setAvisoImpresion(null);
    actualizarPrefs(yaImpreso ? registrarReimpresion(base, order.id) : marcarImpresos(base, [order.id]));
    void avisarTicketsImpresos([order]);
  }

  async function activarAutoImpresion(): Promise<void> {
    const st = storageLocal();
    if (!st || !storageDisponible(st)) {
      setAvisoImpresion(t("restaurantes.pedidos.aviso.autoSinAlmacenamiento"));
      return;
    }
    try {
      // Solo esta sucursal (branchId): sin él el API devuelve todo el alcance de la membresía.
      // Línea base: lo que ya está pendiente NO se imprime solo (evita vomitar el rezago).
      const page = await fetchOrders(fetch, apiBaseUrl, token, propertyId, { status: "pending", limit: 50, branchId: propertyId });
      actualizarPrefs({ ...marcarImpresos(prefsActuales(), page.orders.map((o) => o.id)), autoImprimir: true });
      setAvisoImpresion(null);
    } catch (err) {
      setAvisoImpresion(err instanceof Error ? err.message : t("restaurantes.pedidos.aviso.autoNoActivo"));
    }
  }

  function desactivarAutoImpresion(): void {
    actualizarPrefs({ ...prefsActuales(), autoImprimir: false });
  }

  // Polling del panel como "cola de impresión": solo mientras esta pantalla está abierta
  // y la auto-impresión está activa en esta sucursal.
  useEffect(() => {
    if (!prefs.autoImprimir) return;
    let cancelado = false;
    async function ciclo() {
      if (autoEnCurso.current) return;
      autoEnCurso.current = true;
      try {
        const page = await fetchOrders(fetch, apiBaseUrl, token, propertyId, { status: "pending", limit: 50, branchId: propertyId });
        if (cancelado) return;
        const st = storageLocal();
        // Reclamo entre pestanas: solo se imprimen los pedidos que NINGUNA pestana del equipo habia marcado ya.
        const candidatos = pedidosPorImprimir(page.orders, new Set(prefsActuales().impresos));
        if (candidatos.length === 0) return;
        const reclamados = st
          ? new Set(await conCandadoDeImpresion(orgSlug, propertyId, () => reclamarImpresion(st, orgSlug, propertyId, candidatos.map((o) => o.id))))
          : new Set(candidatos.map((o) => o.id));
        if (cancelado) {
          if (st && reclamados.size > 0) liberarReclamo(st, orgSlug, propertyId, [...reclamados]);
          return;
        }
        const nuevos = candidatos.filter((o) => reclamados.has(o.id));
        if (st) {
          const frescas = leerPrefs(st, orgSlug, propertyId);
          prefsRef.current = frescas;
          setPrefs(frescas);
        }
        if (nuevos.length === 0) return;
        if (imprimirTicketsCocina(nuevos.map((o) => construirTicketCocina(o)))) {
          if (!st) actualizarPrefs(marcarImpresos(prefsRef.current, nuevos.map((o) => o.id)));
          setAvisoImpresion(null);
          await avisarTicketsImpresos(nuevos);
          void loadRef.current();
        } else {
          if (st) {
            liberarReclamo(st, orgSlug, propertyId, nuevos.map((o) => o.id));
            const frescas = leerPrefs(st, orgSlug, propertyId);
            prefsRef.current = frescas;
            setPrefs(frescas);
          }
          setAvisoImpresion(t("restaurantes.pedidos.aviso.autoNoAbrio"));
        }
      } catch (err) {
        if (!cancelado) setAvisoImpresion(t("restaurantes.pedidos.aviso.autoSinConexion", { detalle: err instanceof Error ? err.message : t("restaurantes.pedidos.aviso.autoErrorConsulta") }));
      } finally {
        autoEnCurso.current = false;
      }
    }
    const id = window.setInterval(() => void ciclo(), AUTO_IMPRESION_INTERVALO_MS);
    return () => {
      cancelado = true;
      window.clearInterval(id);
    };
  }, [prefs.autoImprimir, apiBaseUrl, token, propertyId, orgSlug]);

  /** Aprobaciones pendientes de la sucursal (tambien alimentan la insignia de la pestana). Un fallo nunca tumba la lista de pedidos. */
  async function loadAprobaciones() {
    try {
      const r = await fetchSolicitudes(fetch, apiBaseUrl, token, propertyId, "pendiente");
      // Una respuesta que no tiene la forma esperada (despliegue viejo) se trata como "no disponible", nunca rompe la pantalla.
      setAprobaciones(r && Array.isArray(r.solicitudes) ? r : { disponible: false, solicitudes: [] });
    } catch {
      setAprobaciones((previa) => previa ?? { disponible: false, solicitudes: [] });
    }
  }

  /** Transferencias por verificar: la lista del filtro y su número salen de la misma lectura. Un fallo del número nunca tumba la lista de pedidos. */
  async function contarTransferencias(): Promise<void> {
    if (!conTransferencias) return;
    try {
      setPorVerificar((await fetchTransferenciasPorVerificar(fetch, apiBaseUrl, token, propertyId)).orders.length);
    } catch {
      setPorVerificar(null);
    }
  }

  async function loadTiempos() {
    try {
      const [domicilio, recoger] = await Promise.all([
        fetchTiempoPrometido(fetch, apiBaseUrl, token, propertyId, "domicilio"),
        fetchTiempoPrometido(fetch, apiBaseUrl, token, propertyId, "recoger"),
      ]);
      setTiempos(domicilio?.texto && recoger?.texto ? { domicilio, recoger } : null);
    } catch {
      setTiempos(null);
    }
  }

  async function loadAutoConfig() {
    setAutoConfigError(null);
    try {
      const r = await fetchAutopilotoConfig(fetch, apiBaseUrl, token, propertyId);
      const valida = r?.config && Array.isArray(r.plantillas);
      setAutoConfig(valida ? r : null);
      if (!valida) setAutoConfigError(t("restaurantes.pedidos.error.reglas"));
    } catch (err) {
      setAutoConfig(null);
      setAutoConfigError(err instanceof Error ? err.message : t("restaurantes.pedidos.error.reglas"));
    }
  }

  /** `silencioso` = refresco de fondo: no borra un aviso que la persona aun no lee, salvo el de una carga anterior que ya se recupero. */
  async function load(silencioso = false) {
    const gen = ++cargaGenRef.current;
    if (!silencioso || errorDeCarga.current) setError(null);
    errorDeCarga.current = false;
    void loadAprobaciones();
    try {
      if (status === "por_aprobar") {
        // La lista de aprobaciones ya se pidio arriba; no hay lista de pedidos en esta pestana.
        setOrders([]);
      } else if (status === "programados") {
        const page = await fetchScheduledOrders(fetch, apiBaseUrl, token, propertyId, { limit: 100 });
        if (gen !== cargaGenRef.current) return;
        setProgramadosDisponible(page.disponible);
        setProgramados(page.orders);
      } else if (status === "transferencia") {
        const page = await fetchTransferenciasPorVerificar(fetch, apiBaseUrl, token, propertyId);
        if (gen !== cargaGenRef.current) return;
        setOrders(page.orders);
        setPorVerificar(page.orders.length);
      } else if (status === "todos") {
        const pages = await Promise.all(RECIBIDAS_STATUSES.map((s) => fetchOrders(fetch, apiBaseUrl, token, propertyId, { status: s, limit: 50 })));
        if (gen !== cargaGenRef.current) return;
        const merged = pages.flatMap((p) => p.orders).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setOrders(merged);
        setConteos({ todos: pages.some((p) => p.nextCursor) ? null : merged.length, ...Object.fromEntries(RECIBIDAS_STATUSES.map((s, i) => [s, pages[i]!.nextCursor ? null : pages[i]!.orders.length])) });
        fijarLineaBase(pages[RECIBIDAS_STATUSES.indexOf("pending")]?.orders ?? []);
      } else {
        const page = await fetchOrders(fetch, apiBaseUrl, token, propertyId, { status, limit: 50 });
        if (gen !== cargaGenRef.current) return;
        setOrders(page.orders);
        if (status !== "en_camino") setConteos((c) => ({ ...c, [status]: page.nextCursor ? null : page.orders.length }));
        if (status === "pending") fijarLineaBase(page.orders);
      }
    } catch (err) {
      if (gen !== cargaGenRef.current) return;
      errorDeCarga.current = true;
      setError(err instanceof Error ? err.message : t("restaurantes.pedidos.error.pedidos"));
    }
  }

  // QA-restaurantes-R1-botones-02: la linea base de "pedidos ya vistos" parte de la lista que la pantalla YA cargo (lo que la
  // persona ya ve), no del primer sondeo: un pedido que entra entre la carga y el primer sondeo cuenta como nuevo (suena, sube
  // el contador y repinta la lista) en vez de quedar absorbido en silencio.
  function fijarLineaBase(pendientes: readonly OrderSummary[]): void {
    if (pendientesVistos.current === null) pendientesVistos.current = new Set(pendientes.map((o) => o.id));
  }

  loadRef.current = load;

  useEffect(() => {
    // QA-restaurantes-R2-botones-01: al cambiar de pestana o de sucursal se limpia la lista anterior; mientras carga se ve 'Cargando' y, si la
    // carga falla, solo el EstadoError (nunca tarjetas de otra pestana con sus botones activos).
    setOrders(null);
    setProgramados(null);
    setRutaAbierta(false);
    void load();
  }, [apiBaseUrl, token, propertyId, status]);

  useEffect(() => {
    void loadAutoConfig();
    void loadTiempos();
    void contarTransferencias();
  }, [apiBaseUrl, token, propertyId]);

  // Al cambiar de sucursal u organizacion se recarga la preferencia de sonido y se reinicia la linea base de
  // "pedidos ya vistos" (el primer sondeo no suena por el rezago).
  useEffect(() => {
    setSonido(leerSonido(storageLocal(), orgSlug, propertyId));
    pendientesVistos.current = null;
    setNuevosAviso(0);
  }, [orgSlug, propertyId]);

  // La preferencia se lee al montar y de nuevo cuando la pestana vuelve a estar visible: si owner/admin cambia el sonido de
  // esta persona desde Avisos, la pantalla de Pedidos lo recoge al volver a ella (sin recargar).
  useEffect(() => {
    let cancelado = false;
    const cargar = () => {
      fetchAvisos(fetch, apiBaseUrl, token, propertyId)
        .then((a) => {
          if (!cancelado) setSonidoPermitido(sonidoPedidoNuevoPermitido(a));
        })
        .catch(() => {
          if (!cancelado) setSonidoPermitido(true);
        });
    };
    const alVolver = () => {
      if (document.visibilityState === "visible") cargar();
    };
    cargar();
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      cancelado = true;
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [apiBaseUrl, token, propertyId]);

  // R-11 -- tiempo real por sondeo con backoff y pausa con la pestana oculta (ver lib/sondeo-pedidos.ts). Cada
  // consulta pide los pendientes (el servidor ademas promueve los programados vencidos) y recarga la lista visible: otra persona pudo
  // mover un pedido. Solo «Recibido» se ahorra la recarga, porque ya se compara con esa misma consulta de pendientes.
  const sondeo = useSondeoPedidos({
    clave: `${apiBaseUrl}|${propertyId}|${status}`,
    activo: true,
    baseMs: SONDEO_BASE_MS,
    consulta: async () => {
      const page = await fetchOrders(fetch, apiBaseUrl, token, propertyId, { status: "pending", limit: 50 });
      const ids = page.orders.map((o) => o.id);
      const previos = pendientesVistos.current;
      const nuevos = idsNuevos(previos, ids);
      const cambio = previos !== null && (nuevos.length > 0 || previos.size !== ids.length);
      pendientesVistos.current = new Set(ids);
      setAhoraMs(Date.now());
      if (nuevos.length > 0) {
        setNuevosAviso((n) => n + nuevos.length);
        if (sonido && sonidoPermitido) reproducirAviso();
      }
      // La consulta de programados la promueve el servidor (los que ya les toca entrar a cocina pasan a «Recibido»): se revisa cada minuto
      // en cualquier pildora, como el original, y si promovio alguno se recarga la lista.
      let promovio = false;
      if (status !== "programados" && Date.now() - ultimoRevisionProgramados.current >= PROGRAMADOS_REVISION_MS) {
        ultimoRevisionProgramados.current = Date.now();
        if (status === "transferencia") promovio = true;
        else void contarTransferencias();
        try {
          const sp = await fetchScheduledOrders(fetch, apiBaseUrl, token, propertyId, { limit: 100 });
          setProgramadosDisponible(sp.disponible);
          setProgramados(sp.orders);
          promovio ||= sp.promovidos.length > 0;
        } catch {
          // Mejor esfuerzo: un fallo aqui nunca tumba el sondeo de los pendientes.
        }
      }
      if (cambio || promovio || (status !== "pending" && status !== "por_aprobar")) await loadRef.current(true);
      else void loadAprobaciones();
    },
  });

  async function loadRepartidores() {
    setRepartidoresError(null);
    try {
      setRepartidores(await fetchRepartidores(fetch, apiBaseUrl, token, propertyId));
    } catch (err) {
      setRepartidores(null);
      setRepartidoresError(err instanceof Error ? err.message : t("restaurantes.pedidos.error.repartidores"));
    }
  }

  useEffect(() => {
    void loadRepartidores();
  }, [apiBaseUrl, token, propertyId]);

  // Pide las sugerencias de los pedidos visibles que las admiten (a domicilio, preparando, sin repartidor) cada vez que cambia la lista.
  useEffect(() => {
    const ids = (orders ?? []).filter((o) => o.status === "preparando" && o.canal !== "recoger" && !o.assignedRepartidorId).map((o) => o.id);
    if (ids.length === 0) {
      setSugeridos({});
      return;
    }
    let cancelado = false;
    fetchRepartidorSugerido(fetch, apiBaseUrl, token, propertyId, ids.slice(0, 30))
      .then((r) => {
        if (!cancelado) setSugeridos(r);
      })
      .catch(() => {
        if (!cancelado) setSugeridos({});
      });
    return () => {
      cancelado = true;
    };
  }, [orders, apiBaseUrl, token, propertyId]);

  async function aplicarCambioEstado(order: OrderSummary, nextStatus: OrderStatus, extra: { readonly motivo?: MotivoCancelacion; readonly incidentNote?: string } = {}): Promise<boolean> {
    setChangingId(order.id);
    setError(null);
    try {
      const sinAviso = nextStatus === "listo_para_recoger" && sinAvisoPorPedido.has(order.id);
      await updateOrderStatus(fetch, apiBaseUrl, token, propertyId, order.id, nextStatus, {
        ...(sinAviso ? { notifyCustomer: false } : {}),
        ...(extra.motivo ? { motivo: extra.motivo } : {}),
        ...(extra.incidentNote !== undefined ? { incidentNote: extra.incidentNote } : {}),
      });
      await load();
      return true;
    } catch (err) {
      const mensaje = err instanceof Error ? err.message : t("restaurantes.pedidos.error.cambiarEstado");
      setError(mensaje);
      if (extra.motivo) setErrorCancelar(mensaje);
      if (extra.incidentNote !== undefined) setErrorIncidencia(mensaje);
      // Si otra persona ya lo movio, la fila vieja no se queda ofreciendo la misma accion.
      void load(true);
      return false;
    } finally {
      setChangingId(null);
    }
  }

  // "cancelado" es el unico estado terminal negativo (se pierde el pedido): nunca se cancela de un clic. El servidor exige un motivo de la lista
  // cerrada, asi que el dialogo («¿Cancelar este pedido?») lo pide y solo al confirmar se llama al API.
  async function handleChangeStatus(order: OrderSummary, nextStatus: OrderStatus) {
    if (nextStatus === "cancelado") {
      setErrorCancelar(null);
      setCancelando(order);
      return;
    }
    const ok = await aplicarCambioEstado(order, nextStatus);
    if (ok && nextStatus === "entregado") notify.success(t("restaurantes.pedidos.exito.entregado", { folio: etiquetaFolio(order) }));
  }

  // «Confirmar envío» (repo suelto): asigna al repartidor Y manda el pedido a reparto. Respeta la maquina de estados real: solo un pedido en
  // `preparando` sale «en camino» (primero pasa por cocina); en `pending` solo se asigna el repartidor y el envio se confirma despues.
  async function handleDespachar(order: OrderSummary, repartidorId: string): Promise<boolean> {
    if (!repartidorId) return false;
    setAssigningId(order.id);
    setError(null);
    try {
      const sale = order.status === "preparando";
      const estimada = sale ? new Date(Date.now() + MINUTOS_ENTREGA_ESTIMADA * 60_000).toISOString() : undefined;
      await assignRepartidor(fetch, apiBaseUrl, token, propertyId, order.id, repartidorId, estimada);
      if (sale) await updateOrderStatus(fetch, apiBaseUrl, token, propertyId, order.id, "en_camino");
      if (sale) {
        notify.success(t("restaurantes.pedidos.exito.enviado", { folio: etiquetaFolio(order) }));
        setVista("enviadas");
        setSelectedOrderId(order.id);
      } else {
        notify.success(t("restaurantes.pedidos.exito.asignado", { folio: etiquetaFolio(order) }));
      }
      await load();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.pedidos.error.despachar"));
      // El repartidor ya pudo quedar asignado aunque el cambio de estado fallara: se recarga para no mostrar un estado viejo.
      void load();
      return false;
    } finally {
      setAssigningId(null);
    }
  }

  async function handleListo(order: OrderSummary): Promise<void> {
    setChangingId(order.id);
    setError(null);
    try {
      await marcarListo(fetch, apiBaseUrl, token, propertyId, order.id);
      notify.success(t("restaurantes.pedidos.exito.listo", { folio: etiquetaFolio(order) }));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.pedidos.error.listo"));
    } finally {
      setChangingId(null);
    }
  }

  const transferencia = useRevisarTransferencia({ apiBaseUrl, token, propertyId }, () => {
    void loadRef.current();
    void contarTransferencias();
  });

  function abrirDetalle(order: OrderSummary): void {
    setSelectedOrderId(order.id);
    abrirPedido(order.id);
  }
  // Foco: al volver (boton o «Atrás») regresa a la fila que abrio el detalle (no se pierde en <body>).
  const volverAFila = useRef<string | null>(null);
  useEffect(() => {
    const id = volverAFila.current;
    volverAFila.current = detalleId;
    if (detalleId !== null || id === null) return;
    const fila = document.querySelector<HTMLElement>(`[data-testid="pedido-${CSS.escape(id)}"], [data-testid="programado-${CSS.escape(id)}"]`);
    const objetivo = fila?.querySelector<HTMLElement>("button") ?? fila;
    if (objetivo) {
      if (!objetivo.matches("button, a, [tabindex]")) objetivo.setAttribute("tabindex", "-1");
      objetivo.focus({ preventScroll: true });
    }
  }, [detalleId, vista]);

  // ---- Derivados de la vista ----
  const listaVisible: readonly OrderSummary[] = vista === "programadas" ? (programados ?? []).filter((o) => sigueProgramado(o, ahoraMs)) : (orders ?? []);
  // Antes de tener la lista no se dice ningún total (un «0» afirmaría que no hay pedidos).
  const conteo = status === "por_aprobar" ? (aprobaciones?.solicitudes.length ?? null) : (vista === "programadas" ? programados : orders) === null ? null : listaVisible.length;
  // La fila seleccionada (la ultima abierta o despachada; si no, la primera) alimenta el mapa «Entrega en curso».
  const seleccionado = listaVisible.find((o) => o.id === selectedOrderId) ?? listaVisible[0] ?? null;
  const repartidorDe = (o: OrderSummary | null): string | null => {
    const r = o?.assignedRepartidorId ? repartidores?.find((x) => x.id === o.assignedRepartidorId) : undefined;
    return r ? r.fullName || r.email : null;
  };
  const cargandoLista = vista === "programadas" ? programados === null : orders === null;
  const porAprobar = aprobaciones?.solicitudes.length ?? 0;
  const textoTiempos = tiempos
    ? t(tiempos.domicilio.saturacion !== "normal" || tiempos.recoger.saturacion !== "normal" ? "restaurantes.pedidos.tiempos.altaCarga" : "restaurantes.pedidos.tiempos.normal", {
        domicilio: tiempos.domicilio.texto,
        recoger: tiempos.recoger.texto,
        origen: t(tiempos.domicilio.origen === "aprendido" || tiempos.recoger.origen === "aprendido" ? "restaurantes.pedidos.tiempos.aprendido" : "restaurantes.pedidos.tiempos.fijo"),
      })
    : null;
  const estadoActualizacion = sondeo.pausado
    ? t("restaurantes.pedidos.sondeo.pausa")
    : sondeo.fallosSeguidos > 0
      ? t("restaurantes.pedidos.sondeo.sinConexion", { s: Math.round(sondeo.proximoEnMs / 1000) })
      : sondeo.ultimaActualizacion === null && conteo !== null
        ? t("restaurantes.pedidos.sondeo.automatico", { s: SONDEO_BASE_MS / 1000 })
        : t("restaurantes.pedidos.sondeo.cada", { actualizado: etiquetaActualizado(sondeo.ultimaActualizacion, ahoraMs), s: SONDEO_BASE_MS / 1000 });
  const vacioTexto = t(vista === "enviadas" ? "restaurantes.pedidos.vacio.enCamino" : filtro === "transferencia" ? "restaurantes.pedidos.transferencia.vacio" : filtro === "todos" ? "restaurantes.pedidos.vacio.porDespachar" : "restaurantes.pedidos.vacio.filtro");
  // A la vista solo los filtros que tienen pedidos (y el elegido), con su número; los vacíos y los que no se han contado, en «Más filtros».
  const numeroDe = (id: FiltroRecibidas): number | null | undefined => (id === "por_aprobar" ? (aprobaciones ? porAprobar : undefined) : id === "transferencia" ? (porVerificar ?? undefined) : conteos[id]);
  const filtros = CHIPS_RECIBIDAS.filter((c) => conTransferencias || c.id !== "transferencia");
  const aLaVista = (id: FiltroRecibidas): boolean => id === "todos" || id === filtro || numeroDe(id) === null || (numeroDe(id) ?? 0) > 0;
  const guardados = filtros.filter((c) => !aLaVista(c.id));
  const deHoy = listaVisible.filter((o) => !esDeOtroDia(o, ahoraMs));
  const grupos = [
    { id: "hoy", titulo: null, filas: deHoy },
    { id: "otros", titulo: t("restaurantes.pedidos.otrosDias", { count: listaVisible.length - deHoy.length, n: listaVisible.length - deHoy.length }), filas: listaVisible.filter((o) => esDeOtroDia(o, ahoraMs)) },
  ].filter((g) => g.filas.length > 0);
  const IconoVacio = vista === "enviadas" ? Truck : Package;

  return (
    <PageContainer>
      {detalleId ? null : (
        <PageHeader
          titulo={t("restaurantes.pedidos.titulo")}
          descripcion={<span data-testid="total-pedidos">{conteo === null ? "\u00a0" : t("restaurantes.pedidos.total", { n: conteo })}</span>}
          acciones={
            <>
            {OPERACION_PANEL_ACTIVO && puedeEn(role, "pedidos.capturar") && (
              <Button asChild variant="outline">
                <Link to={`/restaurantes/${orgSlug}/operacion`}>
                  <Inbox aria-hidden="true" />
                  {t("nav.cola")}
                </Link>
              </Button>
            )}
            <HerramientasPedidos
              estadoActualizacion={estadoActualizacion}
              atencion={sondeo.pausado || sondeo.fallosSeguidos > 0}
              consultando={sondeo.consultando}
              onActualizar={() => sondeo.refrescar()}
              nuevos={nuevosAviso}
              sonido={sonido}
              sonidoPermitido={sonidoPermitido}
              onSonido={(activo) => {
                setSonido(activo);
                guardarSonido(storageLocal(), orgSlug, propertyId, activo);
                if (activo) reproducirAviso();
              }}
              autoImprimir={prefs.autoImprimir}
              onAutoImprimir={(activo) => (activo ? void activarAutoImpresion() : desactivarAutoImpresion())}
              intervaloAutoImpresionS={AUTO_IMPRESION_INTERVALO_MS / 1000}
              onReglas={role === "owner" || role === "admin" ? () => setReglasAbiertas(true) : null}
              tiempoPrometido={textoTiempos}
            />
            </>
          }
        />
      )}

      {detalleId ? (
        <PedidoDetalle
          apiBaseUrl={apiBaseUrl}
          token={token}
          propertyId={propertyId}
          orderId={detalleId}
          repartidores={repartidores}
          onVolver={cerrarDetalle}
          onSelect={cambiarPedido}
          onHistorial={setHistorialDe}
          onTransferencia={() => {
            void loadRef.current();
            void contarTransferencias();
          }}
          onEnvioRevisado={() => void loadRef.current()}
        />
      ) : (
        <>
          {/* En el teléfono todo va en una sola línea que se desliza: el primer pedido se ve sin bajar. */}
          <div className="toolbar [scrollbar-width:none] max-[700px]:-mx-3.5 max-[700px]:-mb-2 max-[700px]:w-[calc(100%+28px)] max-[700px]:[mask-image:linear-gradient(90deg,#000_calc(100%-28px),transparent)] max-[700px]:!flex-nowrap max-[700px]:overflow-x-auto max-[700px]:px-3.5">
            <div role="tablist" aria-label={t("restaurantes.pedidos.vista.aria")} className="periodos mb-0 shrink-0">
              {VISTAS.map(({ id, clave }) => (
                <button key={id} type="button" role="tab" aria-selected={vista === id} onClick={() => setVista(id)} className={vista === id ? "on" : undefined}>
                  {t(clave)}
                </button>
              ))}
            </div>
            {vista === "recibidas" && (
              <div className="flex min-w-0 flex-wrap items-center gap-2 max-[700px]:shrink-0 max-[700px]:flex-nowrap max-[700px]:[&_.chip]:shrink-0 max-[700px]:[&_.chips]:flex-nowrap">
              <Chips
                etiqueta={t("restaurantes.pedidos.filtro.aria")}
                valor={filtro}
                onCambia={setFiltro}
                items={filtros.filter((c) => aLaVista(c.id)).map((c) => ({ id: c.id, texto: t(c.clave), n: numeroDe(c.id) || null }))}
              />
              {guardados.length > 0 ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" className="chip shrink-0" data-testid="mas-filtros">
                      {t("restaurantes.pedidos.filtro.mas")}
                      <ChevronDown aria-hidden="true" className="size-3.5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    {guardados.map((c) => (
                      <DropdownMenuItem key={c.id} onSelect={() => setFiltro(c.id)}>
                        {t(c.clave)}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
              </div>
            )}
          </div>

          {avisoImpresion && (
            <p role="alert" className="m-0 text-xs text-destructive">
              {avisoImpresion}
            </p>
          )}
          {error && <EstadoError mensaje={error} onReintentar={() => void load()} />}
          {repartidoresError && (
            <p role="alert" className="m-0 text-xs text-destructive">
              {t("restaurantes.pedidos.error.listaRepartidores")}
            </p>
          )}

          {status === "por_aprobar" ? (
            <AprobacionesPanel
              datos={aprobaciones}
              ahoraMs={ahoraMs}
              apiBaseUrl={apiBaseUrl}
              token={token}
              propertyId={propertyId}
              puedeCancelar={operador?.cancelar !== false}
              topeDescuentoPct={autoConfig?.config.compensacionTopePct ?? 20}
              onResuelta={async () => {
                await loadAprobaciones();
                await loadRef.current();
              }}
            />
          ) : cargandoLista ? (
            !error && (
              <EstadoCargando variante="tarjeta" etiqueta={t(vista === "programadas" ? "restaurantes.pedidos.cargandoProgramados" : "restaurantes.pedidos.cargando")} />
            )
          ) : vista === "programadas" ? (
            <ProgramadosPanel
              orders={programados ?? []}
              disponible={programadosDisponible}
              ahoraMs={ahoraMs}
              fotos={fotos}
              changingId={changingId}
              onAbrir={abrirDetalle}
              onAdelantar={(o) => void handleChangeStatus(o, "pending")}
              onCancelar={operador?.cancelar === false ? undefined : (o) => void handleChangeStatus(o, "cancelado")}
            />
          ) : (
            <div className={listaVisible.length === 0 ? "grid" : "grid g21 items-start"}>
              <Tarjeta variante="flush" etiqueta={t(VISTAS.find((v) => v.id === vista)!.clave)}>
                {listaVisible.length === 0 ? (
                  <EstadoVacio
                    icon={IconoVacio}
                    imagen={vista === "enviadas" ? "moto" : filtro === "todos" ? "comanda" : undefined}
                    accion={vista === "recibidas" && filtro !== "todos" ? (
                      <Button type="button" variant="outline" size="sm" onClick={() => setFiltro("todos")}>
                        {t("restaurantes.pedidos.vacio.quitarFiltros")}
                      </Button>
                    ) : undefined}
                    titulo={vacioTexto} mensaje={t(status === "transferencia" ? "restaurantes.pedidos.transferencia.vacioAyuda" : vista === "enviadas" ? "restaurantes.pedidos.vacio.ayudaEnCamino" : filtro === "todos" || filtro === "pending" ? "restaurantes.pedidos.vacio.ayuda" : "restaurantes.pedidos.vacio.ayudaFiltro")} />
                ) : (
                  <div>
                    {grupos.map((g) => (
                      <Fragment key={g.id}>
                        {g.titulo ? (
                          <h3 className="border-b border-border bg-muted/40 px-[18px] py-2 text-xs font-semibold text-muted-foreground" data-testid="pedidos-otros-dias">
                            {g.titulo}
                          </h3>
                        ) : null}
                        {g.filas.map((o) => (
                          <FilaPedido
                            key={o.id}
                            order={o}
                            operador={operador}
                            vista={vista === "enviadas" || o.status === "en_camino" ? "enviadas" : "recibidas"}
                            revisandoTransferencias={status === "transferencia"}
                            onTransferencia={(order, estado) => void transferencia.revisar(order, estado)}
                            onListo={(order) => void handleListo(order)}
                            seleccionado={seleccionado?.id === o.id}
                            ahoraMs={ahoraMs}
                            fotos={fotos}
                            orgSlug={orgSlug}
                            nombreSucursal={nombreSucursal}
                            repartidores={repartidores}
                            sugerido={sugeridos[o.id]}
                            comandaEstado={comandaEstados[o.id]}
                            impreso={prefs.impresos.includes(o.id)}
                            ocupado={changingId === o.id || assigningId === o.id || transferencia.ocupado === o.id}
                            sinAviso={sinAvisoPorPedido.has(o.id)}
                            onSinAviso={(sin) =>
                              setSinAvisoPorPedido((prev) => {
                                const next = new Set(prev);
                                if (sin) next.add(o.id);
                                else next.delete(o.id);
                                return next;
                              })
                            }
                            onAbrir={abrirDetalle}
                            onMarcar={(order, st) => void handleChangeStatus(order, st)}
                            onIncidencia={(order) => {
                              setErrorIncidencia(null);
                              setIncidencia(order);
                            }}
                            onCancelar={(order) => void handleChangeStatus(order, "cancelado")}
                            onDespachar={handleDespachar}
                            onImprimir={imprimirPedido}
                            onVistaPrevia={(order) => setVistaPrevia({ ticket: construirTicketCocina(order, { reimpresion: prefs.impresos.includes(order.id) ? (prefs.reimpresiones[order.id] ?? 0) + 1 : 0 }), orderId: order.id })}
                            onHistorial={setHistorialDe}
                          />
                        ))}
                      </Fragment>
                    ))}
                  </div>
                )}
              </Tarjeta>
              {seleccionado && angosto ? (
                <Button type="button" variant="outline" className="h-11 w-full" aria-expanded={rutaAbierta} onClick={() => setRutaAbierta((v) => !v)} data-testid="ver-ruta">
                  <MapPin aria-hidden="true" />
                  <span className="min-w-0 truncate">{rutaAbierta ? t("restaurantes.pedidos.ocultarRuta") : t("restaurantes.pedidos.verRuta", { cliente: seleccionado.customerName })}</span>
                </Button>
              ) : null}
              {seleccionado && (!angosto || rutaAbierta) && <MapaEntrega apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} order={seleccionado} repartidorNombre={repartidorDe(seleccionado)} />}
            </div>
          )}
        </>
      )}

      {transferencia.dialogo}

      <TicketCocinaDialog
        ticket={vistaPrevia?.ticket ?? null}
        onClose={() => setVistaPrevia(null)}
        etiquetaImprimir={t(vistaPrevia && prefs.impresos.includes(vistaPrevia.orderId) ? "restaurantes.pedidos.reimprimir" : "restaurantes.pedidos.imprimir")}
        onImprimir={() => {
          const o = orders?.find((x) => x.id === vistaPrevia?.orderId);
          if (o) imprimirPedido(o);
          setVistaPrevia(null);
        }}
      />

      <IncidenciaDialogo
        order={incidencia}
        enCurso={changingId !== null && changingId === incidencia?.id}
        error={errorIncidencia}
        onCerrar={() => setIncidencia(null)}
        onConfirmar={(order, nota) => {
          void aplicarCambioEstado(order, "problema", { incidentNote: nota }).then((ok) => {
            if (!ok) return;
            setIncidencia(null);
            notify.success(t("restaurantes.pedidos.exito.incidencia", { folio: etiquetaFolio(order) }));
          });
        }}
      />

      <MotivoDialogo
        open={cancelando !== null}
        onOpenChange={(o) => !o && setCancelando(null)}
        titulo={t("restaurantes.pedidos.cancelar.titulo")}
        subtitulo={cancelando ? t("restaurantes.pedidos.cancelar.subtitulo", { folio: etiquetaFolio(cancelando), cliente: cancelando.customerName }) : undefined}
        textoConfirmar={t("restaurantes.pedidos.cancelar.confirmar")}
        tonoPeligro
        error={errorCancelar}
        enCurso={changingId !== null}
        onConfirmar={(motivo) => {
          if (!cancelando) return;
          void aplicarCambioEstado(cancelando, "cancelado", { motivo }).then((ok) => {
            if (!ok) return;
            notify.success(t("restaurantes.pedidos.exito.cancelado", { folio: etiquetaFolio(cancelando) }));

            setCancelando(null);
          });
        }}
      />

      <HistorialPedidoDialogo
        orderId={historialDe?.id ?? null}
        titulo={historialDe ? `${historialDe.customerName} · ${etiquetaFolio(historialDe)}` : ""}
        onClose={() => setHistorialDe(null)}
        apiBaseUrl={apiBaseUrl}
        token={token}
        propertyId={propertyId}
      />

      <AutopilotoReglasDialogo
        open={reglasAbiertas}
        onOpenChange={setReglasAbiertas}
        datos={autoConfig}
        error={autoConfigError}
        onReintentar={loadAutoConfig}
        apiBaseUrl={apiBaseUrl}
        token={token}
        propertyId={propertyId}
        onGuardado={loadAutoConfig}
      />
    </PageContainer>
  );
}
