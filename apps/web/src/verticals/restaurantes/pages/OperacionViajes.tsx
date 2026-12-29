// Viajes del encargado (panel movil del operador, PLAN-PANEL-OPERADOR §5.4-C): pedidos por salir, seleccion de lote (hasta 6), chofer y UN boton
// «Salió» con confirmacion que llama a `POST admin/orders/dispatch` (despacho atomico en el servidor: nunca dos PATCH). Lista de «en camino»
// con tiempo transcurrido y rojo + alerta a los 90 min. Sin datos de ejemplo: lee `GET admin/operacion/viajes`.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, ConfirmDialog, EstadoCargando, EstadoError, EstadoVacio, FormField, Input, MotoCarga, PageContainer, PageHeader, Progreso, RadioSegmentado, Selector, StatusBadge, formatMoney, notify, useT } from "@atiende/ui";
import { restaurantesOperacion } from "@atiende/ui/i18n/restaurantes/operacion";
import { restaurantesViajes } from "@atiende/ui/i18n/restaurantes/viajes";
import type { TarjetaPedido, ViajesSalida } from "@atiende/domain-restaurantes/operacion";
import { Hourglass, MessageSquareOff, Square, SquareCheckBig, WifiOff } from "lucide-react";
import { AlertTriangle } from "@atiende/ui/iconos";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import { SemaforoMinutos } from "../components/operacion/SemaforoMinutos.tsx";
import { useEscritorio } from "../components/operacion/useEscritorio.ts";
import { despacharPedidos, ErrorOperacion, fetchViajes, nuevaLlave } from "../lib/operacion-client.ts";
import { minutosVivos } from "../lib/operacion-presentacion.ts";
import { etiquetaActualizado } from "../lib/sondeo-pedidos.ts";
import { EN_CAMINO_ROJO_MIN, semaforoPedido } from "../lib/semaforo.ts";
import { useSondeoPedidos } from "../lib/use-sondeo-pedidos.ts";
import { puedeEn } from "../lib/permisos.ts";
import { ETA_POR_OMISION_MIN, MAX_CHOFERES_A_LA_VISTA, MAX_LOTE, alternarSeleccion, cargaChofer, choferInicial, depurarSeleccion, desdeEstadoDe, etiquetaChofer, mensajesLote, resumirLote, textoBotonSalio, textoEstadoCambio } from "../lib/viajes.ts";

const SONDEO_VIAJES_MS = 15_000;

export function OperacionViajesPage({ apiBaseUrl, token, propertyId, role }: RestaurantesShellContext) {
  const t = useT(restaurantesOperacion, restaurantesViajes);
  const enDosColumnas = useEscritorio();
  const [datos, setDatos] = useState<ViajesSalida | null>(null);
  const [consultadoEnMs, setConsultadoEnMs] = useState<number>(() => Date.now());
  const [ultimaOk, setUltimaOk] = useState<number | null>(null);
  const [ahoraMs, setAhoraMs] = useState<number>(() => Date.now());
  const [error, setError] = useState<ErrorOperacion | Error | null>(null);
  const [sinConexion, setSinConexion] = useState(false);
  const [seleccion, setSeleccion] = useState<readonly string[]>([]);
  const [choferId, setChoferId] = useState<string>("");
  const [eta, setEta] = useState<string>(String(ETA_POR_OMISION_MIN));
  const [confirmando, setConfirmando] = useState(false);
  const [fueraDeTurno, setFueraDeTurno] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [topeAvisado, setTopeAvisado] = useState(false);
  const intento = useRef<{ clave: string; llave: string } | null>(null);
  const fetchImpl = useMemo<typeof fetch>(() => (input, init) => globalThis.fetch(input, init), []);

  useEffect(() => {
    const id = window.setInterval(() => setAhoraMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const cargar = useCallback(async () => {
    try {
      const r = await fetchViajes(fetchImpl, apiBaseUrl, token, propertyId);
      setDatos(r);
      setConsultadoEnMs(Date.now());
      setUltimaOk(Date.now());
      setAhoraMs(Date.now());
      setError(null);
      setSinConexion(false);
      setSeleccion((s) => depurarSeleccion(s, r.porSalir.map((p) => p.id)));
      setChoferId((actual) => (actual && r.repartidores.some((c) => c.id === actual) ? actual : (choferInicial(r.repartidores) ?? "")));
    } catch (e) {
      if (e instanceof TypeError) {
        setSinConexion(true);
        setError(new Error(t("restaurantes.operacion.sinConexionServidor")));
      } else setError(e instanceof Error ? e : new Error(t("restaurantes.viajes.errorCarga")));
      throw e;
    }
  }, [apiBaseUrl, fetchImpl, propertyId, token]);

  const sondeo = useSondeoPedidos({ clave: `viajes:${propertyId}`, activo: true, consulta: cargar, baseMs: SONDEO_VIAJES_MS });
  const refrescar = sondeo.refrescar;
  useEffect(() => {
    void cargar().catch(() => undefined);
  }, [cargar]);

  const porSalir = datos?.porSalir ?? [];
  const chofer = datos?.repartidores.find((c) => c.id === choferId) ?? null;
  const etaNum = Number(eta);
  const etaValida = Number.isInteger(etaNum) && etaNum >= 5 && etaNum <= 240;
  const elegidos = porSalir.filter((p) => seleccion.includes(p.id));
  // El despacho es del encargado: sin el permiso la pantalla es solo de consulta (el servidor valida igual).
  const puedeDespachar = puedeEn(role, "viajes.despachar") && datos?.puedeDespachar !== false;
  const puedeSalir = puedeDespachar && elegidos.length > 0 && chofer !== null && etaValida && !enviando;

  async function despachar(forzar: boolean) {
    if (enviando || !puedeDespachar || !chofer || elegidos.length === 0) return;
    const ids = elegidos.map((p) => p.id);
    const clave = JSON.stringify({ ids: [...ids].sort(), chofer: chofer.id, etaNum, forzar });
    if (intento.current?.clave !== clave) intento.current = { clave, llave: nuevaLlave() }; // misma llave solo si es el mismo intento
    setEnviando(true);
    try {
      const r = await despacharPedidos(fetchImpl, apiBaseUrl, token, propertyId, { pedidos: ids, repartidorId: chofer.id, ...(desdeEstadoDe(elegidos) ? { desdeEstado: desdeEstadoDe(elegidos) } : {}), etaMin: etaNum, ...(forzar ? { forzar: true } : {}) }, intento.current.llave);
      intento.current = null;
      const confirmados = new Set(r.resultados.map((x) => x.pedidoId));
      setSeleccion((sel) => sel.filter((id) => !confirmados.has(id))); // lo que el servidor no confirmo sigue marcado
      const m = mensajesLote(resumirLote(elegidos, r.resultados), chofer.nombre);
      if (m.exito) notify.success(m.exito);
      else notify.error(t("restaurantes.viajes.ningunoSalio"));
      for (const t of m.atencion) notify.warning(t);
    } catch (e) {
      if (e instanceof ErrorOperacion && e.code === "repartidor_no_disponible" && !forzar) {
        setFueraDeTurno(chofer.nombre);
      } else if (e instanceof ErrorOperacion && e.esEstadoCambio) {
        intento.current = null;
        notify.warning(textoEstadoCambio(elegidos, e.details));
      } else {
        if (e instanceof ErrorOperacion && e.status >= 400 && e.status < 500) intento.current = null;
        notify.error(e instanceof ErrorOperacion ? e.message : t("restaurantes.viajes.errorSinRed"));
      }
    } finally {
      setEnviando(false);
      refrescar();
    }
  }

  if (datos === null && error === null) {
    return (
      <PageContainer padding="none">
        <PageHeader titulo={t("restaurantes.viajes.titulo")} />
        <EstadoCargando variante="tarjeta" etiqueta={t("restaurantes.viajes.cargando")} />
      </PageContainer>
    );
  }
  if (datos === null && error !== null) {
    const noDisponible = error instanceof ErrorOperacion && error.esNoDisponible;
    return (
      <PageContainer padding="none">
        <PageHeader titulo={t("restaurantes.viajes.titulo")} />
        {noDisponible ? (
          <EstadoVacio icon={Hourglass} titulo={t("restaurantes.viajes.titulo")} mensaje={t("restaurantes.viajes.noDisponible")} />
        ) : (
          <EstadoError mensaje={error.message} onReintentar={() => void cargar().catch(() => undefined)} />
        )}
      </PageContainer>
    );
  }

  const enCamino = datos?.enCamino ?? [];
  const enCaminoDe = (id: string) => enCamino.filter((p) => p.repartidorId === id).map((p) => p.numero);
  const nombreChofer = (id: string | null) => datos?.repartidores.find((c) => c.id === id)?.nombre ?? t("restaurantes.viajes.choferSinNombre");
  const minutos = (p: TarjetaPedido) => minutosVivos(p, consultadoEnMs, ahoraMs);
  const largos = enCamino.filter((p) => minutos(p) >= EN_CAMINO_ROJO_MIN);
  const choferes = datos?.repartidores ?? [];

  return (
    <PageContainer padding="none">
      <PageHeader titulo={t("restaurantes.viajes.titulo")} meta={<span>{etiquetaActualizado(ultimaOk, ahoraMs)}</span>} />
      <div className={enDosColumnas ? "w-full space-y-4 pb-6" : "mx-auto w-full max-w-3xl space-y-4 pb-6"}>
        {sinConexion && (
          <div role="status" className="flex items-center gap-2 rounded-full bg-warning-tint px-4 py-3 text-ui text-warning">
            <WifiOff className="size-5 shrink-0" aria-hidden="true" />
            {t("restaurantes.operacion.sinConexionReintentando")}
          </div>
        )}
        {error && datos !== null && !sinConexion && <EstadoError compacto mensaje={error.message} onReintentar={() => void cargar().catch(() => undefined)} />}

        <div className={enDosColumnas ? "grid grid-cols-2 items-start gap-6" : "space-y-4"}>
        <section aria-label={t("restaurantes.viajes.porSalirAria")} className="min-w-0 space-y-3">
          <h2 className="sec-t">{t("restaurantes.viajes.porSalir", { n: porSalir.length })}</h2>
          {!puedeDespachar && <p role="status" className="card p-3 text-base text-muted-foreground">{t("restaurantes.viajes.soloConsulta")}</p>}
          {porSalir.length === 0 ? (
            <EstadoVacio imagen="bolsa" titulo={t("restaurantes.viajes.nadaPorSalir")} mensaje={t("restaurantes.viajes.nadaPorSalirTexto")} />
          ) : (
            <ul className="space-y-2" aria-label={t("restaurantes.viajes.listaPorSalir")}>
              {porSalir.map((p) => {
                const marcado = seleccion.includes(p.id);
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      role={puedeDespachar ? "checkbox" : undefined}
                      disabled={!puedeDespachar}
                      aria-checked={puedeDespachar ? marcado : undefined}
                      data-testid={`viaje-pedido-${p.numero}`}
                      className={`flex min-h-14 w-full items-center gap-3 rounded-2xl border bg-card p-3 text-left ${marcado ? "border-primary bg-soft" : "border-border"}`}
                      onClick={() => {
                        const nueva = alternarSeleccion(seleccion, p.id);
                        setTopeAvisado(nueva === seleccion && !marcado);
                        setSeleccion(nueva);
                      }}
                    >
                      {marcado ? <SquareCheckBig className="size-7 shrink-0" aria-hidden="true" /> : <Square className="size-7 shrink-0" aria-hidden="true" />}
                      <span className="min-w-0 flex-1">
                        <span className="block text-lg font-bold text-foreground">
                          #{p.numero} · {p.clienteNombre}
                        </span>
                        <span className="block truncate text-base text-muted-foreground">{p.resumenItems}</span>
                        <span className="mt-1 flex flex-wrap gap-2">
                          <StatusBadge tone="neutral" dot={false} className="text-sm">
                            {t(p.listoAt ? "restaurantes.viajes.listo" : "restaurantes.viajes.enPreparacion")}
                          </StatusBadge>
                          {p.sinAviso && (
                            <StatusBadge tone="warning" dot={false} className="text-sm">
                              <MessageSquareOff className="size-4" aria-hidden="true" />
                              {t("restaurantes.viajes.sinAvisoCliente")}
                            </StatusBadge>
                          )}
                        </span>
                      </span>
                      <span className="shrink-0 text-lg font-bold text-foreground">${formatMoney(p.total)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {topeAvisado && <p role="status" className="text-sm text-muted-foreground">{t("restaurantes.viajes.tope", { max: MAX_LOTE })}</p>}

          {porSalir.length > 0 && puedeDespachar && (
            <div className="space-y-4 card px-[18px] py-3.5">
              {/* La caja se llena con lo marcado: cuántos caben todavía y cuánto dinero sale. */}
              <div className="space-y-2" data-testid="viaje-carga">
                <div className="flex items-center gap-4">
                  <MotoCarga bolsas={elegidos.length} />
                  <div className="min-w-0">
                    <p className="text-lg font-bold leading-tight text-foreground">{chofer ? t("restaurantes.viajes.viajeDe", { chofer: chofer.nombre }) : t("restaurantes.viajes.viajeSinChofer")}</p>
                    <p className="text-base text-muted-foreground" aria-live="polite">
                      {elegidos.length === 0 ? t("restaurantes.viajes.cajaVacia", { max: MAX_LOTE }) : t("restaurantes.viajes.cajaLleva", { n: elegidos.length, max: MAX_LOTE, total: formatMoney(elegidos.reduce((s, p) => s + p.total, 0)) })}
                    </p>
                  </div>
                </div>
                <ul className="casillas" aria-hidden="true">
                  {Array.from({ length: MAX_LOTE }, (_, i) => (
                    <li key={elegidos[i]?.id ?? i} data-llena={elegidos[i] ? "" : undefined}>
                      {elegidos[i] ? `#${elegidos[i]!.numero}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
              {choferes.length > 0 && choferes.length <= MAX_CHOFERES_A_LA_VISTA ? (
                <div className="space-y-1.5">
                  <p className="text-ui font-semibold text-foreground" aria-hidden="true">
                    {t("restaurantes.viajes.choferCampo")}
                  </p>
                  {/* Pocos choferes: se ven todos con su carga, para no abrir una lista solo para comparar. */}
                  <RadioSegmentado
                    name="viaje-chofer"
                    label={t("restaurantes.viajes.choferCampo")}
                    className={`!grid w-full grid-cols-2 gap-1 !rounded-2xl ${choferes.length > 2 ? "sm:grid-cols-3" : ""} [&>label]:!h-auto [&>label]:min-h-16 [&>label]:justify-center [&>label]:py-1.5 [&>label]:!rounded-xl`}
                    value={choferId}
                    onChange={setChoferId}
                    opciones={choferes.map((c) => ({
                      id: c.id,
                      rotulo: (
                        <span className="min-w-0 text-center leading-tight">
                          <span className="block truncate text-base">{c.nombre}</span>
                          <span className="block whitespace-normal text-xs font-medium [overflow-wrap:anywhere]">{cargaChofer(c, enCaminoDe(c.id))}</span>
                        </span>
                      ),
                    }))}
                  />
                </div>
              ) : (
                <FormField label={t("restaurantes.viajes.choferCampo")} required>
                  <Selector value={choferId} onChange={(e) => setChoferId(e.target.value)} className="h-14 text-base">
                    <option value="">{t("restaurantes.viajes.eligeChofer")}</option>
                    {choferes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {etiquetaChofer(c)}
                      </option>
                    ))}
                  </Selector>
                </FormField>
              )}
              <FormField label={t("restaurantes.viajes.eta")} error={etaValida ? undefined : t("restaurantes.viajes.etaError")}>
                <Input type="number" inputMode="numeric" min={5} max={240} className="h-14 text-lg" value={eta} onChange={(e) => setEta(e.target.value)} />
              </FormField>
              <Button type="button" className="h-14 w-full text-lg" disabled={!puedeSalir} loading={enviando} onClick={() => setConfirmando(true)}>
                {textoBotonSalio(elegidos.length)}
              </Button>
              {!puedeSalir && !enviando && (
                <p className="text-sm text-muted-foreground">{t(elegidos.length === 0 ? "restaurantes.viajes.marcaPedidos" : chofer === null ? "restaurantes.viajes.eligeElChofer" : "restaurantes.viajes.revisaEta")}</p>
              )}
            </div>
          )}
        </section>

        <div className="min-w-0 space-y-4">
        <section aria-label={t("restaurantes.viajes.enCaminoAria")} className="space-y-3">
          <h2 className="sec-t">{t("restaurantes.viajes.enCamino", { n: enCamino.length })}</h2>
          {largos.length > 1 && (
            <div role="alert" className="flex items-center gap-2 rounded-[18px] bg-destructive-tint px-4 py-3 text-ui text-destructive">
              <AlertTriangle className="size-5 shrink-0" aria-hidden="true" />
              {t("restaurantes.viajes.largos", { count: largos.length, numero: String(largos[0]!.numero), min: EN_CAMINO_ROJO_MIN })}
            </div>
          )}
          {enCamino.length === 0 ? (
            <EstadoVacio imagen="moto" titulo={t("restaurantes.viajes.nadieEnCamino")} mensaje={t("restaurantes.viajes.nadieEnCaminoTexto")} />
          ) : (
            <ul className="space-y-2" aria-label={t("restaurantes.viajes.listaEnCamino")}>
              {enCamino.map((p) => {
                const m = minutos(p);
                return (
                  <li key={p.id} data-testid={`en-camino-${p.numero}`} data-semaforo={semaforoPedido("en_camino", p.canal, m)} className="space-y-2 card p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-lg font-bold text-foreground">
                        #{p.numero} · {p.clienteNombre}
                      </p>
                      <SemaforoMinutos semaforo={semaforoPedido("en_camino", p.canal, m)} minutos={m} />
                    </div>
                    <p className="text-base text-muted-foreground">
                      {t("restaurantes.viajes.choferLinea", { chofer: nombreChofer(p.repartidorId), total: formatMoney(p.total) })}
                    </p>
                    <Progreso valor={(m / EN_CAMINO_ROJO_MIN) * 100} etiqueta={t("restaurantes.viajes.avance", { min: m, tope: EN_CAMINO_ROJO_MIN })} />
                    {m >= EN_CAMINO_ROJO_MIN ? (
                      // Con dos o más, la banda de arriba ya lo anuncia; aquí queda qué hacer con este.
                      <p role={largos.length === 1 ? "alert" : undefined} className="flex items-center gap-1.5 text-base font-semibold text-destructive">
                        <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                        {t("restaurantes.viajes.llamaAlChofer", { min: EN_CAMINO_ROJO_MIN })}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {(datos?.recientes.length ?? 0) > 0 && (
          <section aria-label={t("restaurantes.viajes.recientesAria")} className="space-y-2">
            <h2 className="sec-t">{t("restaurantes.viajes.recientes")}</h2>
            <ul className="space-y-1" aria-label={t("restaurantes.viajes.listaRecientes")}>
              {datos!.recientes.map((p) => (
                <li key={p.id} className="flex justify-between gap-2 text-base text-muted-foreground">
                  <span>
                    #{p.numero} · {p.clienteNombre}
                  </span>
                  <span>${formatMoney(p.total)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmando}
        onOpenChange={setConfirmando}
        titulo={t("restaurantes.viajes.confirmarTitulo", { count: elegidos.length, chofer: chofer?.nombre ?? t("restaurantes.viajes.elChofer") })}
        descripcion={t("restaurantes.viajes.confirmarTexto", { lista: elegidos.map((p) => `#${p.numero}`).join(", "), min: etaNum })}
        confirmar={t("restaurantes.viajes.confirmarSi")}
        cancelar={t("restaurantes.viajes.volver")}
        onConfirm={async () => {
          setConfirmando(false);
          await despachar(false);
        }}
      />
      <ConfirmDialog
        open={fueraDeTurno !== null}
        onOpenChange={(abierto) => !abierto && setFueraDeTurno(null)}
        titulo={t("restaurantes.viajes.fueraTitulo")}
        descripcion={t("restaurantes.viajes.fueraTexto", { chofer: fueraDeTurno ?? t("restaurantes.viajes.elChoferMayus") })}
        confirmar={t("restaurantes.viajes.fueraSi")}
        cancelar={t("restaurantes.viajes.fueraOtro")}

        onConfirm={async () => {
          setFueraDeTurno(null);
          await despachar(true);
        }}
      />
    </PageContainer>
  );
}
