// Cola de pedidos del encargado (panel movil del operador, PLAN-PANEL-OPERADOR §5.4-A): pedidos activos del turno por pestanas
// (Nuevos, En preparacion, Listos, En camino), semaforo de tiempo, UN boton grande por pedido (Aceptar -> Listo) y alerta sonora de
// pedido nuevo. Sondeo cada 15 s. Sin datos de ejemplo: lee `GET admin/operacion/cola`; si el servidor aun no lo implementa (501) o falla,
// lo dice con claridad y no pinta nada falso.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, EstadoCargando, EstadoError, EstadoVacio, PageContainer, PageHeader, StatusBadge, Tabs, TabsList, TabsTrigger, notify, useT } from "@atiende/ui";
import type { Clave } from "@atiende/ui";
import { restaurantesOperacion } from "@atiende/ui/i18n/restaurantes/operacion";
import type { ColaSalida, TarjetaPedido as TarjetaPedidoDato } from "@atiende/domain-restaurantes/operacion";
import { Hourglass, Volume2, VolumeX, WifiOff } from "lucide-react";
import { Inbox } from "@atiende/ui/iconos";
import { Link } from "react-router-dom";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import { TarjetaPedido } from "../components/operacion/TarjetaPedido.tsx";
import { useEscritorio } from "../components/operacion/useEscritorio.ts";
import { SILENCIO_MS, crearAlertaRepetida, vibrarAviso } from "../lib/alerta-pedido-nuevo.ts";
import { aceptarPedido, entregarEnMostrador, ErrorOperacion, fetchCola, marcarListo, nuevaLlave } from "../lib/operacion-client.ts";
import { PESTANAS_COLA, conteosPorPestana, minutosVivos, ordenarCola, pestanaDe } from "../lib/operacion-presentacion.ts";
import { semaforoPedido } from "../lib/semaforo.ts";
import type { PestanaCola } from "../lib/operacion-presentacion.ts";
import { etiquetaActualizado, guardarSonido, leerSonido, reproducirAviso } from "../lib/sondeo-pedidos.ts";
import { solicitarWakeLock } from "../lib/wake-lock.ts";
import type { ControlWakeLock, EstadoWakeLock } from "../lib/wake-lock.ts";
import { useSondeoPedidos } from "../lib/use-sondeo-pedidos.ts";

const SONDEO_COLA_MS = 15_000;
type AccionCola = "aceptar" | "listo" | "entregar";

function almacenamiento(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

const TEXTO_WAKE: Readonly<Record<EstadoWakeLock, Clave>> = {
  inactivo: "restaurantes.operacion.cola.wake.inactivo",
  activo: "restaurantes.operacion.cola.wake.activo",
  no_soportado: "restaurantes.operacion.cola.wake.no_soportado",
  denegado: "restaurantes.operacion.cola.wake.denegado",
};

export function OperacionColaPage({ apiBaseUrl, token, propertyId, orgSlug }: RestaurantesShellContext) {
  const t = useT(restaurantesOperacion);
  const enColumnas = useEscritorio();
  const [cola, setCola] = useState<ColaSalida | null>(null);
  const [consultadoEnMs, setConsultadoEnMs] = useState<number>(() => Date.now());
  const [ultimaOk, setUltimaOk] = useState<number | null>(null);
  const [error, setError] = useState<ErrorOperacion | Error | null>(null);
  const [sinConexion, setSinConexion] = useState(false);
  const [pestana, setPestana] = useState<PestanaCola>("nuevos");
  const [ocupados, setOcupados] = useState<ReadonlySet<string>>(new Set());
  const [reconocidos, setReconocidos] = useState<ReadonlySet<string>>(new Set());
  const [sonido, setSonido] = useState<boolean>(() => leerSonido(almacenamiento(), orgSlug, propertyId));
  const [wake, setWake] = useState<EstadoWakeLock>("inactivo");
  const [ahoraMs, setAhoraMs] = useState<number>(() => Date.now());
  const [silenciadaHasta, setSilenciadaHasta] = useState(0);
  const llaves = useRef(new Map<string, string>());
  const wakeRef = useRef<ControlWakeLock | null>(null);
  const fetchImpl = useMemo<typeof fetch>(() => (input, init) => globalThis.fetch(input, init), []);

  // Reloj local: los minutos avanzan entre consultas.
  useEffect(() => {
    const id = window.setInterval(() => setAhoraMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const cargar = useCallback(async () => {
    try {
      const r = await fetchCola(fetchImpl, apiBaseUrl, token, propertyId);
      setCola(r);
      setConsultadoEnMs(Date.now());
      setUltimaOk(Date.now());
      setAhoraMs(Date.now());
      setError(null);
      setSinConexion(false);
    } catch (e) {
      if (e instanceof TypeError) {
        // Fallo de red: se conserva lo ultimo visto y se avisa; sin nada previo que mostrar, la pantalla pide reintentar.
        setSinConexion(true);
        setError(new Error(t("restaurantes.operacion.sinConexionServidor")));
      } else setError(e instanceof Error ? e : new Error(t("restaurantes.operacion.cola.errorCarga")));
      throw e;
    }
  }, [apiBaseUrl, fetchImpl, propertyId, token]);

  const sondeo = useSondeoPedidos({ clave: `${orgSlug}:${propertyId}`, activo: true, consulta: cargar, baseMs: SONDEO_COLA_MS });
  const refrescar = sondeo.refrescar;
  // Primera carga inmediata (el sondeo solo programa la siguiente).
  useEffect(() => {
    void cargar().catch(() => undefined);
  }, [cargar]);

  const pedidos = cola?.pedidos ?? [];
  const conProblema = pedidos.filter((p) => p.estado === "problema").length;
  const pendientes = useMemo(() => pedidos.filter((p) => p.estado === "pending"), [pedidos]);
  const sinReconocer = useMemo(() => pendientes.filter((p) => !reconocidos.has(p.id)), [pendientes, reconocidos]);

  // Alerta: suena mientras haya pedidos nuevos sin reconocer (y el sonido este activado con un toque de la persona).
  const alerta = useMemo(() => crearAlertaRepetida({ reproducir: reproducirAviso, vibrar: vibrarAviso }), []);
  const debeSonar = sonido && sinReconocer.length > 0;
  useEffect(() => {
    if (debeSonar) alerta.iniciar();
    else alerta.detener();
    return () => alerta.detener();
  }, [alerta, debeSonar]);

  useEffect(() => () => void wakeRef.current?.liberar(), []);

  async function activarSonido() {
    setSonido(true);
    guardarSonido(almacenamiento(), orgSlug, propertyId, true);
    reproducirAviso(); // el toque es el gesto que el navegador exige para permitir audio
    wakeRef.current?.liberar().catch(() => undefined);
    wakeRef.current = await solicitarWakeLock(setWake);
  }
  function desactivarSonido() {
    setSonido(false);
    guardarSonido(almacenamiento(), orgSlug, propertyId, false);
    void wakeRef.current?.liberar();
    wakeRef.current = null;
  }

  const reconocer = useCallback((p: TarjetaPedidoDato) => setReconocidos((s) => new Set(s).add(p.id)), []);

  async function ejecutar(p: TarjetaPedidoDato, accion: AccionCola) {
    const clave = `${p.id}:${accion}`;
    if (ocupados.has(p.id)) return;
    setOcupados((s) => new Set(s).add(p.id));
    reconocer(p);
    const llave = llaves.current.get(clave) ?? nuevaLlave(); // se conserva si hay que reintentar: el servidor no duplica
    llaves.current.set(clave, llave);
    try {
      if (accion === "aceptar") await aceptarPedido(fetchImpl, apiBaseUrl, token, propertyId, p.id, llave);
      else if (accion === "listo") await marcarListo(fetchImpl, apiBaseUrl, token, propertyId, p.id, llave);
      else await entregarEnMostrador(fetchImpl, apiBaseUrl, token, propertyId, p.id, llave);
      llaves.current.delete(clave);
      notify.success(t(accion === "aceptar" ? "restaurantes.operacion.cola.exito.aceptar" : accion === "listo" ? "restaurantes.operacion.cola.exito.listo" : "restaurantes.operacion.cola.exito.entregar", { numero: String(p.numero) }));
    } catch (e) {
      if (e instanceof ErrorOperacion && e.esEstadoCambio) {
        llaves.current.delete(clave);
        notify.info(t("restaurantes.operacion.cola.yaCambio", { numero: String(p.numero) }));
      } else {
        if (e instanceof ErrorOperacion && e.status >= 400 && e.status < 500) llaves.current.delete(clave);
        notify.error(e instanceof ErrorOperacion ? e.message : t("restaurantes.operacion.errorSinRed"));
      }
    } finally {
      setOcupados((s) => {
        const n = new Set(s);
        n.delete(p.id);
        return n;
      });
      refrescar();
    }
  }

  const base = `/restaurantes/${orgSlug}/operacion`;
  const conteos = useMemo(() => conteosPorPestana(pedidos), [pedidos]);
  const porPestana = useMemo(() => {
    const de = (cual: PestanaCola) => ordenarCola(pedidos.filter((p) => pestanaDe(p) === cual), consultadoEnMs, ahoraMs);
    return { nuevos: de("nuevos"), preparacion: de("preparacion"), listos: de("listos"), camino: de("camino") };
  }, [ahoraMs, consultadoEnMs, pedidos]);
  const sinNada = PESTANAS_COLA.every((x) => conteos[x.valor] === 0);
  // Rojo solo si alguno ya pasó de tarde: que haya pedidos nuevos es lo normal.
  const nuevosTarde = porPestana.nuevos.some((p) => semaforoPedido(p.estado, p.canal, minutosVivos(p, consultadoEnMs, ahoraMs)) === "rojo");

  if (cola === null && error === null) {
    return (
      <PageContainer padding="none">
        <PageHeader titulo={t("restaurantes.operacion.cola.titulo")} />
        <EstadoCargando variante="tarjeta" etiqueta={t("restaurantes.operacion.cola.cargando")} />
      </PageContainer>
    );
  }
  if (cola === null && error !== null) {
    const noDisponible = error instanceof ErrorOperacion && error.esNoDisponible;
    return (
      <PageContainer padding="none">
        <PageHeader titulo={t("restaurantes.operacion.cola.titulo")} />
        {noDisponible ? (
          <EstadoVacio icon={Hourglass} titulo={t("restaurantes.operacion.cola.titulo")} mensaje={t("restaurantes.operacion.cola.noDisponible")} />
        ) : (
          <EstadoError mensaje={error.message} onReintentar={() => void cargar().catch(() => undefined)} />
        )}
      </PageContainer>
    );
  }

  const sonando = sonido && silenciadaHasta <= ahoraMs;
  const lista = (cual: PestanaCola) => (
    <ul className="space-y-3" aria-label={t("restaurantes.operacion.cola.listaAria", { pestana: String(PESTANAS_COLA.find((x) => x.valor === cual)?.etiqueta) })}>
      {porPestana[cual].map((p) => (
        <li key={p.id}>
          <TarjetaPedido
            pedido={p}
            minutos={minutosVivos(p, consultadoEnMs, ahoraMs)}
            ocupado={ocupados.has(p.id)}
            sinReconocer={p.estado === "pending" && !reconocidos.has(p.id)}
            alAccion={(pedido, accion) => void ejecutar(pedido, accion)}
            alReconocer={reconocer}
            rutaViajes={`${base}/viajes`}
          />
        </li>
      ))}
    </ul>
  );
  const cuenta = (cual: PestanaCola) => (
    <StatusBadge tone={cual === "nuevos" && nuevosTarde ? "danger" : "neutral"} dot={false} className="ml-1.5 text-sm" aria-label={t("restaurantes.operacion.cola.conteoAria", { n: conteos[cual] })}>
      {conteos[cual]}
    </StatusBadge>
  );

  return (
    <PageContainer padding="none">
      <PageHeader
        titulo={t("restaurantes.operacion.cola.titulo")}
        atras={{ to: `/restaurantes/${orgSlug}/pedidos` }}
        meta={<span aria-live="off">{etiquetaActualizado(ultimaOk, ahoraMs)}</span>}
        acciones={
          <Button type="button" variant={sonido ? "outline" : "default"} className="h-auto min-h-12 whitespace-normal py-2 text-base" onClick={() => (sonido ? desactivarSonido() : void activarSonido())} iconLeft={sonido ? <Volume2 className="size-5" aria-hidden="true" /> : <VolumeX className="size-5" aria-hidden="true" />}>
            {t(sonido ? "restaurantes.operacion.sonidoActivado" : "restaurantes.operacion.cola.activarSonido")}
          </Button>
        }
      />
      <div className={enColumnas ? "w-full min-w-0 space-y-3 pb-6" : "mx-auto w-full min-w-0 max-w-3xl space-y-3 pb-6"}>
        <p className="text-sm text-muted-foreground">
          {sonido ? `${t(TEXTO_WAKE[wake])} ` : ""}
          {t("restaurantes.operacion.avisoSonidoLimites")}
        </p>
        {sinConexion && (
          <div role="status" className="flex items-center gap-2 rounded-[18px] bg-warning-tint px-4 py-3 text-ui text-warning">
            <WifiOff className="size-5 shrink-0" aria-hidden="true" />
            {t("restaurantes.operacion.sinConexionReintentando")}
          </div>
        )}
        {error && cola !== null && !sinConexion && <EstadoError compacto mensaje={error.message} onReintentar={() => void cargar().catch(() => undefined)} />}

        <div aria-live="polite" className="space-y-2">
          {sinReconocer.length > 0 && (
            <div role="alert" className="space-y-2 rounded-lg border-2 border-primary bg-card p-3">
              <p className="text-lg font-bold text-foreground">
                {sinReconocer.length === 1 ? t("restaurantes.operacion.cola.nuevoUno", { numero: String(sinReconocer[0]!.numero) }) : t("restaurantes.operacion.cola.nuevosVarios", { n: sinReconocer.length })}
              </p>
              {sonando ? <p className="text-base text-muted-foreground">{t("restaurantes.operacion.cola.tocaParaDetener")}</p> : null}
              {sonando ? (
                <Button
                  type="button"
                  variant="outline"
                  className="h-14 w-full text-lg min-[701px]:w-auto min-[701px]:px-8"
                  onClick={() => {
                    alerta.silenciar();
                    setSilenciadaHasta(Date.now() + SILENCIO_MS);
                  }}
                >
                  {t("restaurantes.operacion.cola.silenciar")}
                </Button>
              ) : null}
              {sonido && silenciadaHasta > ahoraMs && <p className="text-sm text-muted-foreground">{t("restaurantes.operacion.silenciado5")}</p>}
            </div>
          )}
        </div>

        {conProblema > 0 && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-[18px] bg-destructive-tint px-4 py-3 text-ui text-destructive">
            <span>{conProblema === 1 ? t("restaurantes.operacion.cola.problemaUno") : t("restaurantes.operacion.cola.problemaVarios", { n: conProblema })}</span>
            <Button asChild variant="outline" className="h-12">
              <Link to={`/restaurantes/${orgSlug}/pedidos`}>{t("restaurantes.operacion.cola.problemaVer")}</Link>
            </Button>
          </div>
        )}

        {sinNada ? (
          <EstadoVacio imagen="comanda" titulo={t("restaurantes.operacion.cola.vacioTodo")} mensaje={t("restaurantes.operacion.cola.vacioTodoMensaje")} />
        ) : enColumnas ? (
          <div className="grid grid-cols-4 items-start gap-4" data-testid="cola-columnas">
            {PESTANAS_COLA.map((pes) => (
              <section key={pes.valor} aria-labelledby={`cola-${pes.valor}`} className="min-w-0 space-y-3" data-testid={`columna-${pes.valor}`}>
                <h2 id={`cola-${pes.valor}`} className="sec-t flex items-center">
                  {pes.etiqueta}
                  {cuenta(pes.valor)}
                </h2>
                {porPestana[pes.valor].length === 0 ? <p className="text-ui text-muted-foreground">{t("restaurantes.operacion.cola.columnaVacia")}</p> : lista(pes.valor)}
              </section>
            ))}
          </div>
        ) : (
          <>
            <Tabs value={pestana} onValueChange={(v) => setPestana(v as PestanaCola)}>
              <TabsList className="grid h-auto w-full grid-cols-2 gap-1 sm:grid-cols-4">
                {PESTANAS_COLA.map((pes) => (
                  <TabsTrigger aria-controls={undefined} key={pes.valor} value={pes.valor} className="h-12 justify-center text-base" data-testid={`pestana-${pes.valor}`}>
                    {pes.etiqueta}
                    {cuenta(pes.valor)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            {porPestana[pestana].length === 0 ? (
              <EstadoVacio icon={Inbox} titulo={t("restaurantes.operacion.cola.vacioTitulo")} mensaje={t("restaurantes.operacion.cola.vacio", { pestana: String(PESTANAS_COLA.find((x) => x.valor === pestana)?.etiqueta) })} />
            ) : (
              lista(pestana)
            )}
          </>
        )}
      </div>
    </PageContainer>
  );
}
