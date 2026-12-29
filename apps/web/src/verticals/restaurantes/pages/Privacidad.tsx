// PM PR-9 -- Privacidad: seguimiento de solicitudes de derechos ARCO que los clientes abren por WhatsApp o
// por llamada (ver apps/api/src/routes/verticals/restaurantes/privacidad.ts y
// packages/domain-restaurantes/src/privacidad/arco-intent.ts) y configuracion del aviso de privacidad, la
// retencion y el consentimiento de grabacion. Solo owner/admin (el servidor revalida con 403; este gate es
// UX). Documentacion operativa, no asesoria legal.
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ShieldCheck } from "@atiende/ui/iconos";
import { Button, Card, CardContent, CardHeader, CardTitle, Checkbox, EstadoCargando, EstadoError, EstadoVacio, FormField, Input, Label, Selector, PageContainer, PageHeader, SolicitudesArcoPanel, SOLICITUD_ARCO_DERECHO_LABEL, SOLICITUD_ARCO_ESTADO_LABEL, useT } from "@atiende/ui";
import { restaurantesPrivacidad } from "@atiende/ui/i18n/restaurantes/privacidad";
import type { SolicitudArcoAccion, SolicitudArcoDerecho, SolicitudArcoEstado, SolicitudArcoVista } from "@atiende/ui";
import { SinPermiso } from "../components/SinPermiso.tsx";
import { telefonoLegible } from "../components/pedidos/formato.ts";
import { actualizarEstadoSolicitudArco, fetchConfiguracionPrivacidad, fetchSolicitudesArco, guardarConfiguracionPrivacidad } from "../lib/privacidad-client.ts";
import type { ConfiguracionPrivacidad } from "../lib/privacidad-client.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

const PRIVACIDAD_ROLES = new Set(["owner", "admin"]);
const PAGE_SIZE = 25;
const LABEL_CLASES = "flex flex-col gap-1.5 text-sm text-foreground";

function ConfiguracionPrivacidadForm({ apiBaseUrl, token, propertyId }: Pick<RestaurantesShellContext, "apiBaseUrl" | "token" | "propertyId">) {
  const t = useT(restaurantesPrivacidad);
  const [config, setConfig] = useState<ConfiguracionPrivacidad | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errores, setErrores] = useState<{ readonly conv?: string; readonly voz?: string }>({});
  const [intento, setIntento] = useState(0);
  const [guardando, setGuardando] = useState(false);
  const [guardado, setGuardado] = useState(false);
  const [responsable, setResponsable] = useState("");
  const [avisoUrl, setAvisoUrl] = useState("");
  const [avisoVersion, setAvisoVersion] = useState("v1");
  const [diasConv, setDiasConv] = useState("180");
  const [diasVoz, setDiasVoz] = useState("30");
  const [exigirConsentimiento, setExigirConsentimiento] = useState(true);

  function aplicar(c: ConfiguracionPrivacidad) {
    setConfig(c);
    setResponsable(c.responsable ?? "");
    setAvisoUrl(c.avisoUrl ?? "");
    setAvisoVersion(c.avisoVersion);
    setDiasConv(String(c.retencionConversacionesDias));
    setDiasVoz(String(c.retencionVozDias));
    setExigirConsentimiento(c.exigirConsentimientoGrabacion);
  }

  useEffect(() => {
    let cancelado = false;
    (async () => {
      try {
        const c = await fetchConfiguracionPrivacidad(fetch, apiBaseUrl, token, propertyId);
        if (!cancelado) aplicar(c);
      } catch (err) {
        if (!cancelado) setError(err instanceof Error ? err.message : t("restaurantes.privacidad.error.cargarConfig"));
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, intento]);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setGuardado(false);
    // Vacio no es 0: en los chats lo rechazaria el servidor y en las llamadas dejaria de guardar su texto sin que nadie lo pidiera.
    const enRango = (texto: string, min: number, max: number) => /^\d+$/.test(texto.trim()) && Number(texto) >= min && Number(texto) <= max;
    const faltan = {
      ...(enRango(diasConv, 30, 1095) ? {} : { conv: t("restaurantes.privacidad.error.dias", { min: 30, max: String(1095) }) }),
      ...(enRango(diasVoz, 0, 365) ? {} : { voz: t("restaurantes.privacidad.error.dias", { min: 0, max: 365 }) }),
    };
    setErrores(faltan);
    if (Object.keys(faltan).length > 0) return;
    setGuardando(true);
    setError(null);
    try {
      const saved = await guardarConfiguracionPrivacidad(fetch, apiBaseUrl, token, propertyId, {
        responsable: responsable.trim() === "" ? null : responsable.trim(),
        avisoUrl: avisoUrl.trim() === "" ? null : avisoUrl.trim(),
        avisoVersion: avisoVersion.trim(),
        retencionConversacionesDias: Number(diasConv),
        retencionVozDias: Number(diasVoz),
        exigirConsentimientoGrabacion: exigirConsentimiento,
      });
      aplicar(saved);
      setGuardado(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.privacidad.error.guardarConfig"));
    } finally {
      setGuardando(false);
    }
  }

  // Sin la configuración leída no hay formulario: guardar los valores de relleno cambiaría la real.
  if (config === null) {
    if (error === null) return <EstadoCargando lineas={3} />;
    return (
      <EstadoError
        mensaje={error}
        onReintentar={() => {
          setError(null);
          setIntento((n) => n + 1);
        }}
      />
    );
  }

  const sucio =
    responsable !== (config.responsable ?? "") ||
    avisoUrl !== (config.avisoUrl ?? "") ||
    avisoVersion !== config.avisoVersion ||
    diasConv !== String(config.retencionConversacionesDias) ||
    diasVoz !== String(config.retencionVozDias) ||
    exigirConsentimiento !== config.exigirConsentimientoGrabacion;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("restaurantes.privacidad.config.titulo")}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={guardar} noValidate className="flex flex-col gap-4">
          {!config.configurada && (
            <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.privacidad.config.porDefecto")}</p>
          )}
          <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2">
            <Label className={LABEL_CLASES}>
              {t("restaurantes.privacidad.campo.responsable")}
              <Input value={responsable} maxLength={200} onChange={(e) => setResponsable(e.target.value)} placeholder={t("restaurantes.privacidad.campo.responsablePlaceholder")} />
            </Label>
            <Label className={LABEL_CLASES}>
              {t("restaurantes.privacidad.campo.url")}
              {/* // i18n-ignorar: URL de ejemplo */}
              <Input value={avisoUrl} maxLength={500} onChange={(e) => setAvisoUrl(e.target.value)} placeholder="https://tu-sitio.mx/aviso-de-privacidad" />
            </Label>
            <Label className={LABEL_CLASES}>
              {t("restaurantes.privacidad.campo.version")}
              <Input value={avisoVersion} maxLength={32} onChange={(e) => setAvisoVersion(e.target.value)} />
            </Label>
            <FormField label={t("restaurantes.privacidad.campo.diasConv")} error={errores.conv}>
              <Input id="privacidad-dias-chats" type="number" min={30} max={1095} value={diasConv} onChange={(e) => setDiasConv(e.target.value)} />
            </FormField>
            <FormField label={t("restaurantes.privacidad.campo.diasVoz")} error={errores.voz}>
              <Input id="privacidad-dias-llamadas" type="number" min={0} max={365} value={diasVoz} onChange={(e) => setDiasVoz(e.target.value)} />
            </FormField>
            <Checkbox
              checked={exigirConsentimiento}
              onChange={(e) => setExigirConsentimiento(e.target.checked)}
              label={t("restaurantes.privacidad.campo.consentimiento")}
              wrapperClassName="sm:self-end"
            />
          </div>
          {error && (
            <span role="alert" className="text-xs text-destructive">
              {error}
            </span>
          )}
          {guardado && <span className="text-xs text-muted-foreground">{t("restaurantes.privacidad.guardada")}</span>}
          <div>
            <Button type="submit" className="max-md:h-11" variant={sucio ? "default" : "outline"} loading={guardando}>
              {t("restaurantes.privacidad.guardar")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function PrivacidadPage({ apiBaseUrl, token, propertyId, role }: RestaurantesShellContext) {
  const t = useT(restaurantesPrivacidad);
  const puedeLeer = PRIVACIDAD_ROLES.has(role);
  const [estado, setEstado] = useState<SolicitudArcoEstado | "">("");
  const [derecho, setDerecho] = useState<SolicitudArcoDerecho | "">("");
  const [items, setItems] = useState<readonly SolicitudArcoVista[] | null>(null);
  const [disponible, setDisponible] = useState(true);
  const [total, setTotal] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [plazos, setPlazos] = useState({ respuestaDias: 20, ejecucionDias: 15 });
  const [error, setError] = useState<string | null>(null);
  const [cargandoMas, setCargandoMas] = useState(false);
  const [reintento, setReintento] = useState(0);
  // Una respuesta vieja nunca se anexa a una lista que ya no corresponde a los filtros vigentes.
  const generacionRef = useRef(0);

  useEffect(() => {
    if (!puedeLeer) return;
    let cancelado = false;
    generacionRef.current += 1;
    setItems(null);
    setError(null);
    (async () => {
      try {
        const pagina = await fetchSolicitudesArco(fetch, apiBaseUrl, token, propertyId, { estado: estado || null, derecho: derecho || null, limit: PAGE_SIZE, offset: 0 });
        if (cancelado) return;
        setDisponible(pagina.disponible);
        setItems(pagina.items);
        setTotal(pagina.total);
        setNextOffset(pagina.nextOffset);
        setPlazos(pagina.plazos);
      } catch (err) {
        if (!cancelado) setError(err instanceof Error ? err.message : t("restaurantes.privacidad.error.solicitudes"));
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, estado, derecho, puedeLeer, reintento]);

  async function cargarMas() {
    if (nextOffset === null || cargandoMas) return;
    const generacion = generacionRef.current;
    setCargandoMas(true);
    try {
      const pagina = await fetchSolicitudesArco(fetch, apiBaseUrl, token, propertyId, { estado: estado || null, derecho: derecho || null, limit: PAGE_SIZE, offset: nextOffset });
      if (generacion !== generacionRef.current) return;
      setItems((current) => [...(current ?? []), ...pagina.items]);
      setNextOffset(pagina.nextOffset);
    } catch (err) {
      if (generacion === generacionRef.current) setError(err instanceof Error ? err.message : t("restaurantes.privacidad.error.cargarMas"));
    } finally {
      setCargandoMas(false);
    }
  }

  async function cambiarEstado(id: string, accion: SolicitudArcoAccion, nota: string | null) {
    // El error se propaga al panel (que lo muestra junto a la fila), no a esta pantalla.
    await actualizarEstadoSolicitudArco(fetch, apiBaseUrl, token, propertyId, id, accion, nota);
    // Recarga completa: el estado de vencimiento y la nota los calcula el servidor.
    setReintento((n) => n + 1);
  }

  // min-w-0 en la pagina y en cada hijo: la tabla de solicitudes ARCO (min-content ancho) no debe ensanchar la pagina mas alla de 375 px.
  return (
    <PageContainer padding="none" className="min-w-0 *:min-w-0">
      <PageHeader titulo={t("restaurantes.privacidad.titulo")} descripcion={t("restaurantes.privacidad.descripcion")} />
      {!puedeLeer ? (
        <SinPermiso titulo={t("restaurantes.privacidad.sinAcceso")} mensaje={t("restaurantes.privacidad.soloRoles.inicio")} />
      ) : (
        <>
          <div role="group" aria-label={t("restaurantes.privacidad.filtros")} className="flex flex-wrap items-end gap-3">
              <Label className={`${LABEL_CLASES} min-w-[200px]`}>
                {t("restaurantes.privacidad.estado")}
                <Selector value={estado} onChange={(e) => setEstado(e.target.value as SolicitudArcoEstado | "")}>
                  <option value="">{t("restaurantes.privacidad.todos")}</option>
                  {(Object.keys(SOLICITUD_ARCO_ESTADO_LABEL) as SolicitudArcoEstado[]).map((e) => (
                    <option key={e} value={e}>
                      {t(`restaurantes.privacidad.estado.${e}` as const)}
                    </option>
                  ))}
                </Selector>
              </Label>
              <Label className={`${LABEL_CLASES} min-w-[180px]`}>
                {t("restaurantes.privacidad.derecho")}
                <Selector value={derecho} onChange={(e) => setDerecho(e.target.value as SolicitudArcoDerecho | "")}>
                  <option value="">{t("restaurantes.privacidad.todos")}</option>
                  {(Object.keys(SOLICITUD_ARCO_DERECHO_LABEL) as SolicitudArcoDerecho[]).map((d) => (
                    <option key={d} value={d}>
                      {t(`restaurantes.privacidad.derecho.${d}` as const)}
                    </option>
                  ))}
                </Selector>
              </Label>
          </div>

          {error && (
            <EstadoError
              mensaje={error}
              onReintentar={() => {
                setError(null);
                setReintento((n) => n + 1);
              }}
            />
          )}
          {!error && items === null && <EstadoCargando lineas={4} />}
          {/* El Table de @atiende/ui trae su propio contenedor overflow-x-auto: se neutraliza para que el unico scroller sea esta region enfocable (teclado). */}
          {!error && items !== null && disponible && items.length === 0 && estado === "" && derecho === "" ? (
            <EstadoVacio imagen="seguridad" titulo={t("restaurantes.privacidad.vacio.titulo")} mensaje={t("restaurantes.privacidad.vacio.mensaje")} />
          ) : null}
          {!error && items !== null && !(disponible && items.length === 0 && estado === "" && derecho === "") && (
            <div className="-m-0.5 min-w-0 overflow-x-auto p-0.5 [&_.overflow-x-auto]:overflow-x-visible" tabIndex={0} role="region" aria-label={t("restaurantes.privacidad.region.aria")}>
              <SolicitudesArcoPanel solicitudes={items.map((s) => ({ ...s, telefono: telefonoLegible(s.telefono) }))} disponible={disponible} puedeGestionar respuestaDias={plazos.respuestaDias} ejecucionDias={plazos.ejecucionDias} onCambiarEstado={cambiarEstado} />
            </div>
          )}
          {!error && items !== null && disponible && items.length > 0 && (
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                {t("restaurantes.privacidad.conteo", { n: String(items.length), total: String(total) })}
              </span>
              {nextOffset !== null && (
                <Button type="button" variant="outline" size="sm" onClick={cargarMas} loading={cargandoMas}>
                  {t("restaurantes.privacidad.cargarMas")}
                </Button>
              )}
            </div>
          )}
          <p className="muted sm">{t("restaurantes.privacidad.nota")}</p>
          <ConfiguracionPrivacidadForm apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} />
        </>
      )}
    </PageContainer>
  );
}
