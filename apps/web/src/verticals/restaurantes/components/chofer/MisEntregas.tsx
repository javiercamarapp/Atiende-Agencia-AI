// «Mis entregas» del chofer (PLAN-PANEL-OPERADOR §2.3 y §5.4 E): SOLO sus pedidos en camino (max 30), tarjeta grande, sondeo cada 15 s, «Entregado»
// con confirmacion y «Deshacer» 60 s, «No pude entregar» con motivo cerrado, «Llamar» auditado (el telefono nunca se pinta) y retiro de lo
// entregado a los 2 min. Sin senal, «Entregado» se guarda en el celular y se reenvia con la MISMA llave de idempotencia al volver la red.
// Si el servidor aun no tiene la ruta (501, backend A1 sin desplegar) avisa con `onNoDisponible` y el panel cae a la vista anterior.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EstadoCargando, EstadoError, EstadoVacio, formatMoney, notify, useT } from "@atiende/ui";
import { restaurantesChofer } from "@atiende/ui/i18n/restaurantes/chofer";
import type { EntregaChofer, HoyChoferSalida, ProblemaEntrada } from "@atiende/domain-restaurantes/operacion";
import { RefreshCw, WifiOff } from "lucide-react";
import { Button } from "@atiende/ui";
import { SessionExpiredError, RepartidorClientError, deshacerEntregaChofer, entregarPedidoChofer, esErrorDeRed, esFuncionNoDisponible, fetchEntregasChofer, nuevaLlaveIdempotencia, fetchHoyChofer, pedirTelefonoCliente, reportarProblemaChofer, updateAssignedOrderStatus } from "../../lib/repartidor-client.ts";
import { almacenDelNavegador, claveCola, encolarEntrega, leerPendientes, purgarColas, quitarPendiente } from "../../lib/cola-entrega-offline.ts";
import type { AlmacenLocal } from "../../lib/cola-entrega-offline.ts";
import { enlaceTelefono, registrarCerrados, visiblesEnPantalla } from "../../lib/chofer-entregas.ts";
import { etiquetaActualizado } from "../../lib/sondeo-pedidos.ts";
import { useSondeoPedidos } from "../../lib/use-sondeo-pedidos.ts";
import { AvisoPedidoNuevo, SonidoPedidos, useAvisoPedidos } from "./AvisoPedidoNuevo.tsx";
import { FilaEntrega, useEntregaAbierta } from "./FilaEntrega.tsx";
import { ConfirmarEntrega } from "./ConfirmarEntrega.tsx";
import { ReportarProblema } from "./ReportarProblema.tsx";
import { TarjetaEntrega } from "./TarjetaEntrega.tsx";
import { MapaParada } from "./MapaParada.tsx";
import { usePantallaEncendida } from "./usePantallaEncendida.ts";
import { fetchParadas, ordenarPorCercania } from "../../lib/paradas-client.ts";
import type { Parada } from "../../lib/paradas-client.ts";
import type { LecturaGps } from "../../lib/envio-ubicacion.ts";
import type { AccionEnCurso } from "./TarjetaEntrega.tsx";

export const SONDEO_CHOFER_MS = 15_000;

export interface MisEntregasProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  readonly fetchImpl?: typeof fetch;
  /** Identidad estable de quien esta en sesion (ver `identidadDeSesion`; no asume correo): separa la cola de «Entregado» pendiente entre choferes que comparten celular. */
  readonly identidad: string;
  /** Almacen de la cola sin senal; `undefined` = el del navegador, `null` = sin almacenamiento. */
  readonly almacen?: AlmacenLocal | null;
  /** Abre el marcador del telefono; por omision navega al enlace `tel:`. */
  readonly abrirTelefono?: (enlace: string) => void;
  /** El servidor aun no tiene las rutas del panel: el contenedor muestra la vista anterior. */
  readonly onNoDisponible?: () => void;
  /** La primera lista respondio bien: recien entonces el contenedor cambia de la vista anterior al panel nuevo (sin parpadeo). */
  readonly onListaLista?: () => void;
  /** Dónde va el repartidor ahora, si comparte su ubicación. */
  readonly posicion?: LecturaGps | null;
  /** Avisa si lleva algún pedido en camino. */
  readonly onEnEntrega?: (enEntrega: boolean) => void;
}

type Carga = { fase: "cargando" } | { fase: "error"; mensaje: string } | { fase: "listo" };

function mensajeDe(err: unknown, porOmision: string): string {
  return err instanceof Error && err.message ? err.message : porOmision;
}

export function MisEntregas({ apiBaseUrl, token, propertyId, fetchImpl, identidad, almacen: almacenProp, onNoDisponible, onListaLista, posicion = null, onEnEntrega, abrirTelefono = (enlace) => void (window.location.href = enlace) }: MisEntregasProps) {
  const t = useT(restaurantesChofer);
  const http = useMemo<typeof fetch>(() => fetchImpl ?? ((...args) => fetch(...args)), [fetchImpl]);
  const almacen = almacenProp === undefined ? almacenDelNavegador() : almacenProp;
  const clave = useMemo(() => claveCola(propertyId, identidad), [propertyId, identidad]);
  const [sinRespaldo, setSinRespaldo] = useState(false);
  const [carga, setCarga] = useState<Carga>({ fase: "cargando" });
  const [servidor, setServidor] = useState<readonly EntregaChofer[]>([]);
  const [paradas, setParadas] = useState<readonly Parada[]>([]);
  /** Lo que el chofer acaba de cerrar aqui (entregado/problema): se conserva 2 min aunque el servidor ya no lo mande como activo. */
  const [recientes, setRecientes] = useState<ReadonlyMap<string, EntregaChofer>>(new Map());
  const [hoy, setHoy] = useState<HoyChoferSalida | null>(null);
  const [enCurso, setEnCurso] = useState<ReadonlyMap<string, AccionEnCurso>>(new Map());
  const [pendientes, setPendientes] = useState<readonly string[]>([]);
  const [ultimaOk, setUltimaOk] = useState<number | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());
  const [paraEntregar, setParaEntregar] = useState<EntregaChofer | null>(null);
  const [paraProblema, setParaProblema] = useState<EntregaChofer | null>(null);
  const cerradosRef = useRef<Map<string, number>>(new Map());
  const noDisponibleAvisado = useRef(false);
  const refrescarRef = useRef<() => void>(() => undefined);

  const marcarEnCurso = useCallback((id: string, accion: AccionEnCurso | null) => {
    setEnCurso((previo) => {
      const siguiente = new Map(previo);
      if (accion) siguiente.set(id, accion);
      else siguiente.delete(id);
      return siguiente;
    });
  }, []);

  const recordarCerrada = useCallback((e: EntregaChofer) => {
    cerradosRef.current.set(e.id, Date.now());
    setRecientes((previo) => new Map(previo).set(e.id, e));
  }, []);

  const olvidarCerrada = useCallback((id: string) => {
    cerradosRef.current.delete(id);
    setRecientes((previo) => {
      const siguiente = new Map(previo);
      siguiente.delete(id);
      return siguiente;
    });
  }, []);

  /** Reenvia las entregas guardadas por falta de senal, cada una con su llave original. Se detiene en el primer corte de red. */
  const enviarPendientes = useCallback(async () => {
    for (const p of leerPendientes(almacen, clave, Date.now())) {
      try {
        await entregarPedidoChofer(http, apiBaseUrl, token, propertyId, p.orderId, { cobradoMonto: p.cobradoMonto }, p.llave);
        quitarPendiente(almacen, clave, p.orderId, Date.now());
        notify.success(t("restaurantes.chofer.pendienteEnviado"));
      } catch (err) {
        if (esErrorDeRed(err)) break;
        quitarPendiente(almacen, clave, p.orderId, Date.now());
        notify.warning(mensajeDe(err, t("restaurantes.chofer.pendienteFallido")));
      }
    }
    setPendientes(leerPendientes(almacen, clave, Date.now()).map((p) => p.orderId));
  }, [almacen, http, apiBaseUrl, token, propertyId, clave, t]);

  const consultar = useCallback(async () => {
    try {
      await enviarPendientes();
      // Juntas: el orden sugerido llega con la lista y no la reacomoda después bajo el dedo.
      const [r, puntos] = await Promise.all([fetchEntregasChofer(http, apiBaseUrl, token, propertyId), fetchParadas(http, apiBaseUrl, token, propertyId)]);
      setServidor(r.entregas);
      if (puntos) setParadas((previas) => (JSON.stringify(previas) === JSON.stringify(puntos) ? previas : puntos));
      setCarga({ fase: "listo" });
      setUltimaOk(Date.now());
      setAhora(Date.now());
      onListaLista?.();
      // El resumen del dia es un extra: si falla, la lista sigue igual.
      setHoy(await fetchHoyChofer(http, apiBaseUrl, token, propertyId).catch(() => null));
    } catch (err) {
      if (esFuncionNoDisponible(err, { rutaAusente: true })) {
        if (!noDisponibleAvisado.current) {
          noDisponibleAvisado.current = true;
          onNoDisponible?.();
        }
        return;
      }
      if (err instanceof SessionExpiredError) return; // la pagina escucha el evento y redirige al login
      // Con datos ya en pantalla se conservan (banner «Sin conexion»); sin ellos, error con «Reintentar».
      setCarga((previo) => (previo.fase === "listo" ? previo : { fase: "error", mensaje: mensajeDe(err, t("restaurantes.chofer.errorCarga")) }));
      throw err; // cuenta como fallo para el backoff del sondeo
    }
  }, [enviarPendientes, http, apiBaseUrl, token, propertyId, onNoDisponible, onListaLista, t]);

  const sondeo = useSondeoPedidos({ clave: propertyId, activo: true, consulta: consultar, baseMs: SONDEO_CHOFER_MS });
  refrescarRef.current = sondeo.refrescar;

  useEffect(() => {
    purgarColas(almacen, clave); // en un celular compartido, lo pendiente de otra persona no se reenvia desde esta sesion
    setPendientes(leerPendientes(almacen, clave, Date.now()).map((p) => p.orderId));
    void consultar().catch(() => undefined); // primera carga inmediata (el sondeo arranca esperando 15 s)
    // Solo al montar o al cambiar de sucursal/sesion: `consultar` cambia de identidad en cada render y no debe relanzar la carga.
  }, [propertyId, token, apiBaseUrl, clave]);

  useEffect(() => {
    const alVolverLaRed = () => void consultar().catch(() => undefined);
    window.addEventListener("online", alVolverLaRed);
    return () => window.removeEventListener("online", alVolverLaRed);
  }, [consultar]);

  // Mezcla: lo que el chofer cerro aqui manda sobre un sondeo atrasado; despues se retira lo cerrado hace mas de 2 min.
  const sinOrdenar = useMemo(() => {
    const ids = new Set(servidor.map((e) => e.id));
    const base = servidor.map((e) => recientes.get(e.id) ?? e);
    for (const [id, e] of recientes) if (!ids.has(id)) base.push(e);
    const conPendientes = base.map((e) => (pendientes.includes(e.id) ? { ...e, estado: "entregado" as const, puedeDeshacerHasta: null } : e));
    cerradosRef.current = registrarCerrados(cerradosRef.current, conPendientes.filter((e) => !pendientes.includes(e.id)), ahora);
    const visibles = visiblesEnPantalla(conPendientes, cerradosRef.current, ahora);
    return [...visibles.filter((e) => e.estado === "en_camino"), ...visibles.filter((e) => e.estado === "por_salir"), ...visibles.filter((e) => e.estado === "entregado" || e.estado === "problema")];
  }, [servidor, recientes, pendientes, ahora]);

  // Orden sugerido por cercanía de lo que va en camino. Se calcula al cambiar las paradas (no con cada lectura del GPS): la lista no baila en la mano.
  const enCaminoIds = sinOrdenar.filter((e) => e.estado === "en_camino").map((e) => e.id).join(",");
  const posicionRef = useRef(posicion);
  posicionRef.current = posicion;
  const conPosicion = posicion !== null;
  const sugerencia = useMemo(() => {
    const desde = conPosicion ? posicionRef.current : null;
    return { ...ordenarPorCercania(enCaminoIds === "" ? [] : enCaminoIds.split(","), paradas, desde), desdeTi: desde !== null };
  }, [enCaminoIds, paradas, conPosicion]);
  const lista = useMemo(() => {
    const porId = new Map(sinOrdenar.map((e) => [e.id, e]));
    return [...sugerencia.ids.flatMap((id) => porId.get(id) ?? []), ...sinOrdenar.filter((e) => e.estado !== "en_camino")];
  }, [sinOrdenar, sugerencia]);
  const numeros = useMemo(() => new Map(sinOrdenar.filter((e) => e.estado === "en_camino" || e.estado === "por_salir").map((e) => [e.id, e.numero])), [sinOrdenar]);
  const enEntrega = enCaminoIds !== "";
  const pantallaEncendida = usePantallaEncendida(enEntrega);
  useEffect(() => onEnEntrega?.(enEntrega), [enEntrega, onEnEntrega]);

  const hayCerradas = lista.some((e) => e.estado === "entregado" || e.estado === "problema");
  useEffect(() => {
    const id = window.setInterval(() => setAhora(Date.now()), hayCerradas ? 1000 : 30_000);
    return () => window.clearInterval(id);
  }, [hayCerradas]);

  async function confirmarEntrega(e: EntregaChofer, cobradoMonto: number | null) {
    const llave = nuevaLlaveIdempotencia();
    marcarEnCurso(e.id, "entregar");
    try {
      const r = await entregarPedidoChofer(http, apiBaseUrl, token, propertyId, e.id, { cobradoMonto }, llave);
      recordarCerrada({ ...e, estado: "entregado", puedeDeshacerHasta: r.puedeDeshacerHasta });
      notify.success(t("restaurantes.chofer.entregado", { numero: String(e.numero) }));
    } catch (err) {
      if (esErrorDeRed(err)) {
        const { persistida } = encolarEntrega(almacen, clave, { orderId: e.id, llave, cobradoMonto, en: Date.now() });
        setPendientes(leerPendientes(almacen, clave, Date.now()).map((p) => p.orderId));
        if (persistida) {
          setSinRespaldo(false);
          notify.warning(t("restaurantes.chofer.guardadaSinRed"));
        } else {
          setSinRespaldo(true);
          notify.warning(t("restaurantes.chofer.sinRespaldoSinRed"));
        }
      } else {
        notify.error(mensajeDe(err, t("restaurantes.chofer.errorEntregar")));
        refrescarRef.current();
      }
    } finally {
      marcarEnCurso(e.id, null);
      setParaEntregar(null);
    }
  }

  async function salir(e: EntregaChofer) {
    marcarEnCurso(e.id, "salir");
    try {
      await updateAssignedOrderStatus(http, apiBaseUrl, token, propertyId, e.id, "en_camino");
      notify.success(t("restaurantes.chofer.salio", { numero: String(e.numero) }));
    } catch (err) {
      notify.error(err instanceof RepartidorClientError ? mensajeDe(err, t("restaurantes.chofer.errorSalir")) : t("restaurantes.chofer.errorSalir"));
    } finally {
      marcarEnCurso(e.id, null);
      refrescarRef.current();
    }
  }

  async function confirmarProblema(e: EntregaChofer, entrada: ProblemaEntrada) {
    marcarEnCurso(e.id, "problema");
    try {
      await reportarProblemaChofer(http, apiBaseUrl, token, propertyId, e.id, entrada, nuevaLlaveIdempotencia());
      recordarCerrada({ ...e, estado: "problema" });
      notify.success(t("restaurantes.chofer.problemaAvisado", { numero: String(e.numero) }));
      setParaProblema(null);
    } catch (err) {
      notify.error(esErrorDeRed(err) ? t("restaurantes.chofer.problemaSinRed") : mensajeDe(err, t("restaurantes.chofer.errorProblema")));
    } finally {
      marcarEnCurso(e.id, null);
    }
  }

  async function deshacer(e: EntregaChofer) {
    marcarEnCurso(e.id, "deshacer");
    try {
      await deshacerEntregaChofer(http, apiBaseUrl, token, propertyId, e.id, nuevaLlaveIdempotencia());
      olvidarCerrada(e.id);
      abrirEntrega(e.id); // vuelve abierta: es la que tiene en la mano
      setServidor((previo) => (previo.some((x) => x.id === e.id) ? previo.map((x) => (x.id === e.id ? { ...e, estado: "en_camino", puedeDeshacerHasta: null } : x)) : [...previo, { ...e, estado: "en_camino", puedeDeshacerHasta: null }]));
      notify.success(t("restaurantes.chofer.deshecha", { numero: String(e.numero) }));
      refrescarRef.current();
    } catch (err) {
      if (err instanceof RepartidorClientError && err.code === "fuera_de_ventana") {
        olvidarCerrada(e.id);
        notify.warning(t("restaurantes.chofer.fueraDeVentana"));
      } else {
        notify.error(esErrorDeRed(err) ? t("restaurantes.chofer.deshacerSinRed") : mensajeDe(err, t("restaurantes.chofer.errorDeshacer")));
      }
    } finally {
      marcarEnCurso(e.id, null);
    }
  }

  async function llamar(e: EntregaChofer) {
    marcarEnCurso(e.id, "llamar");
    try {
      const { telefono, telefonoAlterno } = await pedirTelefonoCliente(http, apiBaseUrl, token, propertyId, e.id, nuevaLlaveIdempotencia());
      const enlace = enlaceTelefono(telefono);
      if (telefonoAlterno) notify.info(t("restaurantes.chofer.telefonoAlterno", { telefono: telefonoAlterno }));
      if (enlace) abrirTelefono(enlace);
      else notify.error(t("restaurantes.chofer.numeroInvalido"));
    } catch (err) {
      notify.error(esErrorDeRed(err) ? t("restaurantes.chofer.errorNumeroSinRed") : mensajeDe(err, t("restaurantes.chofer.errorNumero")));
    } finally {
      marcarEnCurso(e.id, null);
    }
  }

  const activas = lista.filter((e) => e.estado === "en_camino").length;
  const porCerrar = lista.filter((e) => e.estado === "en_camino" || e.estado === "por_salir");
  const [abiertaId, abrirEntrega] = useEntregaAbierta(porCerrar.map((e) => e.id));
  const aviso = useAvisoPedidos(carga.fase === "listo" ? servidor.filter((e) => e.estado !== "entregado" && e.estado !== "problema").map((e) => e.id) : null);
  const sinConexion = carga.fase === "listo" && sondeo.fallosSeguidos > 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="m-0 text-sm text-muted-foreground" aria-live="polite">
          {t("restaurantes.chofer.enCamino", { count: activas })} · {etiquetaActualizado(ultimaOk, ahora)}
        </p>
        <Button type="button" variant="outline" className="h-14 shrink-0" loading={sondeo.consultando} onClick={() => sondeo.refrescar()} aria-label={t("restaurantes.chofer.actualizarAria")}>
          <RefreshCw />
          {t("restaurantes.chofer.actualizar")}
        </Button>
      </div>

      {carga.fase === "listo" && <AvisoPedidoNuevo aviso={aviso} />}
      {hoy && hoy.efectivoPorEntregar !== null && (
        <p className="card m-0 p-3 text-base text-foreground tabular-nums">{t("restaurantes.chofer.hoy", { n: hoy.entregasHoy, monto: formatMoney(hoy.efectivoPorEntregar) })}</p>
      )}
      {sinConexion && (
        <p role="status" className="m-0 flex items-center gap-2 rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">
          <WifiOff className="size-4 shrink-0" aria-hidden="true" />
          {t("restaurantes.chofer.sinConexion")}
        </p>
      )}
      {pendientes.length > 0 && (
        <p role="status" className="m-0 rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">
          {sinRespaldo ? t("restaurantes.chofer.pendientesSinRespaldo", { count: pendientes.length }) : t("restaurantes.chofer.pendientesGuardadas", { count: pendientes.length })}
        </p>
      )}

      {carga.fase === "cargando" && <EstadoCargando etiqueta={t("restaurantes.chofer.cargandoEntregas")} />}
      {carga.fase === "error" && <EstadoError mensaje={carga.mensaje} onReintentar={() => sondeo.refrescar()} />}
      {carga.fase === "listo" && lista.length === 0 && (
        <EstadoVacio imagen="moto" titulo={t("restaurantes.chofer.vacioTitulo")} mensaje={t("restaurantes.chofer.vacioTexto")} />
      )}

      {sugerencia.sugerido && (
        <p className="m-0 text-xs text-muted-foreground" data-testid="orden-sugerido">
          {t(sugerencia.desdeTi ? "restaurantes.chofer.orden.desdeTi" : "restaurantes.chofer.orden.desdeRestaurante")}
        </p>
      )}

      {/* Lo recién cerrado (con su «Deshacer») y un pedido con problema nunca se pliegan. */}
      {lista.map((e) => e.id !== abiertaId && (e.estado === "en_camino" || e.estado === "por_salir") ? (
        <FilaEntrega
          key={e.id}
          numero={String(e.numero)}
          lugar={e.direccion.colonia || e.direccion.texto}
          total={e.total}
          forma={e.pago.forma}
          porConfirmar={e.pago.forma === "transferencia" && e.pago.transferencia !== "verificado"}
          estado={e.estado === "por_salir" ? t("restaurantes.chofer.tarjeta.porSalir") : undefined}
          nuevo={aviso.nuevos.has(e.id)}
          onAbrir={() => abrirEntrega(e.id)}
        />
      ) : (
        <TarjetaEntrega
          key={e.id}
          entrega={e}
          ahoraMs={ahora}
          enCurso={enCurso.get(e.id) ?? null}
          pendienteDeEnvio={pendientes.includes(e.id)}
          nuevo={aviso.nuevos.has(e.id)}
          destino={paradas.find((p) => p.orderId === e.id)?.destino ?? null}
          mapa={paradas.length > 0 && numeros.has(e.id) && !pendientes.includes(e.id) ? <MapaParada orderId={e.id} numero={e.numero} paradas={paradas} numeros={numeros} posicion={posicion} /> : undefined}
          onSalir={(x) => void salir(x)}
          onEntregar={setParaEntregar}
          onProblema={setParaProblema}
          onLlamar={(x) => void llamar(x)}
          onDeshacer={(x) => void deshacer(x)}
        />
      ))}

      {pantallaEncendida && <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.chofer.pantallaEncendida")}</p>}
      {carga.fase === "listo" && <SonidoPedidos aviso={aviso} />}

      <ConfirmarEntrega entrega={paraEntregar} onCerrar={() => setParaEntregar(null)} onConfirmar={confirmarEntrega} />
      <ReportarProblema entrega={paraProblema} onCerrar={() => setParaProblema(null)} onConfirmar={confirmarProblema} />
    </div>
  );
}
