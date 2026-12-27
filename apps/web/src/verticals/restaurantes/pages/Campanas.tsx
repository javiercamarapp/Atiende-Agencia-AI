// Campanas de reactivacion de clientes inactivos (autopiloto 2, migracion 052). Solo owner/admin con alcance a TODA la organizacion.
// El agente arma un BORRADOR por segmento (clientes CON consentimiento que llevan 30/60/90 dias sin pedir, la promocion vigente y el costo
// estimado de Meta); NADA se envia hasta que la persona aprueba con un clic. Rechazar o ignorar no envia nada. Estado honesto cuando falta un
// requisito (tarifa, plantilla aprobada de Meta, WhatsApp conectado, promocion vigente): se dice "requiere X", jamas se finge que funciona.
// Todo viene del API real; sin datos inventados. Sin telefonos ni nombres de clientes en pantalla.
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Callout, Checkbox, DataTable, EstadoCargando, EstadoError, EstadoVacio, FormField, Input, PageContainer, PageHeader, Plegado, StatusBadge, Tarjeta, TarjetaDecision, etiquetasTraducidas, notify, useConfirm, useT } from "@atiende/ui";
import { BarraPartes } from "@atiende/ui/plan/BarraPartes";
import { PublicoCampana } from "@atiende/ui/plan/PublicoCampana";
import { restaurantesCampanas } from "@atiende/ui/i18n/restaurantes/campanas";
import { SinPermiso } from "../components/SinPermiso.tsx";
import { fechaCortaEsMx, fechaHoraEsMx } from "../../../lib/formato-fecha.ts";
import { decidirCampana, ETIQUETA_SEGMENTO, fetchMarketing, guardarConfigMarketing, recompraIncremental } from "../lib/marketing-client.ts";
import type { CampanaMarketing, ConfigMarketing, EstadoCampana, PanelMarketing } from "../lib/marketing-client.ts";
import { desdeError } from "../voz/carga.ts";
import type { Carga } from "../voz/carga.ts";
import { formatoMxn, formatoPct, pesosACentavos } from "../voz/formato-kpi.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

const ROLES_CAMPANAS: ReadonlySet<string> = new Set(["owner", "admin"]);
const PLANTILLA_EJEMPLO = "reactivacion_promo";

const TONO_ESTADO: Readonly<Record<EstadoCampana, "info" | "success" | "neutral" | "warning">> = { borrador: "info", aprobada: "success", rechazada: "neutral", expirada: "warning" };
const ETIQUETA_ESTADO: Readonly<Record<EstadoCampana, string>> = etiquetasTraducidas<EstadoCampana>(
  ["borrador", "aprobada", "rechazada", "expirada"],
  (e) => `restaurantes.campanas.estado.${e}` as const,
  restaurantesCampanas,
);

function centavosAPesos(c: number | null): string {
  return c === null ? "" : (c / 100).toFixed(2);
}

/** Fecha y hora de creacion en la zona del negocio (formateador canonico de lib/formato-fecha.ts). */
function fecha(iso: string): string {
  return fechaHoraEsMx(iso, "America/Merida");
}

export function CampanasPage({ apiBaseUrl, token, propertyId, role, fetchImpl }: RestaurantesShellContext & { readonly fetchImpl?: typeof fetch }) {
  const t = useT(restaurantesCampanas);
  const puedeVer = ROLES_CAMPANAS.has(role);
  const f = fetchImpl ?? fetch;
  const [datos, setDatos] = useState<Carga<PanelMarketing>>({ estado: "cargando" });
  const sucursalLeida = useRef<string | null>(null);
  const [version, setVersion] = useState(0);
  const [decidiendo, setDecidiendo] = useState<string | null>(null);
  const { confirmar, dialogo } = useConfirm();
  const recargar = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!puedeVer) return;
    let cancelado = false;
    // Al recargar tras una accion se conserva lo pintado: volver a «cargando» desmontaba la configuracion y borraba lo escrito sin guardar.
    setDatos((d) => (d.estado === "listo" && sucursalLeida.current === propertyId ? d : { estado: "cargando" }));
    (async () => {
      try {
        const panel = await fetchMarketing(f, apiBaseUrl, token, propertyId);
        if (cancelado) return;
        sucursalLeida.current = propertyId;
        setDatos({ estado: "listo", datos: panel });
      } catch (err) {
        if (!cancelado) setDatos(desdeError(err, t("restaurantes.campanas.error.cargar")));
      }
    })();
    return () => {
      cancelado = true;
    };
    // `f` cambia de identidad solo si cambia fetchImpl (prop de prueba).
  }, [apiBaseUrl, token, propertyId, version, puedeVer, f]);

  async function decidir(c: CampanaMarketing, accion: "aprobar" | "rechazar") {
    if (accion === "aprobar") {
      const ok = await confirmar({
        titulo: t("restaurantes.campanas.aprobarTitulo"),
        descripcion: t("restaurantes.campanas.aprobarDesc", { codigo: c.promoCodigo, conteo: c.conteo, costo: formatoMxn(c.costoEstimadoCentavos) }),
        confirmar: t("restaurantes.campanas.aprobarEnviar"),
        cancelar: t("restaurantes.campanas.volver"),
      });
      if (!ok) return;
    } else {
      const ok = await confirmar({
        titulo: t("restaurantes.campanas.rechazarTitulo"),
        descripcion: t("restaurantes.campanas.rechazarDesc", { segmento: ETIQUETA_SEGMENTO[c.segmento] }),
        tono: "danger",
        confirmar: t("restaurantes.campanas.rechazar"),
        cancelar: t("restaurantes.campanas.volver"),
      });
      if (!ok) return;
    }
    setDecidiendo(c.id);
    try {
      const r = await decidirCampana(f, apiBaseUrl, token, propertyId, c.id, accion);
      notify.success(r.estado === "aprobada" ? t("restaurantes.campanas.aprobada", { n: r.encolados }) : t("restaurantes.campanas.rechazada"));
      recargar();
    } catch (err) {
      // El servidor responde "requiere X" (tarifa, plantilla aprobada, WhatsApp conectado, tope mensual): se muestra tal cual.
      notify.error(err instanceof Error ? err.message : t("restaurantes.campanas.error.decision"));
    } finally {
      setDecidiendo(null);
    }
  }

  return (
    <PageContainer padding="none">
      <PageHeader titulo={t("restaurantes.campanas.titulo")} descripcion={t("restaurantes.campanas.subtitulo")} />

      {!puedeVer ? (
        <SinPermiso titulo={t("restaurantes.campanas.sinAcceso")} mensaje={t("restaurantes.campanas.soloDueno")} />
      ) : datos.estado === "cargando" ? (
        <EstadoCargando etiqueta={t("restaurantes.campanas.cargando")} />
      ) : datos.estado === "no_disponible" ? (
        <EstadoVacio
          imagen="campana"
          titulo={t("restaurantes.campanas.noDisponibleTitulo")}
          mensaje={t("restaurantes.campanas.noDisponible")}
        />
      ) : datos.estado === "error" ? (
        <EstadoError mensaje={datos.mensaje} onReintentar={recargar} />
      ) : (
        <Contenido panel={datos.datos} decidiendo={decidiendo} onDecidir={decidir} onGuardado={recargar} apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} fetchImpl={f} />
      )}
      {dialogo}
    </PageContainer>
  );
}

/** Días completos desde que el agente la preparó. */
const DIAS_VIEJA = 14;
function diasDesde(iso: string): number | null {
  const ms = Date.now() - Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 86_400_000) : null;
}

function Contenido({
  panel,
  decidiendo,
  onDecidir,
  onGuardado,
  apiBaseUrl,
  token,
  propertyId,
  fetchImpl,
}: {
  readonly panel: PanelMarketing;
  readonly decidiendo: string | null;
  readonly onDecidir: (c: CampanaMarketing, accion: "aprobar" | "rechazar") => void;
  readonly onGuardado: () => void;
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  readonly fetchImpl: typeof fetch;
}) {
  const { config, campanas } = panel;
  const t = useT(restaurantesCampanas);
  const borradores = campanas.filter((c) => c.estado === "borrador");
  const decididas = campanas.filter((c) => c.estado !== "borrador");
  // Aprobada y con mensajes que aún no salen: cifras del servidor, no un pronóstico.
  const enCurso = campanas.filter((c) => c.estado === "aprobada" && !c.ventanaCerrada && (c.encolados ?? 0) > c.enviados);
  const requisitosOk = config.tarifaCentavos !== null && config.plantillaAprobada && config.whatsappConectado;
  // Solo se dice lo que falta: lo cumplido no pide nada.
  const faltan = [
    !config.activo && t("restaurantes.campanas.req.activasFalta"),
    !config.hayPromocionVigente && t("restaurantes.campanas.req.promoFalta"),
    config.tarifaCentavos === null && t("restaurantes.campanas.req.tarifaFalta"),
    !config.plantillaAprobada && t("restaurantes.campanas.req.plantillaFalta"),
    !config.whatsappConectado && t("restaurantes.campanas.req.whatsappFalta"),
  ].filter((x): x is string => x !== false);
  const costo = (centavos: number | null) => (centavos === null ? t("restaurantes.campanas.costoSinCalcular") : t("restaurantes.campanas.costoEstimado", { monto: formatoMxn(centavos) }));
  return (
    <div className="stack" data-testid="campanas">
      <p className="text-ui text-muted-foreground" data-testid="campanas-contexto">
        {t("restaurantes.campanas.contexto", { n: config.consentimientosVigentes, gastado: formatoMxn(config.gastadoMesCentavos), tope: config.topeMensualCentavos === null ? t("restaurantes.campanas.kpi.sinTope").toLowerCase() : t("restaurantes.campanas.kpi.tope", { monto: formatoMxn(config.topeMensualCentavos) }).toLowerCase() })}
      </p>

      {faltan.length > 0 && (
        <Callout tone="warning" titulo={t("restaurantes.campanas.requisitos")} data-testid="campanas-faltan">
          <ul className="m-0 list-disc space-y-0.5 pl-4">
            {faltan.map((x) => (
              <li key={x} data-requisito="falta">
                {x}
              </li>
            ))}
          </ul>
          {!requisitosOk && <p className="m-0 mt-1.5">{t("restaurantes.campanas.req.mientras")}</p>}
        </Callout>
      )}

      {borradores.length > 0 && (
        <section aria-label={t("restaurantes.campanas.kpi.porAprobar")} className={borradores.length > 1 ? "grid g2 items-start" : undefined}>
          {borradores.map((c) => (
            <TarjetaDecision
              key={c.id}
              tipo={t("restaurantes.campanas.tipoDecision")}
              titulo={t("restaurantes.campanas.propuesta", { conteo: c.conteo, segmento: ETIQUETA_SEGMENTO[c.segmento] })}
              evidencia={
                <div className="grid gap-x-8 gap-y-4 md:grid-cols-[minmax(0,1fr)_auto]">
                  <PublicoCampana
                    conMensaje={c.conteo}
                    sinMensaje={c.conteoControl}
                    textos={{ conMensaje: t("restaurantes.campanas.publico.con"), sinMensaje: t("restaurantes.campanas.publico.sin"), aria: t("restaurantes.campanas.publico.aria", { con: c.conteo, sin: c.conteoControl }) }}
                  />
                  <span className="block space-y-0.5">
                    <span className="block">{`${c.promoNombre} (${c.promoCodigo})`}</span>
                    <span className="block font-semibold tabular-nums text-foreground">{costo(c.costoEstimadoCentavos)}</span>
                  </span>
                  {c.conteoControl > 0 ? <p className="m-0 text-xs text-muted-foreground md:col-span-2">{t("restaurantes.campanas.publico.ayuda")}</p> : null}
                </div>
              }
              nota={
                <span title={fecha(c.creadaAt)}>
                  {(diasDesde(c.creadaAt) ?? 0) > DIAS_VIEJA ? t("restaurantes.campanas.preparadaHace", { n: diasDesde(c.creadaAt)! }) : t("restaurantes.campanas.creadaNota", { fecha: fecha(c.creadaAt) })}
                </span>
              }
              ocupado={decidiendo !== null}
              rechazar={{ texto: t("restaurantes.campanas.rechazar"), onClick: () => onDecidir(c, "rechazar") }}
              aprobar={{ texto: t("restaurantes.campanas.aprobar"), onClick: () => onDecidir(c, "aprobar") }}
            />
          ))}
        </section>
      )}

      {enCurso.map((c) => (
        <Tarjeta key={c.id} titulo={t("restaurantes.campanas.enCurso.titulo", { segmento: ETIQUETA_SEGMENTO[c.segmento] })}>
          <div data-testid={`en-curso-${c.id}`}>
            <p className="m-0 mb-3 text-xl font-semibold leading-snug tracking-[-.4px] text-foreground">{t("restaurantes.campanas.enCurso.enviados", { enviados: c.enviados, total: c.encolados ?? 0 })}</p>
            <BarraPartes
              total={c.encolados ?? 0}
              texto={t("restaurantes.campanas.enCurso.enviados", { enviados: c.enviados, total: c.encolados ?? 0 })}
              partes={[
                { id: "enviados", etiqueta: t("restaurantes.campanas.enCurso.salieron"), valor: c.enviados, tono: "acento" },
                { id: "faltan", etiqueta: t("restaurantes.campanas.enCurso.porSalir"), valor: (c.encolados ?? 0) - c.enviados, tono: "contorno" },
              ]}
            />
          </div>
        </Tarjeta>
      ))}

      {campanas.length === 0 && <EstadoVacio imagen="campana" titulo={t("restaurantes.campanas.sinCampanas")} mensaje={t("restaurantes.campanas.sinCampanasMensaje")} />}

      {decididas.length > 0 && (
        <Tarjeta variante="flush" titulo={t("restaurantes.campanas.decididas")}>
          <DataTable<CampanaMarketing>
            etiqueta={t("restaurantes.campanas.tabla")}
            filas={decididas}
            obtenerId={(c) => c.id}
            atributosFila={(c) => ({ "data-campana": c.id, "data-estado": c.estado })}
            paginacion={false}
            columnas={[
              { id: "segmento", encabezado: t("restaurantes.campanas.col.segmento"), principal: true, celda: (c) => <span className="flex flex-col items-start gap-1">{ETIQUETA_SEGMENTO[c.segmento]}<StatusBadge tone={TONO_ESTADO[c.estado]}>{ETIQUETA_ESTADO[c.estado]}</StatusBadge></span> },
              { id: "promo", encabezado: t("restaurantes.campanas.col.promo"), celda: (c) => `${c.promoNombre} (${c.promoCodigo})` },
              { id: "clientes", encabezado: t("restaurantes.campanas.col.clientes"), alinear: "right", className: "tabular-nums", celda: (c) => (c.estado === "aprobada" ? (c.encolados ?? 0) : c.conteo) },
              { id: "costo", encabezado: t("restaurantes.campanas.col.costo"), alinear: "right", className: "tabular-nums", celda: (c) => (c.costoEstimadoCentavos === null ? t("restaurantes.campanas.costoSinCalcular") : formatoMxn(c.costoEstimadoCentavos)) },
              { id: "creada", encabezado: t("restaurantes.campanas.col.creada"), alinear: "right", className: "whitespace-nowrap", celda: (c) => <span title={fecha(c.creadaAt)}>{fechaCortaEsMx(new Date(c.creadaAt), "America/Merida")}</span> },
              { id: "resultado", encabezado: t("restaurantes.campanas.col.recompra"), celda: (c) => <Resultado c={c} /> },
            ]}
          />
        </Tarjeta>
      )}

      <Tarjeta variante="flush" etiqueta={t("restaurantes.campanas.cfg.titulo")}>
        <Plegado titulo={t("restaurantes.campanas.cfg.titulo")} abierto={!config.activo || config.tarifaCentavos === null}>
          <ConfigForm config={config} onGuardado={onGuardado} apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} fetchImpl={fetchImpl} />
        </Plegado>
      </Tarjeta>
    </div>
  );
}

function Resultado({ c }: { readonly c: CampanaMarketing }) {
  const t = useT(restaurantesCampanas);
  if (c.estado !== "aprobada") return <span className="text-muted-foreground">—</span>;
  const inc = recompraIncremental(c);
  const base = [t("restaurantes.campanas.res.tratados", { recompra: c.recompraTratados, total: c.encolados ?? 0 }), t("restaurantes.campanas.res.control", { recompra: c.recompraControl, total: c.conteoControl })].join(" · ");
  if (inc === null) {
    return (
      <div className="text-xs" data-testid={`resultado-${c.id}`}>
        <span className="block font-medium">{t(c.ventanaCerrada ? "restaurantes.campanas.res.sinControl" : "restaurantes.campanas.res.enCurso")}</span>
        <span className="block text-muted-foreground">{base}</span>
      </div>
    );
  }
  // Con `inc` hay envios y grupo de control: los dos porcentajes existen.
  const pct = (parte: number, total: number) => formatoPct(Math.round((parte / total) * 1000) / 10);
  return (
    <div className="text-xs" data-testid={`resultado-${c.id}`}>
      <span className="block text-ui font-semibold tabular-nums text-foreground">{t("restaurantes.campanas.res.porcentajes", { con: pct(c.recompraTratados, c.encolados ?? 0), sin: pct(c.recompraControl, c.conteoControl) })}</span>
      <span className="block text-muted-foreground">{t("restaurantes.campanas.res.incremental", { signo: inc > 0 ? "+" : "", puntos: inc })}</span>
      <span className="block text-muted-foreground">{base}</span>
    </div>
  );
}

function ConfigForm({
  config,
  onGuardado,
  apiBaseUrl,
  token,
  propertyId,
  fetchImpl,
}: {
  readonly config: ConfigMarketing;
  readonly onGuardado: () => void;
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  readonly fetchImpl: typeof fetch;
}) {
  const t = useT(restaurantesCampanas);
  const [activo, setActivo] = useState(config.activo);
  const [tarifa, setTarifa] = useState(centavosAPesos(config.tarifaCentavos));
  const [tope, setTope] = useState(centavosAPesos(config.topeMensualCentavos));
  const [minimo, setMinimo] = useState(String(config.minimoSegmento));
  const [plantilla, setPlantilla] = useState(config.plantillaNombre ?? "");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    const tarifaCentavos = pesosACentavos(tarifa);
    const topeCentavos = pesosACentavos(tope);
    const minimoN = Number(minimo);
    if (tarifaCentavos === undefined || (tarifaCentavos !== null && tarifaCentavos > 10000)) return setError(t("restaurantes.campanas.cfg.errorTarifa"));
    if (topeCentavos === undefined) return setError(t("restaurantes.campanas.cfg.errorTope"));
    if (!Number.isInteger(minimoN) || minimoN < 1 || minimoN > 10000) return setError(t("restaurantes.campanas.cfg.errorMinimo"));
    if (plantilla.trim() !== "" && !/^[a-z0-9_]{1,255}$/.test(plantilla.trim())) return setError(t("restaurantes.campanas.cfg.errorPlantilla"));
    setError(null);
    setGuardando(true);
    try {
      await guardarConfigMarketing(fetchImpl, apiBaseUrl, token, propertyId, { activo, tarifaCentavos, topeMensualCentavos: topeCentavos, minimoSegmento: minimoN, plantillaNombre: plantilla.trim() === "" ? null : plantilla.trim(), plantillaIdioma: config.plantillaIdioma });
      notify.success(t("restaurantes.campanas.cfg.guardada"));
      onGuardado();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.campanas.cfg.errorGuardar"));
    } finally {
      setGuardando(false);
    }
  }

  return (
        <form onSubmit={guardar} className="stack" data-testid="campanas-config">
          <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={activo} onChange={(e) => setActivo(e.target.checked)} aria-label={t("restaurantes.campanas.cfg.activarAria")} />
            <span>{t("restaurantes.campanas.cfg.activar")}</span>
          </label>
          <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
            <FormField label={t("restaurantes.campanas.cfg.tarifa")}>{(p) => <Input {...p} inputMode="decimal" value={tarifa} onChange={(e) => setTarifa(e.target.value)} placeholder="0.80" />}</FormField>
            <FormField label={t("restaurantes.campanas.cfg.tope")}>{(p) => <Input {...p} inputMode="decimal" value={tope} onChange={(e) => setTope(e.target.value)} placeholder={t("restaurantes.campanas.cfg.sinTope")} />}</FormField>
            <FormField label={t("restaurantes.campanas.cfg.minimo")}>{(p) => <Input {...p} inputMode="numeric" value={minimo} onChange={(e) => setMinimo(e.target.value)} />}</FormField>
            <FormField label={t("restaurantes.campanas.cfg.plantilla")}>{(p) => <Input {...p} value={plantilla} onChange={(e) => setPlantilla(e.target.value)} placeholder={PLANTILLA_EJEMPLO}
 />}</FormField>
          </div>
          {error ? (
            <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive">
              {error}
            </div>
          ) : null}
          <Button type="submit" size="sm" variant="outline" loading={guardando} className="w-fit self-start">
            {t("restaurantes.campanas.cfg.guardar")}
          </Button>
        </form>
  );
}
