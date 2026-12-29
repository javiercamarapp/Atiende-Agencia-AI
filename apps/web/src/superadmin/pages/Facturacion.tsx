// Back office de plataforma — FACTURACIÓN de la suscripción SaaS propia de
// Atiende (lo que Atiende le cobra a cada organización cliente). Backend
// real: GET/POST /superadmin/facturacion/* (apps/api/src/routes/
// superadmin-facturacion.ts), ya verificadas contra Postgres real (ver
// scripts/verify-superadmin-facturacion/). Mismo patrón de sesión/fetch/
// estados que GastoApi.tsx/Integraciones.tsx: fetch directo con Bearer, sin
// cliente separado, EstadoCargando/EstadoError/EstadoVacio de @atiende/ui,
// sin librerías de gráficas ni de fecha nuevas.
//
// MRR: el backend YA decide si es un número real (asientos contratados ×
// precio per-seat CONOCIDO, `@atiende/billing::SEAT_*`) o `null` ("no
// disponible sin precio configurado") -- este archivo NUNCA calcula ni
// inventa un número, solo formatea lo que la API ya resolvió.
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, ChevronLeft, ChevronRight, CircleAlert, Copy, RefreshCw, ArrowLeftRight, Building2, Banknote } from "@atiende/ui/iconos";
import { Button, Callout, Card, CardContent, CardHeader, CardTitle, EstadoCargando, EstadoError, FormDialog, Input, Label, NativeSelect, PageContainer, Plegado, StatusBadge, etiquetasTraducidas, formatMoney, localeActivo, statusTone, traductorActivo, useT } from "@atiende/ui";
import type { DataTableColumna } from "@atiende/ui";
import { comun } from "@atiende/ui/i18n/comun";
import { superadminComercial } from "@atiende/ui/i18n/superadmin/comercial";
import { superadminCostos } from "@atiende/ui/i18n/superadmin/costos";
import { CifraConsola } from "../components/CifraConsola.tsx";
import { ContextoCambio } from "../components/ContextoCambio.tsx";
import { Renovaciones30Dias } from "../components/Renovaciones30Dias.tsx";
import { TablaConsola } from "../components/TablaConsola.tsx";
import { EncabezadoPagina } from "../components/EncabezadoPagina.tsx";
import { paginacionSi } from "../lib/nombres-plataforma.ts";
import { BILLING_ESTADO_TONES } from "../lib/status-tones.ts";
import { fetchConStepUp } from "../lib/stepup.ts";

type EstadoBilling = "sin_suscripcion" | "activa" | "pago_pendiente" | "cancelada";
type FiltroEstado = EstadoBilling | "todos";

interface OrganizacionFacturacion {
  readonly organizationId: string;
  readonly vertical: string;
  readonly name: string;
  readonly slug: string;
  readonly orgStatus: string;
  readonly createdAt: string;
  readonly billingStatus: EstadoBilling;
  readonly seats: number;
  readonly staffCount: number;
  readonly priceId: string | null;
  readonly stripeCustomerId: string | null;
  readonly stripeSubscriptionId: string | null;
  readonly currentPeriodEnd: string | null;
  readonly ultimoEventoAplicadoAt: string | null;
  readonly precioConocido: boolean;
  readonly seatLabel: string | null;
  readonly precioPorSeatMxn: number | null;
  readonly seatsFacturablesSegunReal: number | null;
  readonly descuadreAsientos: number;
  readonly mrrMxn: number | null;
}

interface Resumen {
  readonly totalOrganizaciones: number;
  readonly conteoPorEstado: Record<string, number>;
  readonly morosos: number;
  readonly mrrMxn: number | null;
  readonly organizacionesActivasConPrecioDesconocido: number;
  readonly proximasRenovaciones: readonly OrganizacionFacturacion[];
  readonly webhooks: { readonly totalProcesados: number; readonly ultimoProcesadoAt: string | null };
}

interface EventoWebhook {
  readonly eventId: string;
  readonly processedAt: string;
}

// Bitácora completa de `POST /billing/webhook` (`core.billing_webhook_log`,
// `GET /superadmin/facturacion/webhooks-bitacora`) -- a diferencia del feed
// ligero de arriba (`EventoWebhook`), esta incluye TODO intento (con o sin
// éxito), organización resuelta, y es filtrable/paginada.
type ResultadoBitacora = "procesado" | "ignorado" | "rechazado" | "error";

interface FilaBitacora {
  readonly id: string;
  readonly providerEventId: string | null;
  readonly eventType: string | null;
  readonly organizationId: string | null;
  readonly organizationName: string | null;
  readonly organizationSlug: string | null;
  readonly result: ResultadoBitacora;
  readonly reason: string;
  readonly createdAt: string;
}

interface PaginaBitacora {
  readonly disponible: boolean;
  readonly rows: readonly FilaBitacora[];
  readonly total: number;
}

const BITACORA_LIMIT = 20;

const tr = traductorActivo(superadminComercial);
const NOMBRE_RESULTADO_BITACORA: Readonly<Record<ResultadoBitacora, string>> = etiquetasTraducidas(["procesado", "ignorado", "rechazado", "error"] as const, (r) => `superadmin.comercial.fact.resultado.${r}` as const, superadminComercial);

const NOMBRE_MOTIVO_BITACORA: Readonly<Record<string, string>> = etiquetasTraducidas(
  ["aplicado", "duplicado", "fuera_de_orden", "evento_no_reconocido", "firma_invalida", "json_invalido", "tenant_id_ausente", "tenant_no_existe", "customer_no_coincide", "email_no_coincide", "error_interno"] as const,
  (m) => `superadmin.comercial.fact.motivo.${m}` as const,
  superadminComercial,
);

function badgeResultadoBitacora(result: ResultadoBitacora) {
  const tone = result === "rechazado" || result === "error" ? "danger" : "neutral";
  return <StatusBadge tone={tone}>{NOMBRE_RESULTADO_BITACORA[result]}</StatusBadge>;
}


const NOMBRE_ESTADO: Readonly<Record<EstadoBilling, string>> = etiquetasTraducidas(["sin_suscripcion", "activa", "pago_pendiente", "cancelada"] as const, (e) => `superadmin.comercial.fact.estado.${e}` as const, superadminComercial);

/** Tipos de aviso de Stripe que Atiende maneja; otro se muestra con su clave. */
const CLAVE_EVENTO = {
  "checkout.session.completed": "superadmin.comercial.fact.evento.enlace",
  "customer.subscription.created": "superadmin.comercial.fact.evento.creada",
  "customer.subscription.updated": "superadmin.comercial.fact.evento.actualizada",
  "customer.subscription.deleted": "superadmin.comercial.fact.evento.cancelada",
  "invoice.payment_failed": "superadmin.comercial.fact.evento.rechazado",
  "invoice.payment_succeeded": "superadmin.comercial.fact.evento.recibido",
  "invoice.paid": "superadmin.comercial.fact.evento.recibido",
} as const;
const NOMBRE_EVENTO: Readonly<Record<string, string>> = etiquetasTraducidas(Object.keys(CLAVE_EVENTO) as (keyof typeof CLAVE_EVENTO)[], (e) => CLAVE_EVENTO[e], superadminComercial);

const fechaHora = (iso: string) => new Date(iso).toLocaleString(localeActivo(), { dateStyle: "medium", timeStyle: "short" });

const FILTROS: readonly FiltroEstado[] = ["todos", "activa", "pago_pendiente", "sin_suscripcion", "cancelada"];

function mxn(monto: number | null): string {
  return monto === null ? "—" : `$${formatMoney(monto, 2)} MXN`;
}

function fecha(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(localeActivo(), { year: "numeric", month: "short", day: "numeric" });
}

function antiguedad(iso: string): string {
  const dias = Math.floor((Date.now() - new Date(iso).getTime()) / (1000 * 60 * 60 * 24));
  if (dias < 30) return tr("superadmin.comercial.dias", { count: dias });
  if (dias < 365) return tr("superadmin.comercial.meses", { count: Math.floor(dias / 30) });
  return tr("superadmin.comercial.anios", { count: Math.floor(dias / 365) });
}

function badgeEstado(estado: EstadoBilling) {
  return <StatusBadge tone={statusTone(BILLING_ESTADO_TONES, estado)}>{NOMBRE_ESTADO[estado]}</StatusBadge>;
}

async function fetchJson<T>(apiBaseUrl: string, token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetchConStepUp(apiBaseUrl, token, `${apiBaseUrl.replace(/\/$/, "")}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string; code?: string } | null;
    const err = new Error(body?.message ?? tr("superadmin.comercial.errSolicitud")) as Error & { code?: string; status?: number };
    err.code = body?.code;
    err.status = res.status;
    throw err;
  }
  return res.json() as Promise<T>;
}

function PanelCheckout({ apiBaseUrl, token, org, onClose }: { readonly apiBaseUrl: string; readonly token: string; readonly org: OrganizacionFacturacion; readonly onClose: () => void }) {
  const t = useT(comun, superadminComercial, superadminCostos);
  const [priceId, setPriceId] = useState(org.priceId ?? "");
  // Sugerencia inicial real (staff activo per-seat, o lo ya contratado como
  // último recurso) -- nunca por debajo de 1: un checkout de 0 asientos no es
  // válido (`POST /billing/checkout` exige un entero >= 1, ver `billing.ts`),
  // así que "0 seatsFacturablesSegunReal" (organización dentro de los seats
  // incluidos en el plan) sugiere el mínimo vendible, no cero.
  const sugerido = org.seatsFacturablesSegunReal ?? org.seats;
  const [seats, setSeats] = useState(String(sugerido > 0 ? sugerido : 1));
  const [generando, setGenerando] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stripeNoConfigurado, setStripeNoConfigurado] = useState(false);

  async function generar(e: FormEvent) {
    e.preventDefault();
    const seatsNum = Number(seats);
    if (!priceId.trim()) {
      setError(t("superadmin.costos.fact.enlaceFaltaPrecio"));
      return;
    }
    if (!Number.isInteger(seatsNum) || seatsNum < 1) {
      setError(t("superadmin.costos.fact.enlaceFaltaAsientos"));
      return;
    }
    setError(null);
    setStripeNoConfigurado(false);
    setUrl(null);
    setGenerando(true);
    try {
      const body = await fetchJson<{ url: string }>(apiBaseUrl, token, `/superadmin/facturacion/organizaciones/${org.organizationId}/checkout`, {
        method: "POST",
        body: JSON.stringify({ priceId: priceId.trim(), seats: seatsNum }),
      });
      setUrl(body.url);
    } catch (err) {
      const e2 = err as Error & { status?: number };
      if (e2.status === 503) setStripeNoConfigurado(true);
      else setError(e2.message);
    } finally {
      setGenerando(false);
    }
  }

  async function copiar() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      // Sin permiso de portapapeles -- el input de abajo sigue mostrando la
      // URL completa, seleccionable a mano.
    }
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      titulo={t("superadmin.costos.fact.enlaceDe", { cuenta: org.name })}
      contexto={
        <ContextoCambio
          cambios={[
            { id: "estado", etiqueta: t("superadmin.costos.fact.col.estado"), antes: NOMBRE_ESTADO[org.billingStatus], despues: null },
            { id: "asientos", etiqueta: t("superadmin.costos.fact.enlaceAsientos"), antes: String(org.seats), despues: /^[1-9]\d*$/u.test(seats) ? seats : null },
          ]}
        />
      }
      anchoClase="max-w-lg"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("comun.cerrar")}
          </Button>
          {url ? (
            <Button type="button" onClick={() => void copiar()}>
              {copiado ? <Check strokeWidth={1.75} /> : <Copy strokeWidth={1.75} />}
              {copiado ? t("superadmin.comercial.copiado") : t("superadmin.costos.fact.copiarEnlace")}
            </Button>
          ) : (
            <Button type="submit" form="form-enlace-pago" disabled={generando}>
              {t(generando ? "superadmin.costos.fact.enlaceCreando" : "superadmin.costos.fact.enlaceCrear")}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">{t("superadmin.costos.fact.enlaceNota")}</p>

        {stripeNoConfigurado && (
          <Callout tone="warning" titulo={t("superadmin.costos.fact.stripeNoTitulo")}>
            {t("superadmin.costos.fact.stripeNo")}{" "}
            <a href="/superadmin/operacion?tab=integraciones" className="text-primary underline">
              {t("superadmin.costos.fact.stripeIr")}
            </a>
          </Callout>
        )}

        {!url ? (
          <form id="form-enlace-pago" onSubmit={generar} className="flex flex-col gap-3" noValidate>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="checkout-price-id">{t("superadmin.costos.fact.enlacePrecio")}</Label>
              <Input id="checkout-price-id" value={priceId} onChange={(e) => setPriceId(e.target.value)} placeholder="price_..." required />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="checkout-seats">{t("superadmin.costos.fact.enlaceAsientos")}</Label>
              <Input id="checkout-seats" type="number" min="1" value={seats} onChange={(e) => setSeats(e.target.value)} required />
              {org.seatsFacturablesSegunReal !== null && (
                <p className="text-xs text-muted-foreground">{t("superadmin.costos.fact.enlaceSugerido", { n: org.seatsFacturablesSegunReal })}</p>
              )}
            </div>
            {error && (
              <p role="alert" className="break-all text-sm text-destructive">
                {error}
              </p>
            )}
          </form>
        ) : (
          <div className="flex flex-col gap-2">
            <Label htmlFor="checkout-url">{t("superadmin.costos.fact.enlace")}</Label>
            <Input id="checkout-url" readOnly value={url} className="text-xs" onFocus={(e) => e.target.select()} />
            <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={() => setUrl(null)}>
              {t("superadmin.costos.fact.enlaceOtro")}
            </Button>
          </div>
        )}
      </div>
    </FormDialog>
  );
}

export function SuperAdminFacturacionPage({ apiBaseUrl, token, incrustada = false }: { readonly apiBaseUrl: string; readonly token: string; /** Dentro de Costos y facturación: sin h1 propio (el titulo lo pone la pagina contenedora). */ readonly incrustada?: boolean }) {
  const t = useT(comun, superadminComercial, superadminCostos);
  const [resumen, setResumen] = useState<Resumen | null>(null);
  const [organizaciones, setOrganizaciones] = useState<readonly OrganizacionFacturacion[] | null>(null);
  const [eventos, setEventos] = useState<{ eventos: readonly EventoWebhook[]; total: number } | null>(null);
  const [filtro, setFiltro] = useState<FiltroEstado>("todos");
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [detalle, setDetalle] = useState<OrganizacionFacturacion | null>(null);

  // Bitácora completa de webhooks — estado/carga separados del resto de la
  // pantalla a propósito: cambiar un filtro de la bitácora nunca debe volver
  // a pedir resumen/organizaciones/feed ligero (y viceversa).
  const [bitacora, setBitacora] = useState<PaginaBitacora | null>(null);
  const [bitacoraError, setBitacoraError] = useState<string | null>(null);
  const [bitacoraCargando, setBitacoraCargando] = useState(false);
  const [filtroResultado, setFiltroResultado] = useState<ResultadoBitacora | "todos">("todos");
  const [filtroOrganizationId, setFiltroOrganizationId] = useState("");
  const [bitacoraOffset, setBitacoraOffset] = useState(0);

  async function cargarBitacora() {
    setBitacoraError(null);
    setBitacoraCargando(true);
    try {
      const params = new URLSearchParams({ limit: String(BITACORA_LIMIT), offset: String(bitacoraOffset) });
      if (filtroResultado !== "todos") params.set("result", filtroResultado);
      if (filtroOrganizationId) params.set("organizationId", filtroOrganizationId);
      const pagina = await fetchJson<PaginaBitacora>(apiBaseUrl, token, `/superadmin/facturacion/webhooks-bitacora?${params.toString()}`);
      setBitacora(pagina);
    } catch {
      setBitacoraError(t("superadmin.comercial.fact.errMov"));
    } finally {
      setBitacoraCargando(false);
    }
  }

  useEffect(() => {
    void cargarBitacora();
  }, [apiBaseUrl, token, filtroResultado, filtroOrganizationId, bitacoraOffset]);

  async function cargar() {
    setError(null);
    setCargando(true);
    try {
      const [r, orgs, ev] = await Promise.all([
        fetchJson<Resumen>(apiBaseUrl, token, "/superadmin/facturacion/resumen"),
        fetchJson<{ organizaciones: OrganizacionFacturacion[] }>(apiBaseUrl, token, "/superadmin/facturacion/organizaciones"),
        fetchJson<{ eventos: EventoWebhook[]; total: number }>(apiBaseUrl, token, "/superadmin/facturacion/webhooks-recientes?limit=10"),
      ]);
      setResumen(r);
      setOrganizaciones(orgs.organizaciones);
      setEventos(ev);
    } catch {
      setError(t("superadmin.comercial.fact.errCarga"));
    } finally {
      setCargando(false);
    }
  }

  useEffect(() => {
    void cargar();
  }, [apiBaseUrl, token]);

  const organizacionesFiltradas = useMemo(() => {
    if (!organizaciones) return null;
    const visibles = filtro === "todos" ? organizaciones : organizaciones.filter((o) => o.billingStatus === filtro);
    // Quien debe va primero; lo demas conserva el orden del servidor.
    return [...visibles].sort((a, b) => Number(b.billingStatus === "pago_pendiente") - Number(a.billingStatus === "pago_pendiente"));
  }, [organizaciones, filtro]);

  if (error && !resumen) return <EstadoError mensaje={error} onReintentar={() => void cargar()} />;
  if (!resumen || !organizacionesFiltradas || !eventos) return <EstadoCargando etiqueta={t("superadmin.comercial.fact.cargando")} />;

  // Quien debe abre la pantalla con su botón lleno; en la lista de abajo todos van iguales.
  const morosas = (organizaciones ?? []).filter((o) => o.billingStatus === "pago_pendiente");
  const enlace = (o: OrganizacionFacturacion) => (
    <Button variant="outline" size="sm" onClick={() => setDetalle(o)}>
      {t("superadmin.costos.fact.enlace")}
    </Button>
  );
  const colsCuentas: readonly DataTableColumna<OrganizacionFacturacion>[] = [
    { id: "cuenta", encabezado: t("superadmin.costos.cuenta"), principal: true, celda: (o) => <span className="font-medium text-foreground">{o.name}</span> },
    { id: "estado", encabezado: t("superadmin.costos.fact.col.estado"), celda: (o) => badgeEstado(o.billingStatus) },
    {
      id: "asientos",
      encabezado: t("superadmin.costos.fact.col.asientos"),
      celda: (o) => (
        <>
          <span className="inline-flex flex-wrap items-center gap-2">
            {o.seats} / {o.staffCount}
            {o.descuadreAsientos !== 0 && <StatusBadge tone="warning">{t("superadmin.costos.fact.diferencia", { n: o.descuadreAsientos > 0 ? `+${o.descuadreAsientos}` : String(o.descuadreAsientos) })}</StatusBadge>}
          </span>
          {!o.precioConocido && <span className="block text-xs text-muted-foreground">{t("superadmin.costos.fact.sinPrecioAsiento")}</span>}
        </>
      ),
    },
    { id: "mrr", encabezado: t("superadmin.costos.fact.col.mrr"), alinear: "right", celda: (o) => mxn(o.mrrMxn) },
    { id: "renueva", encabezado: t("superadmin.costos.fact.col.renueva"), alinear: "right", celda: (o) => fecha(o.currentPeriodEnd) },
    { id: "antiguedad", encabezado: t("superadmin.costos.fact.col.antiguedad"), alinear: "right", celda: (o) => antiguedad(o.createdAt) },
    {
      id: "acciones",
      encabezado: "",
      etiqueta: "",
      alinear: "right",
      celda: enlace,
    },
  ];
  const colsBitacora: readonly DataTableColumna<FilaBitacora>[] = [
    { id: "tipo", encabezado: t("superadmin.costos.fact.col.tipo"), principal: true, celda: (f) => <span className="font-medium text-foreground" title={f.eventType ?? undefined}>{f.eventType ? (NOMBRE_EVENTO[f.eventType] ?? f.eventType) : "—"}</span> },
    { id: "cuenta", encabezado: t("superadmin.costos.cuenta"), celda: (f) => f.organizationName ?? <span className="text-muted-foreground">{t("superadmin.costos.fact.sinResolver")}</span> },
    { id: "resultado", encabezado: t("superadmin.costos.fact.col.resultado"), celda: (f) => badgeResultadoBitacora(f.result) },
    { id: "motivo", encabezado: t("superadmin.costos.fact.col.motivo"), celda: (f) => NOMBRE_MOTIVO_BITACORA[f.reason] ?? f.reason },
    { id: "cuando", encabezado: t("superadmin.costos.fact.col.cuando"), className: "whitespace-nowrap", celda: (f) => fechaHora(f.createdAt) },
    { id: "folio", encabezado: t("superadmin.costos.fact.col.folio"), celda: (f) => <span className="break-all text-xs text-muted-foreground">{f.providerEventId ?? "—"}</span> },
  ];
  const sinPrecio = resumen.organizacionesActivasConPrecioDesconocido;

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      <EncabezadoPagina
        incrustada={incrustada}
        titulo={t("superadmin.comercial.fact.titulo")}
        descripcion={t("superadmin.costos.fact.descripcion")}
        acciones={
          <Button type="button" variant="outline" onClick={() => void cargar()} disabled={cargando}>
            <RefreshCw className={cargando ? "animate-spin" : undefined} />
            {cargando ? t("superadmin.comercial.actualizando") : t("superadmin.comercial.actualizar")}
          </Button>
        }
      />

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {morosas.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t("superadmin.costos.fact.porCobrar")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="lista" aria-label={t("superadmin.costos.fact.porCobrar")}>
              {morosas.map((o) => (
                <li key={o.organizationId} className="li">
                  <span className="sp">
                    <span className="li-t block">{o.name}</span>
                    <span className="li-s flex items-start gap-1.5 text-destructive">
                      <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                      {o.currentPeriodEnd ? t("superadmin.costos.fact.debe", { fecha: fecha(o.currentPeriodEnd) }) : t("superadmin.costos.fact.debeSinFecha")}
                    </span>
                  </span>
                  <Button className="h-11" onClick={() => setDetalle(o)}>
                    {t("superadmin.costos.fact.enlace")}
                  </Button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <div className="kpis">
        <CifraConsola icono={CircleAlert} etiqueta={t("superadmin.costos.fact.kpi.morosos")} valor={String(resumen.morosos)} />
        <CifraConsola icono={Banknote} etiqueta={t("superadmin.costos.fact.kpi.mrr")} valor={resumen.mrrMxn === null ? null : `$${formatMoney(resumen.mrrMxn, 2)}`} nota={`MXN · ${t("superadmin.costos.fact.kpi.mrrNota")}`} sinDato={t("superadmin.costos.fact.kpi.mrrSinDato")} />
        <CifraConsola icono={Building2} etiqueta={t("superadmin.costos.fact.kpi.cuentas")} valor={String(resumen.totalOrganizaciones)} />
        <CifraConsola icono={ArrowLeftRight} etiqueta={t("superadmin.costos.fact.kpi.stripe")} valor={String(resumen.webhooks.totalProcesados)} nota={resumen.webhooks.ultimoProcesadoAt ? t("superadmin.costos.fact.kpi.stripeNota", { fecha: fechaHora(resumen.webhooks.ultimoProcesadoAt) }) : undefined} />
      </div>

      {sinPrecio > 0 && <p className="text-xs text-muted-foreground">{sinPrecio === 1 ? t("superadmin.costos.fact.sinPrecioUna") : t("superadmin.costos.fact.sinPrecio", { n: sinPrecio })}</p>}

      <Card>
        <CardHeader>
          <CardTitle>{t("superadmin.costos.fact.renovaciones")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Renovaciones30Dias
            renovaciones={(organizaciones ?? []).filter((o) => o.billingStatus === "activa" && o.currentPeriodEnd !== null).map((o) => ({ id: o.organizationId, nombre: o.name, cuando: o.currentPeriodEnd! }))}
            ahora={new Date()}
            fecha={fecha}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <CardTitle>{t("superadmin.costos.fact.cuentas")}</CardTitle>
          <NativeSelect size="sm" wrapperClassName="w-auto" aria-label={t("superadmin.costos.fact.col.estado")} value={filtro} onChange={(e) => setFiltro(e.target.value as FiltroEstado)}>
            {FILTROS.map((f) => (
              <option key={f} value={f}>
                {f === "todos" ? t("superadmin.costos.fact.todasCuentas") : NOMBRE_ESTADO[f]}
              </option>
            ))}
          </NativeSelect>
        </CardHeader>
        <CardContent>
          <TablaConsola
            telefono={(o) => ({
              titulo: o.name,
              marca: o.billingStatus === "activa" ? null : badgeEstado(o.billingStatus),
              sub: [mxn(o.mrrMxn), `${o.seats} / ${o.staffCount} ${t("superadmin.costos.fact.enlaceAsientos").toLowerCase()}`, o.currentPeriodEnd ? t("superadmin.costos.fact.renuevaUna", { fecha: fecha(o.currentPeriodEnd) }) : null].filter(Boolean).join(" · "),
              fin: enlace(o),
            })}
            etiqueta={t("superadmin.costos.fact.cuentas")} columnas={colsCuentas} filas={organizacionesFiltradas} obtenerId={(o) => o.organizationId} paginacion={paginacionSi(organizacionesFiltradas, 15)} vacio={{ mensaje: t("superadmin.comercial.fact.filtroVacio") }} />
        </CardContent>
      </Card>


      <Card>
        <CardContent className="py-1.5">
          <Plegado titulo={t("superadmin.costos.fact.log")} cuenta={bitacora?.disponible ? bitacora.total : undefined} abierto={bitacoraError !== null}>
            <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
              <p className="min-w-0 flex-1 basis-72 text-ui text-muted-foreground">{t("superadmin.costos.fact.logNota")}</p>
              {bitacora?.disponible !== false && (
                <div className="flex flex-wrap gap-2">
                  <NativeSelect
                    size="sm"
                    wrapperClassName="w-auto"
                    value={filtroResultado}
                    onChange={(e) => {
                      setFiltroResultado(e.target.value as ResultadoBitacora | "todos");
                      setBitacoraOffset(0);
                    }}
                    aria-label={t("superadmin.costos.fact.filtroResultado")}
                  >
                    <option value="todos">{t("superadmin.costos.fact.todosResultados")}</option>
                    {(Object.keys(NOMBRE_RESULTADO_BITACORA) as ResultadoBitacora[]).map((r) => (
                      <option key={r} value={r}>
                        {NOMBRE_RESULTADO_BITACORA[r]}
                      </option>
                    ))}
                  </NativeSelect>
                  <NativeSelect
                    size="sm"
                    wrapperClassName="w-auto"
                    value={filtroOrganizationId}
                    onChange={(e) => {
                      setFiltroOrganizationId(e.target.value);
                      setBitacoraOffset(0);
                    }}
                    aria-label={t("superadmin.costos.fact.filtroCuenta")}
                  >
                    <option value="">{t("superadmin.costos.fact.todasCuentas")}</option>
                    {(organizaciones ?? []).map((o) => (
                      <option key={o.organizationId} value={o.organizationId}>
                        {o.name}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              )}
            </div>
            {/* Con datos ya cargados, un error nuevo se dice ARRIBA de ellos: callarlo dejaría a la vista una página vieja sin filtrar. */}
            {bitacoraError && bitacora && (
              <p role="alert" className="mb-3 text-sm text-destructive">
                {bitacoraError}
              </p>
            )}
            {bitacoraError && !bitacora ? (
              <EstadoError compacto mensaje={bitacoraError} onReintentar={() => void cargarBitacora()} />
            ) : bitacoraCargando && !bitacora ? (
              <EstadoCargando etiqueta={t("superadmin.comercial.fact.cargandoMov")} />
            ) : !bitacora ? null : !bitacora.disponible ? (
              <>
                <p className="text-sm text-muted-foreground">{t(eventos.eventos.length === 0 ? "superadmin.costos.fact.logSinEventos" : "superadmin.costos.fact.logNoDisponible")}</p>
                <ul className="lista">
                  {eventos.eventos.map((e) => (
                    <li key={e.eventId} className="li">
                      <span className="sp break-all text-xs text-muted-foreground">{e.eventId}</span>
                      <span className="text-sm text-muted-foreground">{fechaHora(e.processedAt)}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : bitacora.rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t(filtroResultado === "todos" && !filtroOrganizationId ? "superadmin.costos.fact.logSinEventos" : "superadmin.costos.fact.logVacio")}</p>
            ) : (
              <div className="flex flex-col gap-3">
                <TablaConsola telefono={(f) => ({ titulo: f.eventType ? (NOMBRE_EVENTO[f.eventType] ?? f.eventType) : "—", marca: badgeResultadoBitacora(f.result), sub: [f.organizationName ?? t("superadmin.costos.fact.sinResolver"), NOMBRE_MOTIVO_BITACORA[f.reason] ?? f.reason, fechaHora(f.createdAt), f.providerEventId].filter(Boolean).join(" · ") })} etiqueta={t("superadmin.costos.fact.log")} columnas={colsBitacora} filas={bitacora.rows} obtenerId={(f) => f.id} paginacion={false} />
                {bitacora.total > BITACORA_LIMIT && (
                  <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                    <span>
                      {t("superadmin.comercial.rango", { desde: bitacoraOffset + 1, hasta: Math.min(bitacoraOffset + BITACORA_LIMIT, bitacora.total), total: bitacora.total })}
                    </span>
                    <div className="flex gap-2">
                      <Button type="button" variant="outline" size="sm" disabled={bitacoraOffset === 0 || bitacoraCargando} onClick={() => setBitacoraOffset(Math.max(0, bitacoraOffset - BITACORA_LIMIT))}>
                        <ChevronLeft strokeWidth={1.75} />
                        {t("superadmin.comercial.anterior")}
                      </Button>
                      <Button type="button" variant="outline" size="sm" disabled={bitacoraOffset + BITACORA_LIMIT >= bitacora.total || bitacoraCargando} onClick={() => setBitacoraOffset(bitacoraOffset + BITACORA_LIMIT)}>
                        {t("superadmin.comercial.siguiente")}
                        <ChevronRight strokeWidth={1.75} />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </Plegado>
        </CardContent>
      </Card>

      {detalle && <PanelCheckout apiBaseUrl={apiBaseUrl} token={token} org={detalle} onClose={() => setDetalle(null)} />}
    </PageContainer>
  );
}
