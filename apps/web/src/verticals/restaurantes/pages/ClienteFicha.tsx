// Ficha del cliente (Cliente 360, migracion 049): datos, domicilios, gustos, historial de pedidos, conversaciones
// (WhatsApp y llamadas), reincidencia de "no recogido" / pedido falso, notas del staff y derechos ARCO. Todo sale de
// `GET .../admin/customers/:id/ficha` y cada control escribe por su endpoint (rol, organizacion y bitacora en el servidor).
// Contra una base sin la migracion 049 la ficha completa responde 503 "no disponible aun": se muestra ese estado honesto
// y la ficha basica de siempre (nivel, direcciones, lo que mas pide), nunca datos inventados.
import { ConLogo } from "../../../components/LogoServicio.tsx";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Button,
  Callout,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EstadoCargando,
  EstadoError,
  EstadoVacio,
  FilasEje,
  FormField,
  FotoPlatillo,
  Input,
  PageContainer,
  PageHeader,
  Pila,
  Plegado,
  Rejilla,
  Selector,
  StatusBadge,
  Tarjeta,
  Textarea,
  formatMoney,
  notify,
  statusTone,
  useConfirm,
  useT,
} from "@atiende/ui";
import type { Clave } from "@atiende/ui";
import { useFormatos } from "@atiende/ui/i18n/formato";
import { restaurantesClienteFicha } from "@atiende/ui/i18n/restaurantes/clienteFicha";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import { ArrowLeft, User } from "@atiende/ui/iconos";
import { telefonoLegible } from "../components/pedidos/formato.ts";
import { fechaHoraEsMx } from "../../../lib/formato-fecha.ts";
import {
  ETIQUETA_TIPO_GUSTO,
  accionGusto,
  actualizarPerfilCliente,
  borrarDomicilio,
  borrarMemoriaCliente,
  etiquetaProcedencia,
  exportarDatosCliente,
  fetchMetricasCliente,
  fetchCustomerDetail,
  fetchFichaCliente,
  fetchPoliticaReincidencia,
  guardarDomicilio,
  guardarPoliticaReincidencia,
  marcarPedidoFalso,
} from "../lib/customers-client.ts";
import type { CustomerDetail, DomicilioFicha, FichaCliente, GustoFicha, MetricasCliente, PoliticaReincidencia, TipoGusto } from "../lib/customers-client.ts";
import { esEnlaceDeMapa } from "../lib/enlace-mapa.ts";
import { useFotosCatalogo } from "../lib/use-fotos-catalogo.ts";
import { CUSTOMER_TIER_META, CUSTOMER_TIER_TONES, ORDER_STATUS_TONES, tierBadgeClase } from "../lib/status-tones.ts";
import { fetchBranches } from "../dashboard-client.ts";
import { ORDER_STATUS_LABELS } from "../lib/orders-client.ts";
import type { OrderStatus } from "../lib/orders-client.ts";
import type { ResultadoConversacion } from "../lib/voz-client.ts";
import { etiquetaResultado } from "../voz/formato-voz.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

export interface ClienteFichaPageProps extends RestaurantesShellContext {
  readonly customerId: string;
}

const MESES: readonly Clave[] = [
  "restaurantes.clienteFicha.mes.1",
  "restaurantes.clienteFicha.mes.2",
  "restaurantes.clienteFicha.mes.3",
  "restaurantes.clienteFicha.mes.4",
  "restaurantes.clienteFicha.mes.5",
  "restaurantes.clienteFicha.mes.6",
  "restaurantes.clienteFicha.mes.7",
  "restaurantes.clienteFicha.mes.8",
  "restaurantes.clienteFicha.mes.9",
  "restaurantes.clienteFicha.mes.10",
  "restaurantes.clienteFicha.mes.11",
  "restaurantes.clienteFicha.mes.12",
];
const TIPOS_GUSTO = Object.keys(ETIQUETA_TIPO_GUSTO) as TipoGusto[];

function mensajeDeError(err: unknown, porDefecto: string): string {
  return err instanceof Error && err.message ? err.message : porDefecto;
}

function Seccion({ titulo, accion, children }: { readonly titulo: string; readonly accion?: ReactNode; readonly children: ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 p-[18px] pb-2">
        <CardTitle>{titulo}</CardTitle>
        {accion}
      </CardHeader>
      <CardContent className="pt-0">{children}</CardContent>
    </Card>
  );
}

export function ClienteFichaPage({ apiBaseUrl, token, propertyId, orgSlug, role, customerId }: ClienteFichaPageProps) {
  const t = useT(restaurantesClienteFicha);
  const [ficha, setFicha] = useState<FichaCliente | null>(null);
  const [basica, setBasica] = useState<CustomerDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [noDisponible, setNoDisponible] = useState(false);
  const [recarga, setRecarga] = useState(0);
  // QA-restaurantes-R2-botones-08: una sola escritura de la ficha a la vez (candado en ref contra el doble clic + estado para deshabilitar los botones).
  const [ocupado, setOcupado] = useState(false);
  const enCursoRef = useRef(false);
  const puedeAdministrar = role === "owner" || role === "admin";

  const [sucursales, setSucursales] = useState<ReadonlyMap<string, string>>(new Map());
  const usaSucursales = ficha?.addresses.some((d) => d.branchSlug) === true;
  useEffect(() => {
    if (!usaSucursales) return;
    let cancelado = false;
    fetchBranches(fetch, apiBaseUrl, token, orgSlug)
      .then((b) => !cancelado && setSucursales(new Map(b.map((s) => [s.slug, s.name]))))
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, orgSlug, usaSucursales]);

  const recargar = useCallback(() => setRecarga((n) => n + 1), []);
  // QA-restaurantes-R2-botones-05: la falla de carga ofrece Reintentar (limpia el error y vuelve a pedir la ficha).
  const reintentarCarga = useCallback(() => {
    setError(null);
    setNoDisponible(false);
    setRecarga((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelado = false;
    fetchFichaCliente(fetch, apiBaseUrl, token, propertyId, customerId)
      .then((f) => {
        if (cancelado) return;
        setFicha(f);
        setNoDisponible(false);
        setError(null);
      })
      .catch(async (err: unknown) => {
        if (cancelado) return;
        const texto = mensajeDeError(err, t("restaurantes.clienteFicha.errorCargar"));
        // 503 = base sin la migracion 049: ficha basica + aviso honesto. Cualquier otro error se muestra tal cual.
        if (/no disponible a[uú]n/i.test(texto)) {
          setNoDisponible(true);
          try {
            const detalle = await fetchCustomerDetail(fetch, apiBaseUrl, token, propertyId, customerId);
            if (!cancelado) setBasica(detalle);
          } catch (e) {
            if (!cancelado) setError(mensajeDeError(e, t("restaurantes.clienteFicha.errorCargar")));
          }
        } else {
          setError(texto);
        }
      });
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, customerId, recarga]);

  const ejecutar = useCallback(
    async (tarea: () => Promise<unknown>, exito: string, alFallar?: (mensaje: string) => void): Promise<boolean> => {
      if (enCursoRef.current) return false;
      enCursoRef.current = true;
      setOcupado(true);
      try {
        await tarea();
        // Aviso flotante: las acciones estan a lo largo de una pagina larga y un texto fijo arriba no se veia.
        notify.success(exito);
        recargar();
        return true;
      } catch (err) {
        const mensaje = mensajeDeError(err, t("restaurantes.clienteFicha.errorGuardar"));
        // Con `alFallar` el error se muestra junto al formulario que lo origino.
        if (alFallar) alFallar(mensaje);
        else notify.error(mensaje);
        return false;
      } finally {
        enCursoRef.current = false;
        setOcupado(false);
      }
    },
    [recargar, t],
  );

  return (
    <PageContainer padding="none">
      <Button asChild variant="ghost" size="sm" className="self-start px-2 text-muted-foreground">
        <Link to={`/restaurantes/${orgSlug}/clientes`}>
          <ArrowLeft />
          {t("restaurantes.clienteFicha.volver")}
        </Link>
      </Button>

      {error && !/no existe/i.test(error) && <EstadoError mensaje={error} onReintentar={reintentarCarga} />}
      {/* Reintentar no sirve si el cliente no existe: es un vacío con salida, no una falla. */}
      {error && /no existe/i.test(error) && (
        <EstadoVacio
          imagen="clientes"
          titulo={error}
          mensaje={t("restaurantes.clienteFicha.noExisteMensaje")}
          accion={
            <Button asChild>
              <Link to={`/restaurantes/${orgSlug}/clientes`}>{t("restaurantes.clienteFicha.volver")}</Link>
            </Button>
          }
        />
      )}
      {!ficha && !basica && !error && <EstadoCargando etiqueta={t("restaurantes.clienteFicha.cargando")} />}
      {noDisponible && <Callout tone="warning">{t("restaurantes.clienteFicha.noDisponible")}</Callout>}

      {noDisponible && basica && (
        <>
          <FichaBasica detalle={basica} />
          <Compras api={{ apiBaseUrl, token, propertyId, customerId }} />
        </>
      )}
      {ficha && (
        <OcupadoContext.Provider value={ocupado}>
          <SucursalesContext.Provider value={sucursales}>
            <FichaCompleta
              ficha={ficha}
              puedeAdministrar={puedeAdministrar}
              ejecutar={ejecutar}
              api={{ apiBaseUrl, token, propertyId, customerId }}
            />
          </SucursalesContext.Provider>
        </OcupadoContext.Provider>
      )}
    </PageContainer>
  );
}

type Api = { readonly apiBaseUrl: string; readonly token: string; readonly propertyId: string; readonly customerId: string };
type Ejecutar = (tarea: () => Promise<unknown>, exito: string, alFallar?: (mensaje: string) => void) => Promise<boolean>;
/** true mientras una escritura de la ficha esta en curso: los botones que escriben se deshabilitan (anti doble clic). */
const OcupadoContext = createContext(false);
/** slug -> nombre de las sucursales de la cuenta; vacio si no se pudieron leer (entonces se ve el slug). */
const SucursalesContext = createContext<ReadonlyMap<string, string>>(new Map());

/** Ficha de siempre (nivel, direcciones, lo que mas pide): es la que se muestra mientras la migracion 049 no esta aplicada. */
function FichaBasica({ detalle }: { readonly detalle: CustomerDetail }) {
  const t = useT(restaurantesClienteFicha);
  if (detalle.isNew) return <EstadoVacio mensaje={t("restaurantes.clienteFicha.sinPedidos")} />;
  return (
    <>
      <PageHeader
        titulo={detalle.name ?? t("restaurantes.clienteFicha.sinNombre")}
        meta={
          detalle.tier ? (
            <StatusBadge dot={false} tone={statusTone(CUSTOMER_TIER_TONES, detalle.tier)} className={`gap-1.5 px-2.5 py-1 ${tierBadgeClase(detalle.tier) ?? ""}`}>
              <span aria-hidden>{CUSTOMER_TIER_META[detalle.tier].glyph}</span>
              {CUSTOMER_TIER_META[detalle.tier].label}
            </StatusBadge>
          ) : undefined
        }
      />
      <Seccion titulo={t("restaurantes.clienteFicha.direcciones")}>
        {detalle.addresses.length === 0 ? (
          <p className="m-0 text-ui text-muted-foreground">{t("restaurantes.clienteFicha.sinDirecciones")}</p>
        ) : (
          <ul className="m-0 list-disc pl-5 text-ui text-foreground">
            {detalle.addresses.map((a, i) => (
              <li key={i}>
                {a.address} {a.isDefault && <span className="text-muted-foreground">{t("restaurantes.clienteFicha.principalParen")}</span>}
              </li>
            ))}
          </ul>
        )}
      </Seccion>
      {detalle.notes && (
        <Seccion titulo={t("restaurantes.clienteFicha.notaCliente")}>
          <p className="m-0 text-ui text-foreground" data-testid="cliente-nota">
            {detalle.notes}
          </p>
        </Seccion>
      )}
      <Seccion titulo={t("restaurantes.clienteFicha.loQueMasPide")}>
        {detalle.frequentItems.length === 0 ? (
          <p className="m-0 text-ui text-muted-foreground">{t("restaurantes.clienteFicha.sinHistorial")}</p>
        ) : (
          <ul className="m-0 list-disc pl-5 text-ui text-foreground">
            {detalle.frequentItems.map((item, i) => (
              <li key={i}>
                {item.quantity}× {item.name}
              </li>
            ))}
          </ul>
        )}
      </Seccion>
    </>
  );
}

const SUELE_PEDIR = 3;

/** Los platillos que más se repiten en los pedidos que llegaron con la ficha (sin cancelados ni no recogidos). Uno por pedido: pedir seis de golpe no es costumbre. */
export function platillosRepetidos(pedidos: FichaCliente["orders"]): { readonly de: number; readonly filas: readonly { readonly nombre: string; readonly veces: number; readonly id?: string }[] } {
  const cumplidos = pedidos.filter((p) => !NO_CUMPLIDO.has(p.status) && p.items.length > 0);
  const veces = new Map<string, number>();
  const ids = new Map<string, string>();
  for (const p of cumplidos) for (const i of p.items) if (i.id && !ids.has(i.name)) ids.set(i.name, i.id);
  for (const p of cumplidos) for (const n of new Set(p.items.map((i) => i.name))) veces.set(n, (veces.get(n) ?? 0) + 1);
  const filas = [...veces].map(([nombre, v]) => ({ nombre, veces: v, ...(ids.has(nombre) ? { id: ids.get(nombre)! } : {}) })).filter((x) => x.veces > 1).sort((a, b) => b.veces - a.veces || (a.nombre < b.nombre ? -1 : 1));
  return { de: cumplidos.length, filas: filas.slice(0, SUELE_PEDIR) };
}

function LoQueSuelePedir({ pedidos, fotos }: { readonly pedidos: FichaCliente["orders"]; readonly fotos: Readonly<Record<string, string>> }) {
  const t = useT(restaurantesClienteFicha);
  const { de, filas } = platillosRepetidos(pedidos);
  if (filas.length === 0) return null;
  return (
    <Seccion titulo={t("restaurantes.clienteFicha.suelePedir")}>
      <p className="m-0 mb-3 text-xs text-muted-foreground">{t("restaurantes.clienteFicha.suelePedirDe", { n: de })}</p>
      <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-3" data-testid="suele-pedir">
        {filas.map((x) => (
          <li key={x.nombre} className="flex min-w-0 items-center gap-3">
            <FotoPlatillo src={(x.id && fotos[x.id]) || null} nombre={x.nombre} />
            <span className="min-w-0">
              <span className="block truncate text-ui font-semibold text-foreground" title={x.nombre}>
                {x.nombre}
              </span>
              <span className="block text-xs text-muted-foreground">{t("restaurantes.clienteFicha.enPedidos", { n: x.veces })}</span>
            </span>
          </li>
        ))}
      </ul>
    </Seccion>
  );
}

function FichaCompleta({ ficha, puedeAdministrar, ejecutar, api }: { readonly ficha: FichaCliente; readonly puedeAdministrar: boolean; readonly ejecutar: Ejecutar; readonly api: Api }) {
  const fotos = useFotosCatalogo(api.apiBaseUrl, api.token, api.propertyId);
  const t = useT(restaurantesClienteFicha);
  const { confirmar, dialogo } = useConfirm();
  const { customer, reliability } = ficha;
  // Tras «Borrar sus datos», la ficha recargada vuelve a montar el formulario: si conservara lo escrito, un «Guardar» desharia el borrado.
  const [borrarAlRecargar, setBorrarAlRecargar] = useState(false);
  const [borrados, setBorrados] = useState(0);
  useEffect(() => {
    if (!borrarAlRecargar) return;
    setBorrarAlRecargar(false);
    setBorrados((n) => n + 1);
    // Solo cuando llega otra ficha; el borrado por si mismo aun tiene los datos viejos.
  }, [ficha]);
  const [metricas, reintentar] = useMetricas(api);
  const ritmo = metricas === null || metricas === "error" || metricas.pedidos === 0 ? null : metricas.frecuenciaDias === null ? t("restaurantes.clienteFicha.unaCompra") : t("restaurantes.clienteFicha.cadaDias", { dias: metricas.frecuenciaDias });
  // La misma última compra que se escribe abajo.
  const ultima = (metricas !== null && metricas !== "error" ? metricas.ultimaCompra : null) ?? customer.lastOrderAt;
  const ultimoMs = ultima === null ? Number.NaN : Date.parse(ultima);
  const hace = Number.isFinite(ultimoMs) ? Math.max(0, Math.floor((Date.now() - ultimoMs) / DIA_MS)) : null;
  const principal = ficha.addresses.find((d) => d.isDefault) ?? null;
  const iniciales = (customer.name ?? "").trim().split(/\s+/).slice(0, 2).map((x) => x[0] ?? "").join("");
  const reincidente = reliability.umbral > 0 && reliability.noRecogidos90d + reliability.pedidosFalsos >= reliability.umbral;

  return (
    <>
      <PageHeader
        titulo={customer.name ?? t("restaurantes.clienteFicha.sinNombre")}
        meta={
          ficha.tier || reincidente ? (
            <>
              {ficha.tier && (
                <StatusBadge dot={false} tone={statusTone(CUSTOMER_TIER_TONES, ficha.tier)} className={`gap-1.5 px-2.5 py-1 ${tierBadgeClase(ficha.tier) ?? ""}`}>
                  <span aria-hidden>{CUSTOMER_TIER_META[ficha.tier].glyph}</span>
                  {CUSTOMER_TIER_META[ficha.tier].label}
                </StatusBadge>
              )}
              {reincidente && (
                <StatusBadge tone="warning">
                  {t("restaurantes.clienteFicha.reincidente")}
                </StatusBadge>
              )}
            </>
          ) : undefined
        }
      />

      <Card>
        <CardContent className="p-[18px]">
          <div className="mb-4 flex items-center gap-3">
            <span aria-hidden="true" className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-ui font-semibold uppercase text-white">
              {iniciales || <User className="size-5" strokeWidth={1.75} />}
            </span>
            <span className="min-w-0">
              <span className="block text-xl font-semibold leading-snug tracking-[-.4px] text-foreground">
                <span data-testid={ritmo === null ? undefined : "compras-frecuencia"}>{ritmo ?? t("restaurantes.clienteFicha.pedidosNum", { n: customer.orderCount })}</span>
                {hace !== null ? <span data-testid="ultimo-hace">{`; ${hace === 0 ? t("restaurantes.clienteFicha.ultimoHoy") : t("restaurantes.clienteFicha.ultimoHace", { count: hace, n: hace })}`}</span> : null}
              </span>
              <span className="block text-ui text-muted-foreground">{telefonoLegible(customer.phone)}</span>
              {principal ? (
                <span className="block text-ui text-muted-foreground" data-testid="domicilio-principal">
                  {principal.address}
                  {principal.colonia && !principal.address.toLowerCase().includes(principal.colonia.toLowerCase()) ? `, ${principal.colonia}` : ""}
                </span>
              ) : null}
            </span>
          </div>
          <Ritmo pedidos={ficha.orders} />
          <ComprasCuerpo metricas={metricas} reintentar={reintentar} respaldo={customer.lastOrderAt} sinFrecuencia>
            {(metricas === null || metricas === "error" || metricas.pedidos !== customer.orderCount) && <Dato etiqueta={t("restaurantes.clienteFicha.pedidosTotales")}>{customer.orderCount}</Dato>}
            {/* Un cero aquí no dice nada: solo sale lo que pasó. */}
            {reliability.noRecogidos90d > 0 && (
              <Dato etiqueta={t("restaurantes.clienteFicha.noRecogidos", { dias: reliability.ventanaDias })} data-testid="no-recogidos">
                {reliability.noRecogidos90d}
              </Dato>
            )}
            {reliability.pedidosFalsos > 0 && (
              <Dato etiqueta={t("restaurantes.clienteFicha.pedidosFalsos")} data-testid="pedidos-falsos">
                {reliability.pedidosFalsos}
              </Dato>
            )}
          </ComprasCuerpo>
        </CardContent>
      </Card>

      <LoQueSuelePedir pedidos={ficha.orders} fotos={fotos} />

      <Rejilla cols="g2">
      <Pila>
      {ficha.notes && (
        <Seccion titulo={t("restaurantes.clienteFicha.notaCliente")}>
          <p className="m-0 text-ui text-foreground" data-testid="cliente-nota">
            {ficha.notes}
          </p>
        </Seccion>
      )}
      {customer.staffNotes && (
        <Seccion titulo={t("restaurantes.clienteFicha.notasRestaurante")}>
          <p className="m-0 whitespace-pre-line text-ui text-foreground">{customer.staffNotes}</p>
        </Seccion>
      )}
      <Pedidos pedidos={ficha.orders} ejecutar={ejecutar} api={api} />
      </Pila>
      <Pila>
      <Domicilios domicilios={ficha.addresses} ejecutar={ejecutar} api={api} confirmar={confirmar} />
      <Gustos gustos={ficha.preferences} ejecutar={ejecutar} api={api} confirmar={confirmar} />

      <Tarjeta variante="flush" etiqueta={t("restaurantes.clienteFicha.datosYNotas")}>
        <Plegado titulo={t("restaurantes.clienteFicha.conversaciones")}>
          <p className="m-0 text-ui text-foreground">
            {t("restaurantes.clienteFicha.whatsapp", {
              estado: ficha.whatsapp.conversaciones === 0 ? t("restaurantes.clienteFicha.sinConversacion") : t("restaurantes.clienteFicha.mensajes", { count: ficha.whatsapp.mensajes }),
            })}
            {ficha.whatsapp.ultimaActividad ? t("restaurantes.clienteFicha.ultimaActividad", { fecha: fechaHoraEsMx(ficha.whatsapp.ultimaActividad) }) : ""}
          </p>
          {ficha.llamadas.length === 0 ? (
            <p className="mt-2 text-ui text-muted-foreground">{t("restaurantes.clienteFicha.sinLlamadas")}</p>
          ) : (
            <ul className="mt-2 list-disc pl-5 text-ui text-foreground">
              {ficha.llamadas.map((l) => (
                <li key={l.id}>
                  {fechaHoraEsMx(l.startedAt)} · {l.durationS === null ? t("restaurantes.clienteFicha.enCurso") : t("restaurantes.clienteFicha.minutos", { min: Math.max(1, Math.round(l.durationS / 60)) })} · {l.resultado ? (etiquetaResultado(l.resultado as ResultadoConversacion) ?? l.resultado) : t("restaurantes.clienteFicha.sinResultado")}
                </li>
              ))}
            </ul>
          )}
        </Plegado>
        <PerfilForm key={borrados} ficha={ficha} ejecutar={ejecutar} api={api} />
        <Politica puedeAdministrar={puedeAdministrar} api={api} />
        {puedeAdministrar && <Arco api={api} ejecutar={ejecutar} confirmar={confirmar} onBorrado={() => setBorrarAlRecargar(true)} />}
      </Tarjeta>
      </Pila>
      </Rejilla>
      {dialogo}
    </>
  );
}

type Metricas = MetricasCliente | "error" | null;

/** Compras del cliente (migracion 118): ticket promedio, frecuencia, ultima compra, marcas y procedencia, calculadas en el servidor de los
 * pedidos vigentes de ESTA organizacion (GET .../metricas). Un fallo aqui no tumba la ficha: ofrece reintentar. */
function useMetricas(api: Api): readonly [Metricas, () => void] {
  const [metricas, setMetricas] = useState<Metricas>(null);
  const [intento, setIntento] = useState(0);
  useEffect(() => {
    let cancelado = false;
    setMetricas(null);
    fetchMetricasCliente(fetch, api.apiBaseUrl, api.token, api.propertyId, api.customerId)
      .then((m) => !cancelado && setMetricas(m))
      .catch(() => !cancelado && setMetricas("error"));
    return () => {
      cancelado = true;
    };
  }, [api.apiBaseUrl, api.token, api.propertyId, api.customerId, intento]);
  return [metricas, useCallback(() => setIntento((n) => n + 1), [])];
}

function Compras({ api }: { readonly api: Api }) {
  const t = useT(restaurantesClienteFicha);
  const [metricas, reintentar] = useMetricas(api);
  return (
    <Seccion titulo={t("restaurantes.clienteFicha.compras")}>
      <ComprasCuerpo metricas={metricas} reintentar={reintentar} respaldo={null} />
    </Seccion>
  );
}

function Dato({ etiqueta, children, ...resto }: { readonly etiqueta: string; readonly children: ReactNode; readonly "data-testid"?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
      <dd className="m-0 text-[17px] font-semibold leading-snug tabular-nums text-foreground" {...resto}>
        {children}
      </dd>
    </div>
  );
}

/** `respaldo`: ultimo pedido de la ficha, para cuando el servidor no manda la ultima compra (una sola «ultima compra» en pantalla). */
function ComprasCuerpo({ metricas, reintentar, respaldo, sinFrecuencia = false, children }: { readonly metricas: Metricas; readonly reintentar: () => void; readonly respaldo: string | null; /** La frecuencia ya encabeza la ficha: no se repite aqui. */ readonly sinFrecuencia?: boolean; readonly children?: ReactNode }) {
  const t = useT(restaurantesClienteFicha);
  const listas = metricas !== null && metricas !== "error" ? metricas : null;
  const ultima = listas?.ultimaCompra ?? respaldo;
  return (
    <div data-testid="cliente-compras" className="flex flex-col gap-3">
      {metricas === null && (
        <p role="status" className="m-0 text-ui text-muted-foreground">
          {t("restaurantes.clienteFicha.comprasCargando")}
        </p>
      )}
      {metricas === "error" && <EstadoError mensaje={t("restaurantes.clienteFicha.comprasError")} onReintentar={reintentar} />}
      {listas?.pedidos === 0 && <p className="m-0 text-ui text-muted-foreground">{t("restaurantes.clienteFicha.sinCompras")}</p>}
      {((listas !== null && listas.pedidos > 0) || children !== undefined) && (
        <dl className="m-0 grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-3 lg:grid-cols-6">
          {listas !== null && listas.pedidos > 0 && (
            <>
              {listas.ticketPromedio !== undefined && (
                <Dato etiqueta={t("restaurantes.clienteFicha.ticketPromedio")} data-testid="compras-ticket">
                  {listas.ticketPromedio === null ? "—" : `$${formatMoney(listas.ticketPromedio)}`}
                </Dato>
              )}
              <div>
                <dt className="text-xs text-muted-foreground">{t(listas.totalGastado === undefined ? "restaurantes.clienteFicha.compras" : "restaurantes.clienteFicha.totalGastado")}</dt>
                {listas.totalGastado !== undefined && <dd className="m-0 text-[17px] font-semibold leading-snug tabular-nums text-foreground">${formatMoney(listas.totalGastado)}</dd>}
                <dd className={listas.totalGastado === undefined ? "m-0 text-[17px] font-semibold leading-snug text-foreground" : "m-0 text-xs text-muted-foreground"}>{t("restaurantes.clienteFicha.pedidosVigentes", { n: listas.pedidos })}</dd>
              </div>
              {!sinFrecuencia && (
                <Dato etiqueta={t("restaurantes.clienteFicha.frecuencia")} data-testid="compras-frecuencia">
                  {listas.frecuenciaDias === null ? t("restaurantes.clienteFicha.unaCompra") : t("restaurantes.clienteFicha.cadaDias", { dias: listas.frecuenciaDias })}
                </Dato>
              )}
            </>
          )}
          {ultima !== null && <Dato etiqueta={t("restaurantes.clienteFicha.ultimaCompra")}>{fechaHoraEsMx(ultima)}</Dato>}
          {children}
        </dl>
      )}
      {listas !== null && listas.marcas.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" data-testid="compras-marcas">
          <span className="text-xs text-muted-foreground">{t("restaurantes.clienteFicha.pidioEn")}</span>
          {listas.marcas.map((m) => (
            <StatusBadge key={m.propertyId} dot={false} tone="info" className="px-2 py-0.5">
              {m.nombre ?? "—"} · {m.pedidos}
            </StatusBadge>
          ))}
        </div>
      )}
      {listas !== null && (
        <>
          <div className="flex flex-wrap items-center gap-1.5" data-testid="compras-procedencia">
            <span className="text-xs text-muted-foreground">{t("restaurantes.clienteFicha.procedencia")}</span>
            {!listas.procedenciaDisponible ? (
              <span className="text-xs text-muted-foreground">{t("restaurantes.clienteFicha.procedenciaNoDisponible")}</span>
            ) : listas.procedencia && listas.procedencia.length > 0 ? (
              listas.procedencia.map((p) => (
                <StatusBadge key={p} dot={false} tone="neutral" className="px-2 py-0.5">
                  <ConLogo nombre={p.startsWith("whatsapp_") ? "WhatsApp" : p === "uber" ? "Uber Eats" : p}>{etiquetaProcedencia(p)}</ConLogo>
                </StatusBadge>
              ))
            ) : (
              <span className="text-xs text-muted-foreground">{t("restaurantes.clienteFicha.sinProcedencia")}</span>
            )}
          </div>
          <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.clienteFicha.comprasNota")}</p>
        </>
      )}
    </div>
  );
}

const NO_CUMPLIDO: ReadonlySet<string> = new Set(["cancelado", "no_recogido"]);
const DIA_MS = 86_400_000;

/** Linea de ritmo: un punto por pedido entre el primero y el ultimo que llegaron; cancelado o no recogido, hueco. No proyecta el siguiente. */
function Ritmo({ pedidos }: { readonly pedidos: FichaCliente["orders"] }) {
  const t = useT(restaurantesClienteFicha);
  const f = useFormatos();
  const conFecha = pedidos.map((p) => ({ p, ms: Date.parse(p.createdAt) })).filter((x) => Number.isFinite(x.ms)).sort((a, b) => a.ms - b.ms);
  const primero = conFecha[0];
  const ultimo = conFecha.at(-1);
  if (!primero || !ultimo || conFecha.length < 2 || ultimo.ms - primero.ms < DIA_MS) return null;
  const margen = (ultimo.ms - primero.ms) * 0.03;
  const dia = (iso: string) => f.fecha(iso, "diaMes");
  return (
    <div data-testid="cliente-ritmo" className="mb-4">
      <FilasEje
        aria={t("restaurantes.clienteFicha.ritmo")}
        min={primero.ms - margen}
        max={ultimo.ms + margen}
        cortes={[{ valor: primero.ms, texto: dia(primero.p.createdAt) }, { valor: ultimo.ms, texto: dia(ultimo.p.createdAt) }]}
        filas={[
          {
            id: "ritmo",
            etiqueta: t("restaurantes.clienteFicha.ritmoPedidos", { n: conFecha.length }),
            texto: "",
            tramos: [],
            marcas: conFecha.map(({ p, ms }) => ({ valor: ms, tipo: NO_CUMPLIDO.has(p.status) ? ("hueco" as const) : ("punto" as const), etiqueta: `${dia(p.createdAt)}: ${ORDER_STATUS_LABELS[p.status as OrderStatus] ?? p.status.replace(/_/g, " ")}` })),
          },
        ]}
      />
      {conFecha.some(({ p }) => NO_CUMPLIDO.has(p.status)) && <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.clienteFicha.ritmoHueco")}</p>}
    </div>
  );
}

function PerfilForm({ ficha, ejecutar, api }: { readonly ficha: FichaCliente; readonly ejecutar: Ejecutar; readonly api: Api }) {
  const c = ficha.customer;
  const [nombre, setNombre] = useState(c.name ?? "");
  const [notas, setNotas] = useState(c.staffNotes ?? "");
  const [dia, setDia] = useState(c.fechaNacimientoDia === null ? "" : String(c.fechaNacimientoDia));
  const [mes, setMes] = useState(c.fechaNacimientoMes === null ? "" : String(c.fechaNacimientoMes));
  const ocupado = useContext(OcupadoContext);
  const t = useT(restaurantesClienteFicha);

  const guardar = (e: FormEvent) => {
    e.preventDefault();
    const tieneFecha = dia !== "" || mes !== "";
    return ejecutar(
      () =>
        actualizarPerfilCliente(fetch, api.apiBaseUrl, api.token, api.propertyId, api.customerId, {
          name: nombre.trim() === "" ? null : nombre.trim(),
          staffNotes: notas.trim() === "" ? null : notas.trim(),
          ...(tieneFecha || c.fechaNacimientoDia !== null ? { fechaNacimientoDia: dia === "" ? null : Number(dia), fechaNacimientoMes: mes === "" ? null : Number(mes) } : {}),
        }),
      t("restaurantes.clienteFicha.datosGuardados"),
    );
  };

  return (
    <Plegado titulo={t("restaurantes.clienteFicha.editarDatos")}>
      <form onSubmit={guardar} className="grid gap-3">
        <FormField label={t("restaurantes.clienteFicha.nombre")}>
          <Input value={nombre} maxLength={160} onChange={(e) => setNombre(e.target.value)} />
        </FormField>
        <div className="grid grid-cols-2 items-start gap-3">
          <FormField label={t("restaurantes.clienteFicha.cumpleDia")} hint={t("restaurantes.clienteFicha.cumpleAyuda")}>
            <Input inputMode="numeric" value={dia} maxLength={2} onChange={(e) => setDia(e.target.value.replace(/\D/g, ""))} />
          </FormField>
          <FormField label={t("restaurantes.clienteFicha.cumpleMes")}>
            <Selector value={mes} onChange={(e) => setMes(e.target.value)}>
              <option value="">—</option>
              {MESES.map((m, i) => (
                <option key={m} value={String(i + 1)}>
                  {t(m)}
                </option>
              ))}
            </Selector>
          </FormField>
        </div>
        <FormField label={t("restaurantes.clienteFicha.notasRestaurante")} hint={t("restaurantes.clienteFicha.notasAyuda")}>
          <Textarea value={notas} maxLength={1000} rows={3} onChange={(e) => setNotas(e.target.value)} />
        </FormField>
        <Button type="submit" size="sm" className="justify-self-start" disabled={ocupado}>
          {t("restaurantes.clienteFicha.guardarDatos")}
        </Button>
      </form>
    </Plegado>
  );
}

type Confirmar = ReturnType<typeof useConfirm>["confirmar"];

function Domicilios({ domicilios, ejecutar, api, confirmar }: { readonly domicilios: readonly DomicilioFicha[]; readonly ejecutar: Ejecutar; readonly api: Api; readonly confirmar: Confirmar }) {
  const [editando, setEditando] = useState<string | "nuevo" | null>(null);
  const actual = domicilios.find((d) => d.id === editando) ?? null;
  const [form, setForm] = useState({ address: "", label: "", access: "", maps: "", colonia: "" });
  const [errorForm, setErrorForm] = useState<string | null>(null);
  const ocupado = useContext(OcupadoContext);
  const sucursales = useContext(SucursalesContext);
  const t = useT(restaurantesClienteFicha);

  const abrir = (id: string | "nuevo", d: DomicilioFicha | null) => {
    setErrorForm(null);
    setForm({ address: d?.address ?? "", label: d?.label ?? "", access: d?.accessNotes ?? "", maps: d?.mapsUrl ?? "", colonia: d?.colonia ?? "" });
    setEditando(id);
  };

  const guardar = async (e: FormEvent) => {
    e.preventDefault();
    setErrorForm(null);
    // QA-restaurantes-R2-botones-04: el formulario solo se cierra si se guardo; si falla queda abierto con lo tecleado y el error a su lado.
    const guardado = await ejecutar(
      () =>
        guardarDomicilio(fetch, api.apiBaseUrl, api.token, api.propertyId, api.customerId, editando === "nuevo" ? null : editando, {
          address: form.address,
          label: form.label.trim() === "" ? null : form.label.trim(),
          access_notes: form.access.trim() === "" ? null : form.access.trim(),
          maps_url: form.maps.trim() === "" ? null : form.maps.trim(),
          colonia: form.colonia.trim() === "" ? null : form.colonia.trim(),
        }),
      t("restaurantes.clienteFicha.domicilioGuardado"),
      setErrorForm,
    );
    if (guardado) setEditando(null);
  };

  return (
    <Seccion
      titulo={t("restaurantes.clienteFicha.domicilios")}
      accion={
        <Button size="sm" variant="outline" onClick={() => abrir("nuevo", null)}>
          {t("restaurantes.clienteFicha.agregarDomicilio")}
        </Button>
      }
    >
      {domicilios.length === 0 && editando === null && <p className="m-0 text-ui text-muted-foreground">{t("restaurantes.clienteFicha.sinDomicilios")}</p>}
      <ul className="m-0 list-none p-0">
        {domicilios.map((d) => (
          <li key={d.id} className="sub text-ui">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-foreground">{d.label ?? t("restaurantes.clienteFicha.sinEtiqueta")}</span>
              {d.isDefault && <StatusBadge tone="info">{t("restaurantes.clienteFicha.principal")}</StatusBadge>}
              {d.branchSlug && <span className="text-muted-foreground">{sucursales.get(d.branchSlug) ?? t("restaurantes.clienteFicha.sucursalSlug", { slug: d.branchSlug })}</span>}
            </div>
            <p className="m-0 mt-1 text-foreground">{d.address}</p>
            {d.colonia && <p className="m-0 text-muted-foreground">{t("restaurantes.clienteFicha.coloniaValor", { colonia: d.colonia })}</p>}
            {d.accessNotes && <p className="m-0 text-muted-foreground">{t("restaurantes.clienteFicha.referenciasValor", { referencias: d.accessNotes })}</p>}
            {d.mapsUrl &&
              (esEnlaceDeMapa(d.mapsUrl) ? (
                <a href={d.mapsUrl} target="_blank" rel="noopener noreferrer" className="text-foreground underline">
                  {t("restaurantes.clienteFicha.verMapa")}
                </a>
              ) : (
                <p className="m-0 break-all text-muted-foreground">{d.mapsUrl}</p>
              ))}
            <p className="m-0 mt-1 text-muted-foreground">
              {t("restaurantes.clienteFicha.usado", { count: d.timesUsed })}
              {d.lastUsedAt ? t("restaurantes.clienteFicha.ultimoUso", { fecha: fechaHoraEsMx(d.lastUsedAt) }) : ""}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {!d.isDefault && (
                <Button size="sm" variant="outline" disabled={ocupado} onClick={() => ejecutar(() => guardarDomicilio(fetch, api.apiBaseUrl, api.token, api.propertyId, api.customerId, d.id, { is_default: true }), t("restaurantes.clienteFicha.principalActualizado"))}>
                  {t("restaurantes.clienteFicha.hacerPrincipal")}
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => abrir(d.id, d)}>
                {t("restaurantes.clienteFicha.editar")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={ocupado}
                onClick={async () => {
                  if (await confirmar({ titulo: t("restaurantes.clienteFicha.eliminarDomicilioTitulo"), descripcion: t("restaurantes.clienteFicha.eliminarDomicilioDesc"), tono: "danger", confirmar: t("restaurantes.clienteFicha.eliminar") })) {
                    await ejecutar(() => borrarDomicilio(fetch, api.apiBaseUrl, api.token, api.propertyId, api.customerId, d.id), t("restaurantes.clienteFicha.domicilioEliminado"));
                  }
                }}
              >
                {t("restaurantes.clienteFicha.eliminar")}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {editando !== null && (
        <form onSubmit={guardar} className="mt-3 grid gap-3 sub">
          <FormField label={t("restaurantes.clienteFicha.direccionCompleta")} required>
            <Input value={form.address} maxLength={1000} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </FormField>
          <div className="grid grid-cols-2 items-start gap-3">
            <FormField label={t("restaurantes.clienteFicha.etiqueta")} hint={t("restaurantes.clienteFicha.etiquetaAyuda")}>
              <Input value={form.label} maxLength={60} onChange={(e) => setForm({ ...form, label: e.target.value })} />
            </FormField>
            <FormField label={t("restaurantes.clienteFicha.colonia")}>
              <Input value={form.colonia} maxLength={120} onChange={(e) => setForm({ ...form, colonia: e.target.value })} />
            </FormField>
          </div>
          <FormField label={t("restaurantes.clienteFicha.referencias")}>
            <Input value={form.access} maxLength={300} onChange={(e) => setForm({ ...form, access: e.target.value })} />
          </FormField>
          <FormField label={t("restaurantes.clienteFicha.enlaceMapa")} hint={t("restaurantes.clienteFicha.enlaceMapaAyuda")}>
            <Input value={form.maps} maxLength={500} onChange={(e) => setForm({ ...form, maps: e.target.value })} />
          </FormField>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={ocupado || (form.address.trim() === "" && actual === null)}>
              {t("restaurantes.clienteFicha.guardarDomicilio")}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={ocupado} onClick={() => setEditando(null)}>
              {t("restaurantes.clienteFicha.cancelar")}
            </Button>
          </div>
          {errorForm && (
            <p role="alert" className="m-0 text-ui text-destructive">
              {errorForm}
            </p>
          )}
        </form>
      )}
    </Seccion>
  );
}

function Gustos({ gustos, ejecutar, api, confirmar }: { readonly gustos: readonly GustoFicha[]; readonly ejecutar: Ejecutar; readonly api: Api; readonly confirmar: Confirmar }) {
  const [kind, setKind] = useState<TipoGusto>("tortilla");
  const [value, setValue] = useState("");
  const ocupado = useContext(OcupadoContext);
  const t = useT(restaurantesClienteFicha);
  const agregar = async (e: FormEvent) => {
    e.preventDefault();
    // Solo se limpia el campo si el gusto se guardo: ante una falla se conserva lo tecleado para reintentar.
    const ok = await ejecutar(() => accionGusto(fetch, api.apiBaseUrl, api.token, api.propertyId, api.customerId, { accion: "agregar", kind, value: value.trim() }), t("restaurantes.clienteFicha.gustoAgregado"));
    if (ok) setValue("");
  };
  return (
    <Seccion titulo={t("restaurantes.clienteFicha.gustos")}>
      <p className="m-0 mb-2 text-ui text-muted-foreground">{t("restaurantes.clienteFicha.gustosAyuda")}</p>
      {gustos.length === 0 ? (
        <p className="m-0 text-ui text-muted-foreground">{t("restaurantes.clienteFicha.sinGustos")}</p>
      ) : (
        <ul className="m-0 grid list-none gap-2 p-0">
          {gustos.map((g) => (
            <li key={g.id} className="flex flex-wrap items-center gap-2 text-ui">
              <span className="text-muted-foreground">{ETIQUETA_TIPO_GUSTO[g.kind]}:</span>
              <span className={g.status === "descartada" ? "text-muted-foreground line-through" : "text-foreground"}>{g.value.replace(/_/g, " ")}</span>
              <span className="text-muted-foreground">
                {g.source === "staff" ? t("restaurantes.clienteFicha.anotadoRestaurante") : t("restaurantes.clienteFicha.gustoVeces", { count: g.timesSeen, fecha: fechaHoraEsMx(g.lastSeenAt) })}
              </span>
              <span className="ml-auto flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={ocupado}
                  onClick={() => ejecutar(() => accionGusto(fetch, api.apiBaseUrl, api.token, api.propertyId, api.customerId, { accion: g.status === "activa" ? "descartar" : "reactivar", prefId: g.id }), t(g.status === "activa" ? "restaurantes.clienteFicha.gustoDescartado" : "restaurantes.clienteFicha.gustoReactivado"))}
                >
                  {t(g.status === "activa" ? "restaurantes.clienteFicha.descartar" : "restaurantes.clienteFicha.reactivar")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={ocupado}
                  onClick={async () => {
                    if (await confirmar({ titulo: t("restaurantes.clienteFicha.eliminarGustoTitulo"), tono: "danger", confirmar: t("restaurantes.clienteFicha.eliminar") })) {
                      await ejecutar(() => accionGusto(fetch, api.apiBaseUrl, api.token, api.propertyId, api.customerId, { accion: "eliminar", prefId: g.id }), t("restaurantes.clienteFicha.gustoEliminado"));
                    }
                  }}
                >
                  {t("restaurantes.clienteFicha.eliminar")}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={agregar} className="mt-3 grid grid-cols-[auto_1fr_auto] items-end gap-2">
        <FormField label={t("restaurantes.clienteFicha.tipo")}>
          <Selector value={kind} onChange={(e) => setKind(e.target.value as TipoGusto)}>
            {TIPOS_GUSTO.map((tipo) => (
              <option key={tipo} value={tipo}>
                {ETIQUETA_TIPO_GUSTO[tipo]}
              </option>
            ))}
          </Selector>
        </FormField>
        <FormField label={t("restaurantes.clienteFicha.valor")}>
          <Input value={value} maxLength={120} onChange={(e) => setValue(e.target.value)} />
        </FormField>
        <Button type="submit" size="sm" disabled={ocupado || value.trim() === ""}>
          {t("restaurantes.clienteFicha.agregar")}
        </Button>
      </form>
    </Seccion>
  );
}

const ETIQUETA_FUENTE: Readonly<Record<string, Clave>> = {
  voice: "restaurantes.fuente.voice",
  whatsapp: "restaurantes.fuente.whatsapp",
  web: "restaurantes.fuente.web",
  admin: "restaurantes.fuente.admin",
};

function Pedidos({ pedidos, ejecutar, api }: { readonly pedidos: FichaCliente["orders"]; readonly ejecutar: Ejecutar; readonly api: Api }) {
  const ocupado = useContext(OcupadoContext);
  const t = useT(restaurantesClienteFicha, restaurantesComun);
  return (
    <Seccion titulo={t("restaurantes.clienteFicha.historialPedidos")}>
      {pedidos.length === 0 ? (
        <p className="m-0 text-ui text-muted-foreground">{t("restaurantes.clienteFicha.sinPedidosRegistrados")}</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {pedidos.map((p) => (
            <li key={p.id} className="sub text-ui">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-foreground">{p.orderNumber === null ? t("restaurantes.clienteFicha.pedido") : t("restaurantes.clienteFicha.pedidoNum", { n: p.orderNumber })}</span>
                <StatusBadge tone={statusTone(ORDER_STATUS_TONES, p.status)}>{ORDER_STATUS_LABELS[p.status as OrderStatus] ?? p.status.replace(/_/g, " ")}</StatusBadge>
                {p.pedidoFalso && <StatusBadge tone="danger">{t("restaurantes.clienteFicha.marcadoFalso")}</StatusBadge>}
                <span className="ml-auto text-foreground">${formatMoney(p.total)}</span>
              </div>
              <p className="m-0 mt-1 text-muted-foreground">
                {fechaHoraEsMx(p.createdAt)} · {p.branch ?? t("restaurantes.clienteFicha.sinSucursal")} · {ETIQUETA_FUENTE[p.source] ? t(ETIQUETA_FUENTE[p.source]!) : p.source}
              </p>
              {p.items.length > 0 && <p className="m-0 text-foreground">{p.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")}</p>}
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                disabled={ocupado}
                onClick={() => ejecutar(() => marcarPedidoFalso(fetch, api.apiBaseUrl, api.token, api.propertyId, api.customerId, p.id, !p.pedidoFalso), t(p.pedidoFalso ? "restaurantes.clienteFicha.marcaQuitada" : "restaurantes.clienteFicha.marcadoFalsoOk"))}
              >
                {t(p.pedidoFalso ? "restaurantes.clienteFicha.quitarFalso" : "restaurantes.clienteFicha.marcarFalso")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Seccion>
  );
}

function Politica({ puedeAdministrar, api }: { readonly puedeAdministrar: boolean; readonly api: Api }) {
  const [politica, setPolitica] = useState<PoliticaReincidencia | null>(null);
  const [umbral, setUmbral] = useState("2");
  const [ventana, setVentana] = useState("90");
  const [estado, setEstado] = useState<{ tono: "success" | "danger"; texto: string } | null>(null);
  const t = useT(restaurantesClienteFicha);

  useEffect(() => {
    let cancelado = false;
    fetchPoliticaReincidencia(fetch, api.apiBaseUrl, api.token, api.propertyId)
      .then((p) => {
        if (cancelado) return;
        setPolitica(p);
        setUmbral(String(p.umbralNoRecogidos));
        setVentana(String(p.ventanaDias));
      })
      .catch((err: unknown) => !cancelado && setEstado({ tono: "danger", texto: mensajeDeError(err, t("restaurantes.clienteFicha.politicaErrorCargar")) }));
    return () => {
      cancelado = true;
    };
  }, [api.apiBaseUrl, api.token, api.propertyId]);

  const guardar = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const nueva = await guardarPoliticaReincidencia(fetch, api.apiBaseUrl, api.token, api.propertyId, { umbralNoRecogidos: Number(umbral), ventanaDias: Number(ventana) });
      setPolitica(nueva);
      setEstado({ tono: "success", texto: t("restaurantes.clienteFicha.politicaGuardada") });
    } catch (err) {
      setEstado({ tono: "danger", texto: mensajeDeError(err, t("restaurantes.clienteFicha.politicaErrorGuardar")) });
    }
  };

  return (
    <Plegado titulo={t("restaurantes.clienteFicha.politica")}>
      <p className="m-0 mb-2 text-ui text-muted-foreground">
        {politica === null
          ? t("restaurantes.clienteFicha.politicaCargando")
          : politica.umbralNoRecogidos === 0
            ? t("restaurantes.clienteFicha.politicaApagada")
            : t("restaurantes.clienteFicha.politicaActiva", { umbral: politica.umbralNoRecogidos, dias: politica.ventanaDias })}
      </p>
      {puedeAdministrar && politica && (
        <form onSubmit={guardar} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
          <FormField label={t("restaurantes.clienteFicha.umbral")}>
            <Input inputMode="numeric" value={umbral} maxLength={2} onChange={(e) => setUmbral(e.target.value.replace(/\D/g, ""))} />
          </FormField>
          <FormField label={t("restaurantes.clienteFicha.ventana")}>
            <Input inputMode="numeric" value={ventana} maxLength={3} onChange={(e) => setVentana(e.target.value.replace(/\D/g, ""))} />
          </FormField>
          <Button type="submit" size="sm" disabled={umbral === "" || ventana === ""}>
            {t("restaurantes.clienteFicha.guardar")}
          </Button>
        </form>
      )}
      {estado && (
        <p role={estado.tono === "danger" ? "alert" : "status"} className={`m-0 mt-2 text-ui ${estado.tono === "danger" ? "text-destructive" : "text-success"}`}>
          {estado.texto}
        </p>
      )}
    </Plegado>
  );
}

function Arco({ api, ejecutar, confirmar, onBorrado }: { readonly api: Api; readonly ejecutar: Ejecutar; readonly confirmar: Confirmar; readonly onBorrado: () => void }) {
  const ocupado = useContext(OcupadoContext);
  const t = useT(restaurantesClienteFicha);
  const exportar = () =>
    ejecutar(async () => {
      const datos = await exportarDatosCliente(fetch, api.apiBaseUrl, api.token, api.propertyId, api.customerId);
      const blob = new Blob([JSON.stringify(datos, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const enlace = document.createElement("a");
      enlace.href = url;
      enlace.download = `datos-del-cliente-${api.customerId}.json`;
      enlace.click();
      URL.revokeObjectURL(url);
    }, t("restaurantes.clienteFicha.exportacionLista"));

  const borrar = async () => {
    const ok = await confirmar({
      titulo: t("restaurantes.clienteFicha.borrarTitulo"),
      descripcion: t("restaurantes.clienteFicha.borrarDesc"),
      tono: "danger",
      confirmar: t("restaurantes.clienteFicha.borrarConfirmar"),
    });
    if (ok && (await ejecutar(() => borrarMemoriaCliente(fetch, api.apiBaseUrl, api.token, api.propertyId, api.customerId), t("restaurantes.clienteFicha.memoriaBorrada")))) onBorrado();
  };

  return (
    <Plegado titulo={t("restaurantes.clienteFicha.arco")}>
      <p className="m-0 mb-2 text-ui text-muted-foreground">{t("restaurantes.clienteFicha.arcoAyuda")}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={ocupado} onClick={exportar}>
          {t("restaurantes.clienteFicha.exportarDatos")}
        </Button>
        <Button size="sm" variant="outline" disabled={ocupado} onClick={borrar}>
          {t("restaurantes.clienteFicha.borrarMemoria")}

        </Button>
      </div>
    </Plegado>
  );
}
