// Reparto fase 1 en el detalle del pedido: «Copiar mensaje para el grupo de repartidores» (sin WhatsApp al grupo: el equipo lo pega a mano) y UN
// repartidor externo por pedido (de la lista de la cuenta o capturado). Datos: GET/POST/DELETE .../admin/reparto/pedidos/:orderId (migracion 119).
// La base decide permisos, candado y ventana de desempate (409 pasada la ventana) y si el mensaje lleva nombre y direccion. Sin la 119: aviso honesto.
import { useEffect, useState } from "react";
import { Bike } from "lucide-react";
import { ClipboardCopy } from "@atiende/ui/iconos";
import { Button, EstadoError, EstadoVacio, Input, Label, RegionCargando, Selector, cn, notify, useT } from "@atiende/ui";
import { restaurantesReparto } from "@atiende/ui/i18n/restaurantes/reparto";
import { horaEsMx } from "../../../../lib/formato-fecha.ts";
import {
  asignarRepartidorExterno,
  fetchRepartidoresExternos,
  fetchRepartoPedido,
  liberarRepartidorExterno,
  RepartoError,
  type RepartidorExterno,
  type RepartoPedido,
} from "../../lib/reparto-client.ts";

export interface RepartoExternoProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  readonly orderId: string;
  /** Reloj inyectable (pruebas). */
  readonly ahora?: () => number;
}

type Estado = { readonly fase: "cargando" } | { readonly fase: "error"; readonly mensaje: string } | { readonly fase: "no_disponible" } | { readonly fase: "ok"; readonly reparto: RepartoPedido };

const OTRO = "otro";

export function RepartoExterno({ apiBaseUrl, token, propertyId, orderId, ahora = Date.now }: RepartoExternoProps) {
  const t = useT(restaurantesReparto);
  const [estado, setEstado] = useState<Estado>({ fase: "cargando" });
  const [lista, setLista] = useState<readonly RepartidorExterno[]>([]);
  const [eleccion, setEleccion] = useState<string>(OTRO);
  const [nombre, setNombre] = useState("");
  const [telefono, setTelefono] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [vuelta, setVuelta] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setEstado({ fase: "cargando" });
    Promise.all([fetchRepartoPedido(fetch, apiBaseUrl, token, propertyId, orderId, ctrl.signal), fetchRepartidoresExternos(fetch, apiBaseUrl, token, propertyId, ctrl.signal).catch(() => null)])
      .then(([r, l]) => {
        if (ctrl.signal.aborted) return;
        if (r.estado === "no_disponible") {
          setEstado({ fase: "no_disponible" });
          return;
        }
        const activos = l && l.estado === "ok" ? l.datos.filter((x) => x.activo) : [];
        setLista(activos);
        // Una recarga tras un error no cambia de persona: se conserva lo elegido (o lo que se estaba capturando en «Otro»).
        setEleccion((e) => ((e === OTRO && nombre !== "") || activos.some((a) => a.id === e) ? e : (activos[0]?.id ?? OTRO)));
        setEstado({ fase: "ok", reparto: r.datos });
      })
      .catch((err: unknown) => {
        if (!ctrl.signal.aborted) setEstado({ fase: "error", mensaje: err instanceof Error ? err.message : String(err) });
      });
    return () => ctrl.abort();
  }, [apiBaseUrl, token, propertyId, orderId, vuelta]);

  if (estado.fase === "cargando") return <RegionCargando etiqueta={t("restaurantes.reparto.titulo")} className="flex justify-center py-6" />;
  if (estado.fase === "error") return <EstadoError titulo={t("restaurantes.reparto.error")} mensaje={estado.mensaje} onReintentar={() => setVuelta((n) => n + 1)} />;
  if (estado.fase === "no_disponible") return <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.reparto.noDisponible")} />;

  const { reparto } = estado;
  const asignacion = reparto.asignacion;
  const enVentana = asignacion !== null && Date.parse(asignacion.desempateHasta) > ahora();
  const puedeAsignar = reparto.admiteRepartidor && (asignacion === null || enVentana);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(reparto.mensaje);
      notify.success(t("restaurantes.reparto.copiado"));
    } catch {
      notify.error(t("restaurantes.reparto.noCopio"));
    }
  }

  async function asignar() {
    setEnviando(true);
    try {
      const r = await asignarRepartidorExterno(fetch, apiBaseUrl, token, propertyId, orderId, eleccion === OTRO ? { nombre, telefono } : { repartidorExternoId: eleccion });
      notify.success(t(r.resultado === "reasignado" ? "restaurantes.reparto.reasignadoOk" : "restaurantes.reparto.asignadoOk"));
      setNombre("");
      setTelefono("");
      setVuelta((n) => n + 1);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err));
      // Solo un conflicto (alguien mas lo asigno o paso la ventana) cambia lo que hay que ver.
      if (err instanceof RepartoError && err.status === 409) setVuelta((n) => n + 1);
    } finally {
      setEnviando(false);
    }
  }

  async function liberar() {
    setEnviando(true);
    try {
      await liberarRepartidorExterno(fetch, apiBaseUrl, token, propertyId, orderId);
      notify.success(t("restaurantes.reparto.liberado"));
      setVuelta((n) => n + 1);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section aria-label={t("restaurantes.reparto.titulo")} className="space-y-3 card p-[18px]" data-testid="reparto-externo">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 flex items-center gap-2 sec-t">
          <Bike className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          {t("restaurantes.reparto.titulo")}
        </h3>
        <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => void copiar()} data-testid="reparto-copiar">
          <ClipboardCopy className="h-4 w-4" aria-hidden="true" />
          {t("restaurantes.reparto.copiar")}
        </Button>
      </div>
      <pre className="m-0 whitespace-pre-wrap rounded-xl border border-border bg-muted/40 p-3 text-sm text-foreground" data-testid="reparto-mensaje">
        {reparto.mensaje}
      </pre>
      <p className="m-0 text-xs text-muted-foreground">{t(reparto.datosCompletos ? "restaurantes.reparto.datosCompletos" : "restaurantes.reparto.soloColonia")}</p>

      {asignacion ? (
        <div className="flex flex-wrap items-center justify-between gap-2 sub" data-testid="reparto-asignacion">
          <div className="min-w-0">
            <p className="m-0 text-sm font-semibold text-foreground">{t("restaurantes.reparto.asignado", { nombre: asignacion.nombre })}</p>
            <p className="m-0 text-xs text-muted-foreground">
              {t("restaurantes.reparto.telefono", { telefono: asignacion.telefono })} · {enVentana ? t("restaurantes.reparto.ventana", { hora: horaEsMx(asignacion.desempateHasta) }) : t("restaurantes.reparto.bloqueado")}
            </p>
          </div>
          <Button type="button" size="sm" variant="outline" disabled={enviando} onClick={() => void liberar()} data-testid="reparto-liberar">
            {t("restaurantes.reparto.liberar")}
          </Button>
        </div>
      ) : null}

      {!reparto.admiteRepartidor ? (
        <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.reparto.noAdmite")} />
      ) : puedeAsignar ? (
        <form
          className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            void asignar();
          }}
        >
          <div className={cn("grid grid-cols-1 gap-2", eleccion === OTRO && "sm:grid-cols-3 min-[1181px]:grid-cols-1")}>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`reparto-eleccion-${orderId}`}>{t("restaurantes.reparto.elegir")}</Label>
              <Selector id={`reparto-eleccion-${orderId}`} value={eleccion} onValueChange={setEleccion} data-testid="reparto-eleccion">
                {lista.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.proveedor ? `${r.nombre} · ${r.proveedor}` : r.nombre}
                  </option>
                ))}
                <option value={OTRO}>{t("restaurantes.reparto.otro")}</option>
              </Selector>
            </div>
            {eleccion === OTRO ? (
              <>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`reparto-nombre-${orderId}`}>{t("restaurantes.reparto.nombre")}</Label>
                  <Input id={`reparto-nombre-${orderId}`} value={nombre} maxLength={80} required onChange={(e) => setNombre(e.target.value)} data-testid="reparto-nombre" />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`reparto-telefono-${orderId}`}>{t("restaurantes.reparto.telefonoCampo")}</Label>
                  <Input id={`reparto-telefono-${orderId}`} value={telefono} inputMode="tel" maxLength={20} required onChange={(e) => setTelefono(e.target.value)} data-testid="reparto-telefono" />
                </div>
              </>
            ) : null}
          </div>
          <Button type="submit" disabled={enviando} data-testid="reparto-asignar">
            {t(asignacion ? "restaurantes.reparto.cambiar" : "restaurantes.reparto.asignar")}
          </Button>
        </form>
      ) : null}
    </section>
  );
}
