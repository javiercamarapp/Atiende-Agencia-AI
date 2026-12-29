// R-21: bandeja de conversaciones por sucursal (WhatsApp y llamadas), toma por una persona (el agente deja de
// responder), devolucion al agente, notas internas, cobertura de turno (quien esta de guardia) y registro de
// callbacks. Contrato: lib/conversaciones-client.ts. Tres estados honestos: cargando, `disponible: false` (la
// migracion 028 todavia no esta aplicada: NUNCA se confunde con una bandeja vacia) y datos.
import { LogoServicio } from "../../../components/LogoServicio.tsx";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, UserRoundCheck, WifiOff } from "lucide-react";
import { ArrowLeft, CircleAlert, MessageSquare, Phone } from "@atiende/ui/iconos";
import { Button, EstadoCargando, EstadoError, EstadoVacio, Input, Selector, PageContainer, PageHeader, Plegado, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger, Textarea, cn, notify, useConfirm, useT, RanuraAvisosPagina } from "@atiende/ui";
import type { Traductor } from "@atiende/ui";
import { restaurantesConversaciones } from "@atiende/ui/i18n/restaurantes/conversaciones";
import { ArcoEspera } from "@atiende/ui/plan/ArcoEspera";
import { Hilo } from "../components/conversaciones/Hilo.tsx";
import { telefonoLegible } from "../components/pedidos/formato.ts";
import {
  CANAL_LABEL,
  ESTADO_LABEL,
  agregarNota,
  consultarRetomar,
  fetchBandeja,
  fetchDetalle,
  liberarHandoff,
  responderWhatsapp,
  retomarConversacion,
  textoEscalacion,
  tomarConversacion,
} from "../lib/conversaciones-client.ts";
import { fechaHoraEsMx } from "../../../lib/formato-fecha.ts";
import type { BandejaWire, BandejaItemWire, ConversacionCanal, DetalleWire, HandoffEstado, RetomarWire } from "../lib/conversaciones-client.ts";
import { useSondeoPedidos } from "../lib/use-sondeo-pedidos.ts";
import { CallbacksPanel, duracion } from "./CallbacksPanel.tsx";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";


function hora(iso: string | null): string {
  if (!iso) return "";
  try {
    return fechaHoraEsMx(iso);
  } catch {
    return iso;
  }
}

function mensaje(err: unknown, porDefecto: string): string {
  return err instanceof Error ? err.message : porDefecto;
}

/** Cada cuánto se consultan la lista y el hilo abierto: solo con la pestaña visible, nunca dos a la vez y con más espera si falla. */
const SONDEO_LISTA_MS = 20_000;
const SONDEO_HILO_MS = 10_000;

const claveItem = (i: Pick<BandejaItemWire, "canal" | "conversationId">): string => `${i.canal}:${i.conversationId}`;

interface Borrador {
  readonly respuesta: string;
  readonly nota: string;
}

/** Une paginas de la bandeja: cada conversacion una sola vez y nunca una que ya esta en `yaVisibles`. */
export function sinRepetir(items: readonly BandejaItemWire[], yaVisibles: readonly BandejaItemWire[]): BandejaItemWire[] {
  const vistas = new Set(yaVisibles.map(claveItem));
  return items.filter((i) => !vistas.has(claveItem(i)) && Boolean(vistas.add(claveItem(i))));
}

const LUGAR: Readonly<Partial<Record<HandoffEstado, number>>> = { pendiente: 0, tomada: 1 };

/** Quien espera a una persona va arriba, primero quien lleva más tiempo; luego las tomadas y el resto, en el orden en que llegaron (puro: con test). */
export function ordenarBandeja(items: readonly BandejaItemWire[]): BandejaItemWire[] {
  const lugar = (i: BandejaItemWire) => LUGAR[i.estado] ?? 2;
  return [...items].sort((a, b) => lugar(a) - lugar(b) || (a.estado === "pendiente" && b.estado === "pendiente" ? (a.solicitadaEn ?? a.actividadEn).localeCompare(b.solicitadaEn ?? b.actividadEn) : 0));
}

/** El orden que ya se ve, con lo nuevo al final: mientras alguien escribe, la lista no se mueve bajo su mano (puro: con test). */
export function conservarOrden(items: readonly BandejaItemWire[], claves: readonly string[]): BandejaItemWire[] {
  const lugar = new Map(claves.map((k, i) => [k, i]));
  return [...items].sort((a, b) => (lugar.get(claveItem(a)) ?? claves.length) - (lugar.get(claveItem(b)) ?? claves.length));
}

export type GrupoBandeja = "esperan" | "persona" | "agente" | "resueltas";
const GRUPOS: readonly GrupoBandeja[] = ["esperan", "persona", "agente", "resueltas"];
const GRUPO_DE: Readonly<Record<HandoffEstado, GrupoBandeja>> = { pendiente: "esperan", tomada: "persona", agente: "agente", devuelta: "agente", cerrada: "resueltas" };

/** Quién espera y quién la lleva, en ese orden y sin grupos vacíos. `vistos` = el grupo que ya se veía: mientras alguien escribe nadie cambia de lugar (puro: con test). */
export function agruparBandeja(items: readonly BandejaItemWire[], vistos?: ReadonlyMap<string, GrupoBandeja>): readonly { readonly grupo: GrupoBandeja; readonly items: readonly BandejaItemWire[] }[] {
  const grupoDe = (i: BandejaItemWire) => vistos?.get(claveItem(i)) ?? GRUPO_DE[i.estado];
  return GRUPOS.map((grupo) => ({ grupo, items: items.filter((i) => grupoDe(i) === grupo) })).filter((g) => g.items.length > 0);
}

const escribiendo = (): boolean => typeof document !== "undefined" && /^(TEXTAREA|INPUT)$/.test(document.activeElement?.tagName ?? "");

/** Los avisos de llamadas por devolver abren directo esa pestaña (`?ver=llamadas`). */
function pestanaDeEnlace(): "bandeja" | "callbacks" {
  return typeof window !== "undefined" && new URLSearchParams(window.location.search).get("ver") === "llamadas" ? "callbacks" : "bandeja";
}

export function ConversacionesPage(ctx: RestaurantesShellContext) {
  const { apiBaseUrl, token, propertyId } = ctx;
  const t = useT(restaurantesConversaciones);
  const [estado, setEstado] = useState<HandoffEstado | "">("");
  const [canal, setCanal] = useState<ConversacionCanal | "">("");
  const [data, setData] = useState<BandejaWire | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reintento, setReintento] = useState(0);
  const [seleccion, setSeleccion] = useState<{ canal: ConversacionCanal; id: string } | null>(null);
  /** Paginas pedidas con «Ver más»: la lista se arma con la primera pagina (la que se refresca sola) y estas, sin repetir. */
  const [mas, setMas] = useState<{ readonly items: readonly BandejaItemWire[]; readonly siguiente: number | null } | null>(null);
  const [cargandoMas, setCargandoMas] = useState(false);

  // Pestaña: la del enlace al entrar y cada vez que el enlace cambia (un aviso tocado estando ya aquí).
  const pestanaEnlace = pestanaDeEnlace();
  const [pestana, setPestana] = useState<string>(pestanaEnlace);
  useEffect(() => setPestana(pestanaEnlace), [pestanaEnlace]);
  // Conversaciones con actividad posterior a la que la persona ya vio. Lo que estaba en la primera lista no cuenta como nuevo.
  const actividadVista = useRef<Map<string, string>>(new Map());
  const [conNuevos, setConNuevos] = useState<ReadonlySet<string>>(new Set());
  /** Lo que se estaba escribiendo en cada conversacion: sobrevive a abrir otra o cambiar de pestaña. */
  const borradores = useRef<Map<string, Borrador>>(new Map());
  const primeraRef = useRef<BandejaWire | null>(null);
  const seleccionRef = useRef(seleccion);
  seleccionRef.current = seleccion;

  const recargar = useCallback(() => setReintento((n) => n + 1), []);

  const elegir = useCallback((i: BandejaItemWire) => {
    actividadVista.current.set(claveItem(i), i.actividadEn);
    setConNuevos((previo) => new Set([...previo].filter((k) => k !== claveItem(i))));
    setSeleccion({ canal: i.canal, id: i.conversationId });
    irADetalle.current = true;
  }, []);

  // En pantallas de una columna el detalle ocupa el lugar de la lista (con «Volver»): el foco va con el, para que se vea y se lea lo que se toco.
  const irADetalle = useRef(false);
  const detalleRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!irADetalle.current) return;
    irADetalle.current = false;
    if (!window.matchMedia?.("(min-width: 1001px)").matches) detalleRef.current?.focus();
  }, [seleccion]);

  /** Compara la lista recién leída con lo ya visto. La conversación abierta se da por vista: su hilo se actualiza solo. */
  const marcarNuevos = useCallback((items: readonly BandejaItemWire[], avisar: boolean) => {
    const abierta = seleccionRef.current ? `${seleccionRef.current.canal}:${seleccionRef.current.id}` : null;
    const llegaron: string[] = [];
    for (const i of items) {
      const k = claveItem(i);
      const antes = actividadVista.current.get(k);
      if (avisar && k !== abierta && antes !== i.actividadEn) llegaron.push(k);
      else actividadVista.current.set(k, i.actividadEn);
    }
    if (llegaron.length > 0) setConNuevos((previo) => new Set([...previo, ...llegaron]));
  }, []);

  // Al cambiar un filtro se muestra el esqueleto; al RECARGAR tras una accion (tomar/devolver...) se conserva la lista
  // para no desmontar el detalle abierto (perderia su aviso y el texto en curso).
  const filtroActual = `${propertyId}|${estado}|${canal}`;
  const ultimoFiltro = useRef(filtroActual);

  /** Primera pagina recien leida. Con mas paginas a la vista, lo que un mensaje nuevo empujo fuera de la primera no desaparece: pasa a las agregadas. */
  const recibirPrimera = useCallback((b: BandejaWire) => {
    const antes = primeraRef.current;
    primeraRef.current = b;
    setData(b);
    if (antes) setMas((m) => (m ? { ...m, items: sinRepetir([...antes.items, ...m.items], b.items) } : m));
  }, []);

  async function verMas() {
    const offset = mas ? mas.siguiente : (data?.nextOffset ?? null);
    if (offset === null) return;
    const filtro = filtroActual;
    setCargandoMas(true);
    try {
      const b = await fetchBandeja(fetch, apiBaseUrl, token, propertyId, { estado, canal, offset });
      if (ultimoFiltro.current !== filtro) return;
      marcarNuevos(b.items, false);
      setMas((m) => ({ items: sinRepetir([...(m?.items ?? []), ...b.items], primeraRef.current?.items ?? []), siguiente: b.nextOffset }));
    } catch (err) {
      notify.error(mensaje(err, t("restaurantes.conversaciones.error.bandeja")));
    } finally {
      setCargandoMas(false);
    }
  }

  useEffect(() => {
    let cancelado = false;
    if (ultimoFiltro.current !== filtroActual) {
      ultimoFiltro.current = filtroActual;
      primeraRef.current = null;
      setData(null);
      setMas(null);
      // Otro filtro es otra lista: lo que aparezca en ella no es «nuevo».
      setConNuevos(new Set());
    }
    setError(null);
    (async () => {
      try {
        const b = await fetchBandeja(fetch, apiBaseUrl, token, propertyId, { estado, canal });
        if (cancelado) return;
        recibirPrimera(b);
        marcarNuevos(b.items, false);
        const primera = ordenarBandeja(b.items)[0];
        // En escritorio la primera conversacion se abre sola (solo lectura); en el movil la lista va primero.
        if (primera && window.matchMedia?.("(min-width: 1001px)").matches) setSeleccion((x) => x ?? { canal: primera.canal, id: primera.conversationId });
      } catch (err) {
        if (!cancelado) setError(mensaje(err, t("restaurantes.conversaciones.error.bandeja")));
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, estado, canal, reintento, filtroActual]);

  // Sondeo de la lista: reemplaza los datos sin desmontar nada (el hilo abierto, su texto a medias y el foco se conservan).
  const sondeo = useSondeoPedidos({
    clave: `${apiBaseUrl}|${propertyId}|${filtroActual}`,
    activo: pestana === "bandeja" && data?.disponible === true,
    baseMs: SONDEO_LISTA_MS,
    consulta: async () => {
      const b = await fetchBandeja(fetch, apiBaseUrl, token, propertyId, { estado, canal });
      if (ultimoFiltro.current !== filtroActual) return;
      marcarNuevos(b.items, true);
      recibirPrimera(b);
      setError(null);
    },
  });

  const ordenVisto = useRef<readonly string[]>([]);
  const gruposVistos = useRef<ReadonlyMap<string, GrupoBandeja>>(new Map());
  const grupos = useMemo(() => {
    const todas = [...(data?.items ?? []), ...(mas?.items ?? [])];
    const quieta = escribiendo() && ordenVisto.current.length > 0;
    const orden = quieta ? conservarOrden(todas, ordenVisto.current) : ordenarBandeja(todas);
    ordenVisto.current = orden.map(claveItem);
    const armados = agruparBandeja(orden, quieta ? gruposVistos.current : undefined);
    gruposVistos.current = new Map(armados.flatMap((g) => g.items.map((i) => [claveItem(i), g.grupo] as const)));
    return armados;
  }, [data, mas]);

  const telefonoDe = (s: { readonly canal: ConversacionCanal; readonly id: string }): string | null => grupos.flatMap((g) => g.items).find((i) => i.canal === s.canal && i.conversationId === s.id)?.telefono ?? null;

  // Sin agente de voz solo hay WhatsApp: ni filtro con una sola opcion ni textos de llamadas. La lista de avisos se queda siempre: ahi deja el
  // agente de WhatsApp las facturas, llegadas y clientes que esperan a una persona.
  const conVoz = ctx.capacidades?.voz !== false;

  return (
    <PageContainer padding="none">
      <PageHeader titulo={t("restaurantes.conversaciones.titulo")} descripcion={t(conVoz ? "restaurantes.conversaciones.intro" : "restaurantes.conversaciones.introWa")} avisos={false} />

      <Tabs value={pestana} onValueChange={setPestana}>
        <TabsList>
          <TabsTrigger value="bandeja">{t("restaurantes.conversaciones.tab.bandeja")}</TabsTrigger>
          <TabsTrigger value="callbacks">{t(conVoz ? "restaurantes.conversaciones.tab.callbacks" : "restaurantes.conversaciones.tab.callbacksWa")}</TabsTrigger>
        </TabsList>
        <RanuraAvisosPagina />

        <TabsContent value="bandeja" className="flex flex-col gap-4">
          <p aria-live="polite" className="sr-only">
            {conNuevos.size > 0 ? t("restaurantes.conversaciones.nuevas", { count: conNuevos.size }) : ""}
          </p>
          {data && sondeo.fallosSeguidos > 0 && (
            <p role="status" className="m-0 flex items-center gap-2 text-sm font-semibold text-destructive">
              <WifiOff className="size-4 shrink-0" aria-hidden="true" />
              {t("restaurantes.conversaciones.sinConexion")}
            </p>
          )}

          <div className={cn("flex flex-wrap items-center gap-2", seleccion && "max-[1000px]:hidden")}>
            {data ? (
              <p className="m-0 flex min-w-0 items-center gap-2 text-sm text-foreground max-sm:w-full sm:mr-auto" role="note" aria-label={t("restaurantes.conversaciones.guardia.titulo")}>
                <UserRoundCheck aria-hidden="true" className="size-4 shrink-0 text-primary" />
                <span className="min-w-0">
                  <span className="text-muted-foreground">{t("restaurantes.conversaciones.guardia.titulo")}: </span>
                  {data.cobertura.sinCobertura ? (
                    <span className="font-semibold text-destructive">{t("restaurantes.conversaciones.guardia.nadie")}</span>
                  ) : (
                    data.cobertura.guardia
                      .map((g) => `${g.nombre ?? t("restaurantes.conversaciones.guardia.sinNombre")}, ${g.turno} (${g.orden === 1 ? t("restaurantes.conversaciones.guardia.principal") : t("restaurantes.conversaciones.guardia.respaldo", { n: g.orden - 1 })})`)
                      .join(" · ")
                  )}
                </span>
              </p>
            ) : null}
            <Selector aria-label={t("restaurantes.conversaciones.filtro.estado")} value={estado} onChange={(e) => setEstado(e.target.value as HandoffEstado | "")} wrapperClassName="min-w-0 max-sm:flex-1 sm:w-auto sm:min-w-48">
              <option value="">{t("restaurantes.conversaciones.filtro.todosEstados")}</option>
              {(Object.keys(ESTADO_LABEL) as HandoffEstado[]).map((e) => (
                <option key={e} value={e}>
                  {ESTADO_LABEL[e]}
                </option>
              ))}
            </Selector>
            {conVoz && (
              <Selector aria-label={t("restaurantes.conversaciones.filtro.canal")} value={canal} onChange={(e) => setCanal(e.target.value as ConversacionCanal | "")} wrapperClassName="min-w-0 max-sm:flex-1 sm:w-auto sm:min-w-48">
                <option value="">{t("restaurantes.conversaciones.filtro.todosCanales")}</option>
                <option value="whatsapp">{t("restaurantes.conversaciones.canal.whatsapp")}</option>
                <option value="voz">{t("restaurantes.conversaciones.filtro.llamadas")}</option>
              </Selector>
            )}
          </div>

          {error && <EstadoError mensaje={error} onReintentar={recargar} />}
          {!error && data === null && <EstadoCargando lineas={4} />}
          {!error && data && !data.disponible && (
            <EstadoVacio imagen="conversacion" titulo={t("restaurantes.conversaciones.noDisponible.titulo")} mensaje={t("restaurantes.conversaciones.noDisponible.mensaje")} />
          )}
          {!error && data && data.disponible && data.items.length === 0 &&
            (estado === "" && canal === "" ? (
              <EstadoVacio imagen="conversacion" titulo={t("restaurantes.conversaciones.vacio.titulo")} mensaje={t("restaurantes.conversaciones.vacio.mensaje")} />
            ) : (
              <p role="status" className="m-0 flex flex-wrap items-center gap-3 text-ui text-muted-foreground">
                {t("restaurantes.conversaciones.sinResultados")}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEstado("");
                    setCanal("");
                  }}
                >
                  {t("restaurantes.conversaciones.quitarFiltros")}
                </Button>
              </p>
            ))}

          {!error && data && data.disponible && data.items.length > 0 && (
            <div className="conv">
              <section className={cn("card conv-l max-[1000px]:!max-h-none", seleccion && "max-[1000px]:hidden")} aria-label={t("restaurantes.conversaciones.lista")}>
                {grupos.map((g) => (
                  <section key={g.grupo} aria-labelledby={`grupo-${g.grupo}`} data-testid={`grupo-${g.grupo}`} className="border-b border-border last:border-b-0">
                    <h2 id={`grupo-${g.grupo}`} className="m-0 px-4 pb-1 pt-3 text-xs font-semibold text-muted-foreground">
                      {t(`restaurantes.conversaciones.grupo.${g.grupo}` as const)}
                    </h2>
                    <ul>
                      {g.items.map((i) => (
                        <FilaConversacion key={claveItem(i)} item={i} activa={seleccion?.id === i.conversationId} nueva={conNuevos.has(claveItem(i))} onElegir={() => elegir(i)} />
                      ))}
                    </ul>
                  </section>
                ))}
                {(mas ? mas.siguiente : data.nextOffset) !== null && (
                  <div className="flex justify-center p-3">
                    <Button type="button" size="sm" variant="outline" loading={cargandoMas} onClick={() => void verMas()}>
                      {t("restaurantes.conversaciones.verMas")}
                    </Button>
                  </div>
                )}
              </section>
              {seleccion ? (
                <div ref={detalleRef} tabIndex={-1} className="flex min-w-0 flex-col gap-3 focus:outline-none">
                  <Button type="button" variant="outline" size="sm" className="self-start min-[1001px]:hidden" onClick={() => setSeleccion(null)} iconLeft={<ArrowLeft aria-hidden="true" />}>
                    {t("restaurantes.conversaciones.volverLista")}
                  </Button>
                  <DetalleConversacion key={`${seleccion.canal}:${seleccion.id}`} ctx={ctx} canal={seleccion.canal} conversationId={seleccion.id} telefono={telefonoDe(seleccion)} onCambio={recargar} borradores={borradores.current} />
                </div>
              ) : (
                <EstadoVacio className="max-[1000px]:hidden" icon={MessageSquare} titulo={t("restaurantes.conversaciones.elige")} mensaje={t("restaurantes.conversaciones.eligeAyuda")} />
              )}
            </div>
          )}
        </TabsContent>

        <TabsContent value="callbacks">
          <CallbacksPanel ctx={ctx} />
        </TabsContent>
      </Tabs>
    </PageContainer>
  );
}

/** «Hace 12 min»; en el primer minuto, «Ahora». */
function textoHace(iso: string, t: Traductor): string {
  const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (!Number.isFinite(min)) return "";
  return min < 1 ? t("restaurantes.conversaciones.ahora") : t("restaurantes.conversaciones.hace", { tiempo: duracion(min) });
}

const TINTA_NIVEL = { 0: "text-muted-foreground", 1: "text-warning", 2: "text-destructive" } as const;

function FilaConversacion({ item, activa, nueva, onElegir }: { item: BandejaItemWire; activa: boolean; nueva: boolean; onElegir: () => void }) {
  const t = useT(restaurantesConversaciones);
  const e = item.escalacion;
  const esc = textoEscalacion(e);
  const espera = item.estado === "pendiente";
  const desde = espera ? (item.solicitadaEn ?? item.actividadEn) : item.actividadEn;
  return (
    <li>
      <button type="button" onClick={onElegir} aria-current={activa ? "true" : undefined} className={cn("conv-i", activa && "on")}>
        <ArcoEspera minutos={espera && e ? e.minutosEspera : null} tope={e?.topeMin ?? null} nivel={e?.nivel ?? 0} icono={item.canal === "voz" ? <Phone /> : <LogoServicio nombre="WhatsApp" />} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="li-t min-w-0 truncate tabular-nums">
              {item.telefono ? (
                <>
                  <span className="sr-only">{CANAL_LABEL[item.canal]} </span>
                  {telefonoLegible(item.telefono)}
                </>
              ) : (
                CANAL_LABEL[item.canal]
              )}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground" title={hora(desde)}>
              {textoHace(desde, t)}
            </span>
          </span>
          <span className={cn("block truncate text-ui", nueva ? "font-semibold text-foreground" : "text-foreground/80")}>{item.vistaPrevia || t("restaurantes.conversaciones.sinMensajes")}</span>
          {nueva || item.estado === "devuelta" || (item.estado === "tomada" && item.tomadaPorNombre) ? (
            <span className="li-s mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
              {nueva && <StatusBadge tone="info">{t("restaurantes.conversaciones.nuevo")}</StatusBadge>}
              {item.estado === "tomada" && item.tomadaPorNombre ? <span>{t("restaurantes.conversaciones.laTieneFila", { nombre: item.tomadaPorNombre })}</span> : null}
              {item.estado === "devuelta" ? <span>{ESTADO_LABEL.devuelta}</span> : null}
            </span>
          ) : null}
          {esc && e && (
            <span className={cn("mt-1 flex items-start gap-1 text-xs font-semibold", TINTA_NIVEL[e.nivel])}>
              <CircleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
              {esc}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

function DetalleConversacion({ ctx, canal, conversationId, telefono, onCambio, borradores }: { ctx: RestaurantesShellContext; canal: ConversacionCanal; conversationId: string; telefono: string | null; onCambio: () => void; borradores: Map<string, Borrador> }) {
  const { apiBaseUrl, token, propertyId, staffEmail } = ctx;
  const t = useT(restaurantesConversaciones);
  const [d, setD] = useState<DetalleWire | null>(null);
  const [error, setError] = useState<string | null>(null);
  // El resultado de una accion: un exito se anuncia como estado y un fallo como alerta con estilo de error (QA-restaurantes-R1-botones-04).
  const [aviso, setAviso] = useState<{ readonly tipo: "ok" | "error"; readonly texto: string } | null>(null);
  const claveBorrador = `${canal}:${conversationId}`;
  const [nota, setNota] = useState(() => borradores.get(claveBorrador)?.nota ?? "");
  const [respuesta, setRespuesta] = useState(() => borradores.get(claveBorrador)?.respuesta ?? "");
  useEffect(() => {
    if (nota === "" && respuesta === "") borradores.delete(claveBorrador);
    else borradores.set(claveBorrador, { nota, respuesta });
  }, [borradores, claveBorrador, nota, respuesta]);
  // Plegadas, salvo que haya una nota a medio escribir.
  const [notasAbiertas, setNotasAbiertas] = useState(() => nota !== "");
  const [ocupado, setOcupado] = useState(false);
  const [version, setVersion] = useState(0);
  // «Retomar» (más de 24 h sin mensajes del cliente): `null` = consultando o sin respuesta; entonces queda el formulario de siempre y el servidor decide.
  const [retomar, setRetomar] = useState<RetomarWire | null>(null);
  const { confirmar, dialogo } = useConfirm();
  const hilo = useRef<HTMLElement>(null);
  /** ¿La persona está leyendo el final del hilo? Solo entonces un mensaje nuevo mueve la vista. */
  const alFinal = useRef(true);
  const mensajesPintados = useRef(0);
  const [mensajesAbajo, setMensajesAbajo] = useState(false);

  // Sondeo del hilo: solo cambia los mensajes, las notas y el estado; el texto a medias vive aparte y no se toca. Un fallo no borra lo que ya se ve.
  useSondeoPedidos({
    clave: `${apiBaseUrl}|${propertyId}|${canal}|${conversationId}`,
    activo: d !== null,
    baseMs: SONDEO_HILO_MS,
    consulta: async () => setD(await fetchDetalle(fetch, apiBaseUrl, token, propertyId, canal, conversationId)),
  });

  const totalMensajes = d?.mensajes.length ?? 0;
  useLayoutEffect(() => {
    const caja = hilo.current;
    if (!caja || totalMensajes === mensajesPintados.current) return;
    if (alFinal.current) caja.scrollTop = caja.scrollHeight;
    else if (totalMensajes > mensajesPintados.current) setMensajesAbajo(true);
    mensajesPintados.current = totalMensajes;
  }, [totalMensajes]);

  function alDesplazar(): void {
    const caja = hilo.current;
    if (!caja) return;
    alFinal.current = caja.scrollHeight - caja.scrollTop - caja.clientHeight < 40;
    if (alFinal.current) setMensajesAbajo(false);
  }
  function irAlFinal(): void {
    const caja = hilo.current;
    if (!caja) return;
    caja.scrollTop = caja.scrollHeight;
    alFinal.current = true;
    setMensajesAbajo(false);
    caja.focus({ preventScroll: true });
  }

  // Se vuelve a preguntar cuando cambia la toma, tras cada acción y cuando entra un mensaje (la respuesta del cliente reabre la conversación).
  const handoffTomado = canal === "whatsapp" && d?.handoff?.estado === "tomada" ? d.handoff.handoffId : null;
  useEffect(() => {
    if (!handoffTomado) {
      setRetomar(null);
      return;
    }
    let cancelado = false;
    consultarRetomar(fetch, apiBaseUrl, token, propertyId, handoffTomado).then(
      (r) => !cancelado && setRetomar(r && typeof r.puede === "boolean" ? r : null),
      () => !cancelado && setRetomar(null),
    );
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, handoffTomado, version, totalMensajes]);

  useEffect(() => {
    let cancelado = false;
    (async () => {
      try {
        const r = await fetchDetalle(fetch, apiBaseUrl, token, propertyId, canal, conversationId);
        if (!cancelado) {
          setD(r);
          setError(null);
        }
      } catch (err) {
        if (!cancelado) setError(mensaje(err, t("restaurantes.conversaciones.error.conversacion")));
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, canal, conversationId, version]);

  async function ejecutar(accion: () => Promise<unknown>, ok: string) {
    setOcupado(true);
    setAviso(null);
    try {
      await accion();
      setAviso({ tipo: "ok", texto: ok });
      setVersion((n) => n + 1);
      onCambio();
    } catch (err) {
      setAviso({ tipo: "error", texto: mensaje(err, t("restaurantes.conversaciones.error.accion")) });
    } finally {
      setOcupado(false);
    }
  }

  async function enviarRetomar(handoffId: string, vistaPrevia: string): Promise<void> {
    const ok = await confirmar({
      titulo: t("restaurantes.conversaciones.retomar.titulo"),
      descripcion: <span className="sub block whitespace-pre-line text-left text-foreground">{vistaPrevia}</span>,
      confirmar: t("restaurantes.conversaciones.retomar.confirmar"),
    });
    if (ok) await ejecutar(() => retomarConversacion(fetch, apiBaseUrl, token, propertyId, handoffId), t("restaurantes.conversaciones.retomar.ok"));
  }

  if (error) return <EstadoError mensaje={error} onReintentar={() => setVersion((n) => n + 1)} />;
  if (!d) return <EstadoCargando lineas={4} />;
  const h = d.handoff;
  const abierta = h?.estado === "pendiente" || h?.estado === "tomada";
  const cerradaPorTiempo = retomar !== null && retomar.motivo !== "ventana_abierta" ? retomar : null;

  return (
    <section className="card overflow-hidden text-ui" aria-label={t("restaurantes.conversaciones.titulo")}>
      <div className="conv-h">
        <div className="min-w-0 flex-[1_1_16rem]">
          <h2 className="sec-t">
            {telefono ? telefonoLegible(telefono) : CANAL_LABEL[canal]}
          </h2>
          <p className="muted sm">
            {telefono ? `${CANAL_LABEL[canal]} · ` : ""}
            {h ? ESTADO_LABEL[h.estado] : ESTADO_LABEL.agente}
          </p>
        {h?.tomadaPorNombre && <p className="muted sm">{t("restaurantes.conversaciones.laTieneDetalle", { nombre: h.tomadaPorNombre })}</p>}
        {h?.motivo === "personal_app" ? (
          <p className="muted sm">{t("restaurantes.conversaciones.personalApp")}</p>
        ) : (
          h?.motivo && <p className="muted sm">{t("restaurantes.conversaciones.motivoSolicitud", { motivo: h.motivo })}</p>
        )}

        </div>
        <div className="flex flex-wrap gap-2">
          {(!h || !abierta || h.estado === "pendiente") && (
            <Button disabled={ocupado} onClick={() => ejecutar(() => tomarConversacion(fetch, apiBaseUrl, token, propertyId, canal, conversationId), t("restaurantes.conversaciones.ok.tomada"))}>
              {t("restaurantes.conversaciones.tomar")}
            </Button>
          )}
          {h && abierta && (
            <>
              <Button variant="outline" disabled={ocupado} onClick={() => ejecutar(() => liberarHandoff(fetch, apiBaseUrl, token, propertyId, h.handoffId, "devolver"), t("restaurantes.conversaciones.ok.devuelta"))}>
                {t("restaurantes.conversaciones.devolver")}
              </Button>
              <Button variant="outline" disabled={ocupado} onClick={() => ejecutar(() => liberarHandoff(fetch, apiBaseUrl, token, propertyId, h.handoffId, "cerrar"), t("restaurantes.conversaciones.ok.resuelta"))}>
                {t("restaurantes.conversaciones.resolver")}
              </Button>
            </>
          )}
        </div>
        <div className="w-full empty:hidden">
        {aviso &&
          (aviso.tipo === "error" ? (
            <p role="alert" className="m-0 text-destructive">
              {aviso.texto}
            </p>
          ) : (
            <p role="status" className="m-0 text-foreground">
              {aviso.texto}
            </p>
          ))}

        </div>
      </div>

      <section aria-label={t("restaurantes.conversaciones.mensajes")} className="conv-m !max-h-none !min-h-[420px] h-[55vh] min-[1001px]:h-[calc(100vh-430px)]" tabIndex={0} ref={hilo} onScroll={alDesplazar}>
        {!d.transcripcionDisponible && <p className="muted">{t("restaurantes.conversaciones.transcripcionPrivada")}</p>}
        <Hilo detalle={d} />
      </section>

        {mensajesAbajo && (
          <div className="conv-p items-center">
            <Button type="button" variant="outline" size="sm" onClick={irAlFinal} iconLeft={<ArrowDown aria-hidden="true" />}>
              {t("restaurantes.conversaciones.verNuevos")}
            </Button>
          </div>
        )}

        {h?.estado === "tomada" && canal === "whatsapp" && cerradaPorTiempo && (
          <div className="conv-p" data-testid="retomar">
            <p className="m-0 text-foreground">{cerradaPorTiempo.puede ? t("restaurantes.conversaciones.retomar.explica") : cerradaPorTiempo.mensaje}</p>
            {cerradaPorTiempo.puede && (
              <Button type="button" className="self-end max-[700px]:h-12 max-[700px]:w-full" disabled={ocupado} loading={ocupado} onClick={() => void enviarRetomar(h.handoffId, cerradaPorTiempo.vistaPrevia)}>
                {t("restaurantes.conversaciones.retomar.boton")}
              </Button>
            )}
          </div>
        )}

        {h?.estado === "tomada" && canal === "whatsapp" && !cerradaPorTiempo && (
          <form
            className="conv-p"
            onSubmit={(e) => {
              e.preventDefault();
              if (!respuesta.trim()) return;
              void ejecutar(async () => {
                await responderWhatsapp(fetch, apiBaseUrl, token, propertyId, h.handoffId, respuesta.trim());
                setRespuesta("");
              }, t("restaurantes.conversaciones.ok.respuesta"));
            }}
          >
            <label className="flex flex-col gap-1">
              {t("restaurantes.conversaciones.responder")}
              <Textarea value={respuesta} maxLength={1000} onChange={(e) => setRespuesta(e.target.value)} rows={2} />
            </label>
            <Button type="submit" className="self-end" disabled={ocupado || !respuesta.trim()}>
              {t("restaurantes.conversaciones.enviar")}
            </Button>
          </form>
        )}

        {h && (
          <section aria-label={t("restaurantes.conversaciones.notas.aria")} className="conv-p">
            <Plegado titulo={t("restaurantes.conversaciones.notas.titulo")} cuenta={d.notas.length} abierto={notasAbiertas} alCambiar={setNotasAbiertas}>
              <div className="flex flex-col gap-2.5">
                <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.conversaciones.notas.privadas")}</p>
                {d.notas.length === 0 && <p className="m-0 text-muted-foreground">{t("restaurantes.conversaciones.notas.vacio")}</p>}
                {d.notas.map((n) => (
                  <p key={n.id} className="m-0">
                    <span className="text-muted-foreground">{hora(n.creadoEn)} · {n.autor ?? staffEmail}:</span> {n.texto}
                  </p>
                ))}
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!nota.trim()) return;
                    void ejecutar(async () => {
                      await agregarNota(fetch, apiBaseUrl, token, propertyId, h.handoffId, nota.trim());
                      setNota("");
                    }, t("restaurantes.conversaciones.ok.nota"));
                  }}
                >
                  <Input aria-label={t("restaurantes.conversaciones.notas.nueva")} placeholder={t("restaurantes.conversaciones.notas.nueva")} value={nota} maxLength={2000} onChange={(e) => setNota(e.target.value)} className="flex-1" />
                  <Button type="submit" variant="outline" disabled={ocupado || !nota.trim()}>
                    {t("restaurantes.conversaciones.notas.agregar")}

                  </Button>
                </form>
              </div>
            </Plegado>
          </section>
        )}
        {dialogo}
    </section>
  );
}
