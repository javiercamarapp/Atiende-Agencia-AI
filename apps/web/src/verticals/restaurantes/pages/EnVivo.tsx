// En vivo (rediseño estilo Skipper, 14-dic-2026; paridad Rappi N1 y N9): barra de cifras en vivo, mapa con pedidos abiertos,
// repartidores (se deslizan a su nueva posicion) y mapa de calor de entregas, filtros en una linea, lista acompañante (el mapa nunca es
// la unica forma de llegar a un dato) y el recorrido de cada pedido en una hoja lateral (?pedido=). Datos: docs/MAPAS-Y-RASTREO.md.
// Destino `zona_centroide` = aproximado: anillo en el mapa y nota en la ficha. Sin la migracion 112: avisos honestos, nunca ceros.
import { useMemo, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { Button, CargandoLogo, EstadoError, EstadoVacio, PageContainer, PageHeader, RadioSegmentado, StatusBadge, statusTone, useT } from "@atiende/ui";
import { MapaBase, type FiltroMapa, type LineaMapa, type PuntoMapa } from "@atiende/ui/mapa";
import { useRutas } from "@atiende/ui/mapa-rutas";
import { useFormatos } from "@atiende/ui/i18n/formato";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";
import { restaurantesSeguimiento } from "@atiende/ui/i18n/restaurantes/seguimiento";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import { fetchCalor, fetchEnVivo, type Calor, type EnVivo, type PedidoVivo, type RepartidorVivo } from "../mapas-client.ts";
import { etiquetaEstado, textoAntiguedad } from "../lib/en-vivo-presentacion.ts";
import { avisoGps, entregasDe, envejecer, idPedido, idRepartidor, lineasDeReparto, pedidosQueLleva, repartidoresDe } from "../lib/reparto-vivo.ts";
import { minutosDesde } from "../lib/semaforo.ts";
import { haceTexto } from "../components/pedidos/formato.ts";
import { ORDER_STATUS_TONES } from "../lib/status-tones.ts";
import { BarraEnVivoRestaurantes, type FiltroEnVivo } from "../components/envivo/BarraEnVivoRestaurantes.tsx";
import { LineaDeTiempoPedido } from "../components/envivo/LineaDeTiempoPedido.tsx";
import { PanelCocina, ResumenEntrega, TarjetaRepartidor, textoGps } from "../components/envivo/TarjetaRepartidor.tsx";
import { useLecturaViva, useSegundosDesde, type EstadoLectura } from "../components/envivo/useLecturaViva.ts";
import { InterruptorLluvia } from "../components/envivo/InterruptorLluvia.tsx";

const SONDEO_MAPA_MS = 15_000;
const FILTROS: readonly FiltroEnVivo[] = ["todos", "en_camino", "pendientes", "problema", "repartidores", "calor"];
const PENDIENTES = new Set(["pending", "por_aprobar", "preparando", "listo_para_recoger"]);

type T = (clave: string, params?: Record<string, string | number>) => string;

/** ¿El pedido entra en el filtro? (puro: con test) */
export function pedidoEnFiltro(p: PedidoVivo, f: FiltroEnVivo): boolean {
  if (f === "todos") return true;
  if (f === "en_camino") return p.estado === "en_camino";
  if (f === "pendientes") return PENDIENTES.has(p.estado);
  if (f === "problema") return p.estado === "problema";
  return false;
}

/** Puntos y lineas del mapa para un filtro (puro: con test). Un pedido sin destino no se dibuja (sigue en la lista). */
export function geometria(t: T, d: EnVivo, f: FiltroEnVivo, nombreSucursal: string | undefined): { puntos: PuntoMapa[]; lineas: LineaMapa[] } {
  const puntos: PuntoMapa[] = [];
  const lineas = f === "repartidores" || f === "calor" ? [] : lineasDeReparto(d, (p) => pedidoEnFiltro(p, f));
  if (d.sucursal) puntos.push({ id: "sucursal", tipo: "sucursal", lat: d.sucursal.lat, lng: d.sucursal.lng, titulo: nombreSucursal ?? t("restaurantes.enVivo.ley.sucursal") });
  if (f !== "repartidores" && f !== "calor") {
    for (const p of d.pedidos) {
      if (!pedidoEnFiltro(p, f) || !p.destino) continue;
      puntos.push({
        id: idPedido(p.id),
        imagen: p.estado === "en_camino" ? "casa" : "bolsa",
        tipo: "pedido",
        lat: p.destino.lat,
        lng: p.destino.lng,
        titulo: t("restaurantes.enVivo.pedido", { numero: String(p.numero) }),
        detalle: [etiquetaEstado(p.estado), p.cliente].filter(Boolean).join(" · "),
        aproximado: p.destino.fuente === "zona_centroide",
      });
    }
  }
  if (f !== "calor") {
    for (const r of repartidoresDe(d)) {
      if (!r.ubicacion) continue;
      const viejo = r.estadoUbicacion !== "reciente";
      puntos.push({
        id: idRepartidor(r.userId),
        tipo: "repartidor",
        lat: r.ubicacion.lat,
        lng: r.ubicacion.lng,
        titulo: r.nombre ?? t("restaurantes.enVivo.rep.sinNombre"),
        detalle: textoRepartidor(t, r),
        desactualizado: viejo,
        nota: r.demostracion ? t("restaurantes.seguimiento.demostracion.corta") : viejo ? t("restaurantes.enVivo.haceTiempo", { tiempo: textoAntiguedad(r.ubicacion.antiguedadS) }) : undefined,
        pedidos: pedidosQueLleva(d.pedidos, r.userId).length,
        ...avisoGps(r),
      });
    }
  }
  return { puntos, lineas };
}

function textoRepartidor(t: T, r: RepartidorVivo): string {
  return `${t("restaurantes.enVivo.rep.pedidos", { count: r.pedidosAbiertos })} · ${textoGps(t, r)}`;
}

/** Quien puede prender la lluvia (cosmetico: el servidor, MANAGER_ROLES en admin-envio.ts, es el enforcement real). */
const ROLES_LLUVIA: ReadonlySet<string> = new Set(["owner", "admin", "staff"]);

export function EnVivoPage({ apiBaseUrl, token, propertyId, nombreSucursal, role }: RestaurantesShellContext) {
  const t = useT(restaurantesEnVivo, restaurantesSeguimiento);
  const tt = t as T;
  const [params, setParams] = useSearchParams();
  const filtroUrl = params.get("filtro") as FiltroEnVivo | null;
  const filtro: FiltroEnVivo = filtroUrl && FILTROS.includes(filtroUrl) ? filtroUrl : "todos";
  const pedidoAbierto = params.get("pedido");
  const [alcance, setAlcance] = useState<"sucursal" | "cuenta">("sucursal");

  const cambiar = (clave: "filtro" | "pedido", valor: string | null) => {
    const sig = new URLSearchParams(params);
    if (valor === null || (clave === "filtro" && valor === "todos")) sig.delete(clave);
    else sig.set(clave, valor);
    setParams(sig, { replace: true });
  };

  const vivo = useLecturaViva((senal) => fetchEnVivo(fetch, apiBaseUrl, token, propertyId, senal, true), propertyId, SONDEO_MAPA_MS);
  // Mapa de calor: 30 dias, solo cuando se pide (no se sondea: es historico).
  const calor = useLecturaViva((senal) => fetchCalor(fetch, apiBaseUrl, token, propertyId, { dias: 30, alcance }, senal), filtro === "calor" ? `${propertyId}:${alcance}` : "apagado", 10 * 60_000);

  const recibidoAt = vivo.estado.fase === "ok" ? vivo.estado.recibidoAt : null;
  const crudos = vivo.estado.fase === "ok" ? vivo.estado.datos : null;
  const pasados = useSegundosDesde(recibidoAt, SONDEO_MAPA_MS) ?? 0;
  // Menos de un sondeo es lo normal; de ahi en adelante, las ubicaciones envejecen aunque el servidor no conteste.
  const datos = useMemo(() => (crudos ? envejecer(crudos, pasados < SONDEO_MAPA_MS / 1000 ? 0 : pasados) : null), [crudos, pasados]);
  // Las rutas se calculan aqui y no en el mapa: la lista da la misma distancia aunque el mapa no cargue o el filtro las esconda.
  const rutas = useRutas(useMemo(() => (datos ? lineasDeReparto(datos) : []), [datos]));
  const ahora = (recibidoAt ?? 0) + pasados * 1000;
  const repartos = useMemo(() => (datos ? repartidoresDe(datos).map((r) => ({ repartidor: r, entregas: entregasDe(datos, r, rutas.get(idRepartidor(r.userId)), ahora) })) : []), [datos, rutas, ahora]);
  const [seleccion, setSeleccion] = useState<string | null>(null);
  const [senalado, setSenalado] = useState<string | null>(null);
  const [seguido, setSeguido] = useState<string | null>(null);
  const cajaMapa = useRef<HTMLDivElement | null>(null);
  const senalar = (id: string) => ({ onPointerEnter: () => setSenalado(id), onPointerLeave: () => setSenalado(null), onFocus: () => setSenalado(id), onBlur: () => setSenalado(null) });
  const verRecorrido = (orderId: string) => {
    // La hoja vive fuera del mapa: en pantalla completa quedaria tapada.
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    cambiar("pedido", orderId);
  };
  const seguir = (id: string) => setSeguido(seguido === id ? null : id);
  const { puntos, lineas } = useMemo(() => (datos ? geometria(tt, datos, filtro, nombreSucursal) : { puntos: [], lineas: [] }), [datos, filtro, nombreSucursal, tt]);
  const celdas = useMemo(
    () => (filtro === "calor" && calor.estado.fase === "ok" ? calor.estado.datos.celdas.map((c) => ({ lat: c.lat, lng: c.lng, peso: c.entregas })) : []),
    [filtro, calor.estado],
  );
  const pedidos = datos ? datos.pedidos.filter((p) => pedidoEnFiltro(p, filtro === "repartidores" || filtro === "calor" ? "todos" : filtro)) : [];
  const resaltada = (id: string) => id === seleccion || id === senalado;
  const cuenta = (f: FiltroEnVivo) => (datos ? (f === "repartidores" ? datos.repartidores.length : f === "calor" ? undefined : datos.pedidos.filter((p) => pedidoEnFiltro(p, f)).length) : undefined);
  const filtros: FiltroMapa[] = FILTROS.filter((f) => f !== "problema" || (cuenta("problema") ?? 0) > 0 || filtro === "problema").map((f) => ({
    id: f,
    texto: t(`restaurantes.enVivo.filtro.${f === "en_camino" ? "enCamino" : f}` as "restaurantes.enVivo.filtro.todos"),
    cuenta: cuenta(f),
  }));

  return (
    <PageContainer padding="none" className="gap-3">
      <PageHeader
        titulo={t("restaurantes.enVivo.titulo")}
        descripcion={t("restaurantes.enVivo.descripcion")}
        acciones={
          <div className="flex flex-wrap items-center gap-3">
            {crudos?.demostracion ? <StatusBadge tone="info">{t("restaurantes.seguimiento.demostracion")}</StatusBadge> : null}
            {ROLES_LLUVIA.has(role) ? <InterruptorLluvia apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} /> : null}
            {/* Envoltura propia: la hoja pone en una sola linea al padre directo del segmentado; sin ella, a 390 px el interruptor
                «Lluvia» y el alcance compartian renglon y «Todas mis sucursales» quedaba cortado. Asi la fila se parte en dos. */}
            <div className="max-w-full">
              <RadioSegmentado
                name="en-vivo-alcance"
                label={t("restaurantes.enVivo.alcance")}
                value={alcance}
                onChange={setAlcance}
                opciones={[
                  { id: "sucursal", rotulo: t("restaurantes.enVivo.alcance.sucursal") },
                  { id: "cuenta", rotulo: t("restaurantes.enVivo.alcance.cuenta") },
                ]}
              />
            </div>
          </div>
        }
      />
      {/* Si el mapa no cargó, su aviso con «Reintentar» basta: la barra diría lo mismo encima. */}
      {vivo.estado.fase === "error" ? null : <BarraEnVivoRestaurantes apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} alcance={alcance} filtro={filtro === "todos" ? null : filtro} onFiltro={(f) => cambiar("filtro", f === filtro ? "todos" : f)} />}

      {alcance === "cuenta" ? (
        <p role="status" className="m-0 text-xs text-muted-foreground">
          {nombreSucursal ? t("restaurantes.enVivo.alcance.nota", { sucursal: nombreSucursal }) : t("restaurantes.enVivo.alcance.notaSinNombre")}
        </p>
      ) : null}

      {vivo.estado.fase === "cargando" ? <CargandoLogo tamano="panel" etiqueta={t("restaurantes.enVivo.titulo")} /> : null}
      {vivo.estado.fase === "no_disponible" ? <EstadoVacio mensaje={t("restaurantes.enVivo.noDisponible")} /> : null}
      {vivo.estado.fase === "error" ? <EstadoError titulo={t("restaurantes.enVivo.error")} mensaje={vivo.estado.mensaje} onReintentar={vivo.refrescar} /> : null}

      {datos ? (
        <div className="grid gap-3 min-[1100px]:grid-cols-[minmax(0,1fr)_340px]">
          <div ref={cajaMapa} className="flex min-w-0 scroll-mt-20 flex-col gap-2 min-[1100px]:sticky min-[1100px]:top-20 min-[1100px]:self-start">
            <MapaBase
              etiqueta={t("restaurantes.enVivo.mapa")}
              alto="xl"
              puntos={puntos}
              lineas={lineas}
              rutas={rutas}
              tresInicial
              seleccion={seleccion}
              onSeleccion={setSeleccion}
              senalado={senalado}
              onSenalar={setSenalado}
              seguido={seguido}
              onSeguido={setSeguido}
              panel={<PanelCocina datos={datos} repartos={repartos} ahora={ahora} />}
              calor={celdas}
              centro={datos.sucursal}
              filtros={filtros}
              filtro={filtro}
              onFiltro={(id) => cambiar("filtro", id)}
              seguirInicial={filtro === "repartidores"}
              leyenda={
                filtro === "calor"
                  ? [{ id: "calor", texto: t("restaurantes.enVivo.ley.calor"), token: "--chart-2", forma: "calor" }]
                  : [
                      { id: "sucursal", texto: t("restaurantes.enVivo.ley.sucursal"), token: "--marino" },
                      { id: "pedido", texto: t("restaurantes.enVivo.ley.pedido"), token: "--action" },
                      { id: "repartidor", texto: t("restaurantes.enVivo.ley.repartidor"), token: "--primary-ink" },
                      ...(lineas.length > 0 ? ([{ id: "falta", texto: t("restaurantes.enVivo.ley.falta"), token: "--action", forma: "linea" }, { id: "recorrido", texto: t("restaurantes.enVivo.ley.recorrido"), token: "--input", forma: "linea" }] as const) : []),
                      { id: "aprox", texto: t("restaurantes.enVivo.ley.aproximado"), token: "--warning-ink", forma: "anillo" },
                    ]
              }
              ficha={(p) => {
                const reparto = repartos.find((x) => idRepartidor(x.repartidor.userId) === p.id);
                if (reparto) return <TarjetaRepartidor {...reparto} ahora={ahora} siguiendo={seguido === p.id} onSeguir={() => seguir(p.id)} onRecorrido={verRecorrido} />;
                const orderId = datos.pedidos.find((x) => idPedido(x.id) === p.id)?.id;
                const entrega = orderId ? repartos.flatMap((x) => x.entregas).find((e) => e.pedido.id === orderId) : undefined;
                return (
                  <>
                    <h4>{p.titulo}</h4>
                    {p.detalle ? <p>{p.detalle}</p> : null}
                    {entrega ? <p><ResumenEntrega entrega={entrega} ahora={ahora} conPor /></p> : null}
                    {orderId ? (
                      <div className="at-mapa-ficha-acciones">
                        <Button type="button" size="sm" variant="outline" onClick={() => verRecorrido(orderId)}>
                          {t("restaurantes.enVivo.verRecorrido")}
                        </Button>
                      </div>
                    ) : null}
                  </>
                );
              }}
            />
            {filtro === "calor" ? <EstadoCalor t={tt} estado={calor.estado} /> : null}
          </div>
          <aside className="flex min-w-0 flex-col gap-3" aria-label={t("restaurantes.enVivo.lista.pedidos")}>
            <section className="flex flex-col gap-2 card px-[18px] py-3.5">
              <h2 className="sec-t">
                {t("restaurantes.enVivo.lista.pedidos")} <span className="font-normal text-muted-foreground">{pedidos.length}</span>
              </h2>
              {pedidos.length === 0 ? (
                <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.enVivo.lista.vacia")} />
              ) : (
                <ul className="-mx-2 my-0 flex list-none flex-col gap-1 p-0 at-escalon" data-testid="en-vivo-pedidos">
                  {pedidos.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring ${resaltada(idPedido(p.id)) ? "bg-soft" : ""}`}
                        {...senalar(idPedido(p.id))}
                        onClick={() => {
                          setSeleccion(p.destino ? idPedido(p.id) : null);
                          cambiar("pedido", p.id);
                        }}
                      >
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate text-sm font-semibold text-foreground">{t("restaurantes.enVivo.pedido", { numero: String(p.numero) })}</span>
                          <span className="truncate text-xs text-muted-foreground">
                            {[p.cliente, p.destino ? (p.destino.fuente === "zona_centroide" ? t("restaurantes.enVivo.ley.aproximado") : null) : t("restaurantes.enVivo.sinDestino")].filter(Boolean).join(" · ")}
                          </span>
                          <TiempoEnVivo pedido={p} />
                        </span>
                        <StatusBadge tone={statusTone(ORDER_STATUS_TONES, p.estado as keyof typeof ORDER_STATUS_TONES)} className="shrink-0">{etiquetaEstado(p.estado)}</StatusBadge>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="flex flex-col gap-2 card px-[18px] py-3.5">
              <h2 className="sec-t">
                {t("restaurantes.enVivo.lista.repartidores")} <span className="font-normal text-muted-foreground">{repartos.length}</span>
              </h2>
              {repartos.length === 0 ? (
                <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.enVivo.lista.sinRepartidores")} />
              ) : (
                <ul className="m-0 flex list-none flex-col gap-1 p-0" data-testid="en-vivo-repartidores">
                  {repartos.map(({ repartidor: r, entregas }) => {
                    const id = idRepartidor(r.userId);
                    const nombre = r.nombre ?? t("restaurantes.enVivo.rep.sinNombre");
                    const contenido = (
                      <>
                        <span className="truncate text-sm font-semibold text-foreground">{nombre}</span>
                        <span className="text-xs text-muted-foreground">{textoRepartidor(tt, r)}</span>
                        {entregas[0] && (entregas[0].metros !== null || entregas[0].llegada) ? (
                          <span className="text-xs text-foreground-2">
                            #{entregas[0].pedido.numero} · <ResumenEntrega entrega={entregas[0]} ahora={ahora} />
                          </span>
                        ) : null}
                      </>
                    );
                    return (
                      <li key={r.userId}>
                        {r.ubicacion ? (
                          <button
                            type="button"
                            className={`flex min-h-11 w-full flex-col justify-center rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring ${resaltada(id) ? "bg-soft" : ""}`}
                            aria-pressed={seleccion === id}
                            {...senalar(id)}
                            onClick={() => {
                              setSeleccion(seleccion === id ? null : id);
                              if (filtro === "calor") cambiar("filtro", "repartidores");
                              cajaMapa.current?.scrollIntoView?.({ block: "nearest" });
                            }}
                          >
                            {contenido}
                          </button>
                        ) : (
                          <span className="flex flex-col px-2 py-1.5">{contenido}</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </aside>
        </div>
      ) : null}
      <LineaDeTiempoPedido apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} orderId={pedidoAbierto} vivo={datos} nombreSucursal={nombreSucursal} ahora={ahora} onCerrar={() => cambiar("pedido", null)} />
    </PageContainer>
  );
}

/** «Hace 34 min · Prometido 11:08 p.m.», como en la tarjeta del repartidor (la estimada se dice aparte); pasada la hora prometida, «Demorado». */
function TiempoEnVivo({ pedido: p }: { readonly pedido: PedidoVivo }) {
  const t = useT(restaurantesEnVivo, restaurantesSeguimiento);
  const f = useFormatos();
  const ahora = Date.now();
  const demorado = p.estado === "en_camino" && p.estimatedDeliveryAt !== null && Date.parse(p.estimatedDeliveryAt) < ahora;
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 text-xs tabular-nums text-muted-foreground" data-testid={`tiempo-${p.id}`}>
      <span>{haceTexto(minutosDesde(p.createdAt, ahora))}</span>
      {demorado ? (
        <span className="inline-flex items-center gap-1 font-semibold text-destructive">
          <AlertTriangle className="size-3.5" aria-hidden="true" />
          {t("restaurantes.enVivo.demorado")}
        </span>
      ) : p.estimatedDeliveryAt ? (
        <span>· {t("restaurantes.enVivo.llegada.prometida", { hora: f.hora(p.estimatedDeliveryAt) })}</span>
      ) : null}
    </span>
  );
}

function EstadoCalor({ t, estado }: { readonly t: T; readonly estado: EstadoLectura<Calor> }) {
  if (estado.fase === "cargando") return null;
  if (estado.fase === "no_disponible") return <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.enVivo.calor.noDisponible")} />;
  if (estado.fase === "error") return <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.enVivo.calor.error")} />;
  const total = estado.datos.celdas.reduce((s, c) => s + c.entregas, 0);
  if (total === 0) return <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.enVivo.calor.vacio")} />;
  return <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.enVivo.calor.resumen", { count: total, celdas: estado.datos.celdas.length })}</p>;
}

