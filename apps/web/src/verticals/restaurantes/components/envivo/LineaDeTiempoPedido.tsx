// Recorrido de un pedido (rediseño estilo Skipper, 14-dic-2026): hoja lateral con los momentos reales (recibido, listo, salió,
// entregado, estimado) y cada cambio de estado con quién lo hizo, de `/admin/mapas/pedidos/:id/linea-de-tiempo`. Sin la 112: aviso
// honesto. Pedido ajeno o fuera de alcance: el error del servidor (404/403) tal cual, sin inventar datos.
import { useEffect, useMemo, useState } from "react";
import { CargandoLogo, EstadoError, EstadoVacio, Plegado, RielPedido, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, useT } from "@atiende/ui";
import { useFormatos } from "@atiende/ui/i18n/formato";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";
import { restaurantesSeguimiento } from "@atiende/ui/i18n/restaurantes/seguimiento";
import { fetchLineaDeTiempo, type EnVivo, type LineaDeTiempo } from "../../mapas-client.ts";
import { etiquetaEstado } from "../../lib/en-vivo-presentacion.ts";
import { MapaDeEntrega, repartidorDelPedido, type TextosEntrega } from "../pedidos/MapaEntrega.tsx";
import { textoGps } from "./TarjetaRepartidor.tsx";
import { hitosDePedido } from "../pedidos/riel.ts";

interface Props {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  /** Pedido abierto en la hoja; null = cerrada. */
  readonly orderId: string | null;
  /** La operación que ya sondea la página: de ahí sale por dónde va el repartidor, sin otra consulta. */
  readonly vivo?: EnVivo | null;
  readonly nombreSucursal?: string;
  readonly ahora?: number;
  readonly onCerrar: () => void;
}

type Estado = { readonly fase: "cargando" } | { readonly fase: "no_disponible" } | { readonly fase: "error"; readonly mensaje: string } | { readonly fase: "ok"; readonly linea: LineaDeTiempo };

export function LineaDeTiempoPedido({ apiBaseUrl, token, propertyId, orderId, vivo = null, nombreSucursal, ahora = 0, onCerrar }: Props) {
  const t = useT(restaurantesEnVivo, restaurantesSeguimiento);
  const f = useFormatos();
  const [estado, setEstado] = useState<Estado>({ fase: "cargando" });
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    if (!orderId) return undefined;
    const control = new AbortController();
    setEstado({ fase: "cargando" });
    fetchLineaDeTiempo(fetch, apiBaseUrl, token, propertyId, orderId, control.signal, true)
      .then((r) => {
        if (!control.signal.aborted) setEstado(r.estado === "ok" ? { fase: "ok", linea: r.datos } : { fase: "no_disponible" });
      })
      .catch((err: unknown) => {
        if (!control.signal.aborted) setEstado({ fase: "error", mensaje: err instanceof Error ? err.message : String(err) });
      });
    return () => control.abort();
  }, [apiBaseUrl, token, propertyId, orderId, intento]);

  const linea = estado.fase === "ok" ? estado.linea : null;
  // La entrega estimada va hueca, y solo mientras no hay entrega: antes salía al final como si ya se hubiera cumplido.
  const hitos = linea ? hitosDePedido({ ...linea, status: linea.estado }, (iso) => f.hora(iso), etiquetaEstado) : [];

  const repartidor = linea && linea.estado === "en_camino" && linea.repartidor && vivo ? repartidorDelPedido(vivo, linea.orderId, linea.repartidor.userId) : null;
  const textos: TextosEntrega = useMemo(
    () => ({
      sucursal: nombreSucursal ?? t("restaurantes.enVivo.ley.sucursal"),
      cliente: linea ? t("restaurantes.enVivo.pedido", { numero: String(linea.numero) }) : "",
      repartidor: linea?.repartidor?.nombre ?? t("restaurantes.enVivo.rep.sinNombre"),
      aproximado: t("restaurantes.enVivo.ley.aproximado"),
    }),
    [nombreSucursal, linea, t],
  );

  return (
    <Sheet open={orderId !== null} onOpenChange={(abierto) => !abierto && onCerrar()}>
      <SheetContent side="right" data-testid="linea-de-tiempo">
        <SheetHeader>
          <SheetTitle>{linea ? t("restaurantes.enVivo.linea.titulo", { numero: String(linea.numero) }) : t("restaurantes.enVivo.linea.tituloCorto")}</SheetTitle>
          {linea ? (
            <SheetDescription>
              {[linea.demostracion ? t("restaurantes.seguimiento.demostracion") : null, etiquetaEstado(linea.estado), linea.repartidor ? t("restaurantes.enVivo.linea.repartidor", { nombre: linea.repartidor.nombre ?? t("restaurantes.enVivo.rep.sinNombre") }) : null].filter(Boolean).join(" · ")}
            </SheetDescription>
          ) : null}
        </SheetHeader>
        <div className="mt-4 flex flex-col gap-5">
          {estado.fase === "cargando" ? <CargandoLogo tamano="panel" etiqueta={t("restaurantes.enVivo.linea.cargando")} /> : null}
          {estado.fase === "no_disponible" ? <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.enVivo.linea.noDisponible")} /> : null}
          {estado.fase === "error" ? <EstadoError compacto titulo={t("restaurantes.enVivo.linea.error")} mensaje={estado.mensaje} onReintentar={() => setIntento((n) => n + 1)} /> : null}
          {linea ? (
            <>
              {linea.destino ? (
                <section className="flex flex-col gap-2">
                  <MapaDeEntrega key={linea.orderId} linea={linea} orderId={linea.orderId} vivo={vivo} repartidor={repartidor} textos={textos} ahora={ahora} />
                  {repartidor ? <p className="m-0 text-xs text-muted-foreground">{textoGps(t as (clave: string, p?: Record<string, string | number>) => string, repartidor)}</p> : null}
                </section>
              ) : null}
              <section aria-label={t("restaurantes.enVivo.linea.hitos")} className="flex flex-col gap-2">
                <h3 className="sec-t">{t("restaurantes.enVivo.linea.hitos")}</h3>
                <RielPedido orientacion="vertical" hitos={hitos} aria={t("restaurantes.enVivo.linea.hitos")} />
              </section>
              <Plegado titulo={t("restaurantes.enVivo.linea.eventos")} cuenta={linea.eventos.length}>
                {linea.eventos.length === 0 ? (
                  <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.enVivo.linea.sinEventos")} />
                ) : (
                  <ol className="at-linea-tiempo">
                    {linea.eventos.map((e, i) => (
                      <li key={`${e.at}-${i}`}>
                        <b>{etiquetaEstado(e.a)}</b>
                        <time dateTime={e.at}>{f.hora(e.at)}</time>
                        <small>{[["staff", "agente", "pos", "sistema"].includes(e.actor) ? t(`restaurantes.enVivo.linea.actor.${e.actor}` as "restaurantes.enVivo.linea.actor.staff") : e.actor, e.actorNombre, e.motivo].filter(Boolean).join(" · ")}</small>
                      </li>
                    ))}
                  </ol>
                )}
              </Plegado>
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
