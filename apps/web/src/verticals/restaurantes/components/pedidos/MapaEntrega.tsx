// Tarjeta «Entrega en curso» de Pedidos (columna derecha del tablero y detalle del pedido) con datos REALES de la migracion 112
// (docs/MAPAS-Y-RASTREO.md): origen = sucursal del pedido y destino = `orders.destino_*` de `GET .../mapas/pedidos/:id/linea-de-tiempo`;
// con el pedido en camino, la ultima posicion de su repartidor de `GET .../mapas/en-vivo` (sondeo cada 15 s). Mapa = MapaBase (maplibre +
// OpenFreeMap, carga perezosa). Sin destino: estado «sin ubicacion», nunca un punto inventado. Centro de colonia = anillo «aproximado».
// Sin la 112: aviso honesto. Las lecturas son de MANAGER_ROLES con alcance por sucursal en la base (403 se muestra como error).
import { lazy, Suspense, useMemo } from "react";
import { Bike, MapPinOff, Radar } from "lucide-react";
import { Package, User } from "@atiende/ui/iconos";
import { EstadoError, EstadoVacio, RegionCargando, cn, useT } from "@atiende/ui";
import type { Traductor } from "@atiende/ui";
import type { EntradaLeyenda, LineaMapa, PuntoMapa } from "@atiende/ui/mapa";
import { useRutas } from "@atiende/ui/mapa-rutas";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import { restaurantesPedidos } from "@atiende/ui/i18n/restaurantes/pedidos";
import { restaurantesSeguimiento } from "@atiende/ui/i18n/restaurantes/seguimiento";
import type { OrderSummary } from "../../lib/orders-client.ts";
import { etiquetaEstado, textoAntiguedad } from "../../lib/en-vivo-presentacion.ts";
import { avanceDePedido, avisoGps, entregasAntes, envejecer } from "../../lib/reparto-vivo.ts";
import { ResumenEntrega } from "../envivo/TarjetaRepartidor.tsx";
import { fetchEnVivo, fetchLineaDeTiempo, type Coordenada, type EnVivo, type LineaDeTiempo, type RepartidorVivo } from "../../mapas-client.ts";
import { useLecturaViva, useSegundosDesde, type EstadoLectura } from "../envivo/useLecturaViva.ts";

const MapaBase = lazy(() => import("@atiende/ui/mapa").then((m) => ({ default: m.MapaBase })));

/** La linea de tiempo cambia poco (el estado ya llega por el sondeo de Pedidos y reinicia la lectura): un repaso por minuto. */
const SONDEO_LINEA_MS = 60_000;
/** Misma cadencia que En vivo para la posicion del repartidor. */
const SONDEO_POSICION_MS = 15_000;
/** Estados en los que el pedido aun no sale del restaurante. */
const ANTES_DE_SALIR = new Set(["pending", "por_aprobar", "preparando", "listo_para_recoger"]);

/** El titulo dice en que va la entrega: «en curso» solo cuando el pedido ya salio. */
export function claveTituloEntrega(estado: string | null) {
  if (estado === "en_camino") return "restaurantes.pedidos.mapa.titulo" as const;
  if (estado !== null && ANTES_DE_SALIR.has(estado)) return "restaurantes.pedidos.mapa.titulo.porSalir" as const;
  if (estado === "entregado" || estado === "completado") return "restaurantes.pedidos.mapa.titulo.terminada" as const;
  return "restaurantes.pedidos.mapa.titulo.entrega" as const;
}

export interface TextosEntrega {
  readonly sucursal: string;
  readonly cliente: string;
  readonly repartidor: string;
  readonly aproximado: string;
}

/**
 * Puntos y recorrido del mapa (puro: con test). Solo coordenadas que vienen del servidor: sucursal (origen), cliente (destino; el centro
 * de colonia va marcado aproximado) y, en camino, el repartidor con su ultima ubicacion (atenuada si ya no es reciente). El recorrido
 * va del repartidor (si hay ubicacion, pasando por sus entregas anteriores) o de la sucursal al destino; sin destino no hay recorrido.
 */
export function geometriaEntrega(
  linea: Pick<LineaDeTiempo, "estado" | "origen" | "destino">,
  repartidor: RepartidorVivo | null,
  textos: TextosEntrega,
  /** Entregas que el repartidor hace antes de esta: la ruta pasa por ellas. */
  antes: readonly Coordenada[] = [],
): { readonly puntos: PuntoMapa[]; readonly lineas: LineaMapa[] } {
  const puntos: PuntoMapa[] = [];
  const lineas: LineaMapa[] = [];
  const { origen, destino } = linea;
  if (origen) puntos.push({ id: "sucursal", tipo: "sucursal", lat: origen.lat, lng: origen.lng, titulo: textos.sucursal });
  if (destino) {
    const aproximado = destino.fuente === "zona_centroide";
    puntos.push({ id: "destino", tipo: "cliente", lat: destino.lat, lng: destino.lng, titulo: textos.cliente, detalle: aproximado ? textos.aproximado : undefined, aproximado });
  }
  const u = linea.estado === "en_camino" && repartidor && repartidor.estadoUbicacion !== "sin_ubicacion" ? repartidor.ubicacion : null;
  if (u) {
    puntos.push({ id: "repartidor", tipo: "repartidor", lat: u.lat, lng: u.lng, titulo: textos.repartidor, desactualizado: repartidor!.estadoUbicacion !== "reciente", pedidos: antes.length + 1, ...avisoGps(repartidor!) });
  }
  const desde = u ?? origen;
  if (destino && desde) {
    const via = u ? antes.map((c) => ({ lat: c.lat, lng: c.lng })) : [];
    lineas.push({ id: "entrega", desde: { lat: desde.lat, lng: desde.lng }, hasta: { lat: destino.lat, lng: destino.lng }, ...(via.length > 0 ? { via } : {}), ...(u ? { sigueA: "repartidor", desdeMs: avisoGps(repartidor!).atMs } : {}) });
  }
  return { puntos, lineas };
}

/** El repartidor del pedido en la operacion en vivo: primero el que trae el propio pedido, si no, por su usuario (puro: con test). */
export function repartidorDelPedido(d: EnVivo, orderId: string, userId: string): RepartidorVivo | null {
  const delPedido = d.pedidos.find((p) => p.id === orderId)?.repartidor ?? null;
  if (delPedido && delPedido.userId === userId) return delPedido;
  return d.repartidores.find((r) => r.userId === userId) ?? null;
}

interface PropsBase {
  readonly apiBaseUrl: string;
  readonly token: string;
  /** Sucursal de la ruta (desde la que se consulta, como el resto del panel). */
  readonly propertyId: string;
}

export interface MapaEntregaProps extends PropsBase {
  readonly order: OrderSummary | null;
  /** Nombre del repartidor asignado segun la lista de staff (respaldo si el servidor no lo trae). */
  readonly repartidorNombre: string | null;
  /** «columna»: tarjeta fija a la derecha del tablero; «detalle»: dentro del detalle del pedido. */
  readonly variante?: "columna" | "detalle";
}

export function MapaEntrega({ order, repartidorNombre, variante = "columna", ...base }: MapaEntregaProps) {
  const t = useT(restaurantesComun, restaurantesPedidos);
  const titulo = t(claveTituloEntrega(order === null || order.canal === "recoger" ? null : order.status));
  return (
    <section
      className={cn("space-y-3 card p-[18px]", variante === "columna" && "xl:sticky xl:top-4")}
      aria-label={titulo}
      data-testid="mapa-entrega"
    >
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Radar className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" /> {titulo}
      </p>
      {!order ? (
        <EstadoVacio variante="centrado" compacto icon={Radar} titulo={titulo} mensaje={t("restaurantes.pedidos.mapa.seleccionar")} />
      ) : order.canal === "recoger" ? (
        <EstadoVacio variante="centrado" compacto icon={Package} titulo={order.customerName} mensaje={t("restaurantes.pedidos.mapa.recoger")} />
      ) : (
        <EntregaDePedido key={order.id} order={order} repartidorNombre={repartidorNombre} {...base} />
      )}
    </section>
  );
}

function EntregaDePedido({ order, repartidorNombre, apiBaseUrl, token, propertyId }: PropsBase & { readonly order: OrderSummary; readonly repartidorNombre: string | null }) {
  const t = useT(restaurantesComun, restaurantesPedidos);
  // El estado del pedido entra en la clave: al despacharlo (o entregarlo) la lectura se rehace al momento.
  const linea = useLecturaViva((senal) => fetchLineaDeTiempo(fetch, apiBaseUrl, token, propertyId, order.id, senal), `${order.id}:${order.status}`, SONDEO_LINEA_MS);
  const e = linea.estado;
  if (e.fase === "cargando") {
    return <RegionCargando etiqueta={t("restaurantes.pedidos.mapa.cargando")} className="min-h-40 rounded-xl border border-border bg-canvas" />;
  }
  if (e.fase === "no_disponible") return <EstadoVacio variante="centrado" compacto icon={MapPinOff} titulo={t(claveTituloEntrega(order.status))} mensaje={t("restaurantes.pedidos.mapa.noDisponible")} />;
  if (e.fase === "error") return <EstadoError compacto titulo={t("restaurantes.pedidos.mapa.error")} mensaje={e.mensaje} onReintentar={linea.refrescar} />;
  const datos = e.datos;
  const nombre = datos.repartidor?.nombre || repartidorNombre || t("restaurantes.repartidorAsignado");
  if (datos.estado === "en_camino" && datos.repartidor) {
    return <ConPosicion order={order} linea={datos} repartidorUserId={datos.repartidor.userId} nombreRepartidor={nombre} apiBaseUrl={apiBaseUrl} token={token} />;
  }
  return <Vista order={order} linea={datos} posicion={null} nombreRepartidor={nombre} />;
}

/** Pedido en camino con repartidor: sondea En vivo de la sucursal DEL PEDIDO (la ruta exige membresia ahi; fuera de alcance = 403). */
function ConPosicion({ order, linea, repartidorUserId, nombreRepartidor, apiBaseUrl, token }: { readonly order: OrderSummary; readonly linea: LineaDeTiempo; readonly repartidorUserId: string; readonly nombreRepartidor: string; readonly apiBaseUrl: string; readonly token: string }) {
  const vivo = useLecturaViva((senal) => fetchEnVivo(fetch, apiBaseUrl, token, linea.propertyId, senal, true), `${linea.propertyId}:${order.id}:${repartidorUserId}`, SONDEO_POSICION_MS);
  return <Vista order={order} linea={linea} posicion={vivo.estado} repartidorUserId={repartidorUserId} nombreRepartidor={nombreRepartidor} />;
}

function Vista({
  order,
  linea,
  posicion,
  repartidorUserId,
  nombreRepartidor,
}: {
  readonly order: OrderSummary;
  readonly linea: LineaDeTiempo;
  /** null = el pedido no va en camino (no se consulta la posicion). */
  readonly posicion: EstadoLectura<EnVivo> | null;
  readonly repartidorUserId?: string;
  readonly nombreRepartidor: string;
}) {
  const t = useT(restaurantesComun, restaurantesPedidos, restaurantesSeguimiento);
  const recibidoAt = posicion?.fase === "ok" ? posicion.recibidoAt : null;
  const pasados = useSegundosDesde(recibidoAt, SONDEO_POSICION_MS) ?? 0;
  const vivo = posicion?.fase === "ok" ? posicion.datos : null;
  const aHoy = useMemo(() => (vivo ? envejecer(vivo, pasados < SONDEO_POSICION_MS / 1000 ? 0 : pasados) : null), [vivo, pasados]);
  const repartidor = aHoy && repartidorUserId ? repartidorDelPedido(aHoy, order.id, repartidorUserId) : null;
  const antes = aHoy && repartidorUserId ? entregasAntes(aHoy, repartidorUserId, order.id).length : 0;
  const textos: TextosEntrega = useMemo(
    () => ({ sucursal: order.branch || t("restaurantes.pedidos.mapa.ley.sucursal"), cliente: order.customerName, repartidor: nombreRepartidor, aproximado: t("restaurantes.pedidos.mapa.aproximado") }),
    [order.branch, order.customerName, nombreRepartidor, t],
  );

  return (
    <>
      {linea.destino ? (
        <MapaDeEntrega linea={linea} orderId={order.id} vivo={aHoy} repartidor={repartidor} textos={textos} ahora={(recibidoAt ?? 0) + pasados * 1000} />
      ) : (
        <EstadoVacio variante="centrado" compacto icon={MapPinOff} titulo={t("restaurantes.pedidos.mapa.sinDestino.titulo")} mensaje={t("restaurantes.pedidos.mapa.sinDestino.mensaje")} />
      )}
      <div className="space-y-1.5 pt-1" data-testid="mapa-entrega-datos">
        <p className="flex items-center gap-1.5 text-xs text-foreground">
          <User className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
          {order.customerName}
        </p>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="mapa-entrega-estado">
          {linea.estado === "en_camino" ? <Bike className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" /> : <Package className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />}
          {linea.estado === "en_camino" ? textoRepartidor(t, nombreRepartidor, posicion, repartidor) : ANTES_DE_SALIR.has(linea.estado) ? t("restaurantes.pedidos.mapa.aunNoSale") : etiquetaEstado(linea.estado)}
        </p>
        {antes > 0 ? <p className="text-xs leading-snug text-muted-foreground">{t("restaurantes.pedidos.mapa.antes", { count: antes })}</p> : null}
        {linea.destino?.fuente === "zona_centroide" ? <p className="text-xs leading-snug text-muted-foreground">{t("restaurantes.pedidos.mapa.aproximado")}</p> : null}
        {linea.destino && !linea.origen ? (
          <p className="text-xs leading-snug text-muted-foreground">
            {t("restaurantes.pedidos.mapa.sinUbicacion")}. {t("restaurantes.pedidos.mapa.agregarUbicacion")}
          </p>
        ) : null}
      </div>
    </>
  );
}

/** Mapa de una entrega con su distancia y su hora de llegada. Lo usan esta tarjeta y la hoja «Recorrido» de En vivo. */
export function MapaDeEntrega({ linea, orderId, vivo, repartidor, textos, ahora }: { readonly linea: LineaDeTiempo; readonly orderId: string; readonly vivo: EnVivo | null; readonly repartidor: RepartidorVivo | null; readonly textos: TextosEntrega; readonly ahora: number }) {
  const t = useT(restaurantesComun, restaurantesPedidos);
  const antes = useMemo(() => (vivo && repartidor ? entregasAntes(vivo, repartidor.userId, orderId) : []), [vivo, repartidor, orderId]);
  const { puntos, lineas } = useMemo(() => geometriaEntrega(linea, repartidor, textos, antes.flatMap((p) => (p.destino ? [p.destino] : []))), [linea, repartidor, textos, antes]);
  const rutas = useRutas(lineas);
  const avance = linea.estado === "en_camino" && repartidor ? avanceDePedido(repartidor, linea, rutas.get("entrega"), antes.length, ahora) : null;
  const leyenda: EntradaLeyenda[] = useMemo(
    () => [
      { id: "sucursal", texto: t("restaurantes.pedidos.mapa.ley.sucursal"), token: "--marino" },
      { id: "cliente", texto: t("restaurantes.pedidos.mapa.ley.cliente"), token: "--chart-3" },
      { id: "repartidor", texto: t("restaurantes.pedidos.mapa.ley.repartidor"), token: "--primary-ink" },
      { id: "aprox", texto: t("restaurantes.pedidos.mapa.ley.aproximado"), token: "--warning-ink", forma: "anillo" },
    ],
    [t],
  );
  const centro = linea.origen ?? linea.destino;
  return (
    <>
      <Suspense fallback={<RegionCargando etiqueta={t("restaurantes.pedidos.mapa.cargando")} className="min-h-40 rounded-xl border border-border bg-canvas" />}>
        <MapaBase etiqueta={t("restaurantes.pedidos.mapa.aria")} alto="m" puntos={puntos} lineas={lineas} rutas={rutas} leyenda={leyenda} centro={centro ? { lat: centro.lat, lng: centro.lng } : null} />
      </Suspense>
      {avance && (avance.metros !== null || avance.llegada) ? (
        <p className="m-0 text-sm font-semibold text-foreground" data-testid="mapa-entrega-avance"><ResumenEntrega entrega={avance} ahora={ahora} conPor /></p>
      ) : null}
    </>
  );
}

function textoRepartidor(t: Traductor, nombre: string, posicion: EstadoLectura<EnVivo> | null, r: RepartidorVivo | null): string {
  if (posicion === null || posicion.fase === "cargando") return t("restaurantes.pedidos.mapa.rep.consultando", { repartidor: nombre });
  if (posicion.fase === "error") return t("restaurantes.pedidos.mapa.rep.error", { repartidor: nombre });
  if (posicion.fase === "no_disponible" || !r || !r.ubicacion || r.estadoUbicacion === "sin_ubicacion") return t("restaurantes.pedidos.mapa.rep.sinUbicacion", { repartidor: nombre });
  if (r.demostracion) return `${nombre} · ${t("restaurantes.seguimiento.demostracion")}`;
  const tiempo = textoAntiguedad(r.ubicacion.antiguedadS);
  return t(r.estadoUbicacion === "reciente" ? "restaurantes.pedidos.mapa.rep.reciente" : "restaurantes.pedidos.mapa.rep.desactualizada", { repartidor: nombre, tiempo });
}
