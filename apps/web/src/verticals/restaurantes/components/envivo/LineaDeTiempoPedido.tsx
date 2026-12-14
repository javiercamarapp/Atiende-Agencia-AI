// Recorrido de un pedido (rediseño estilo Skipper, 14-dic-2026): hoja lateral con los momentos reales (recibido, listo, salió,
// entregado, estimado) y cada cambio de estado con quién lo hizo, de `/admin/mapas/pedidos/:id/linea-de-tiempo`. Sin la 112: aviso
// honesto. Pedido ajeno o fuera de alcance: el error del servidor (404/403) tal cual, sin inventar datos.
import { useEffect, useState } from "react";
import { CargandoLogo, EstadoError, EstadoVacio, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, useT } from "@atiende/ui";
import { useFormatos } from "@atiende/ui/i18n/formato";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";
import { fetchLineaDeTiempo, type LineaDeTiempo } from "../../mapas-client.ts";
import { etiquetaEstado } from "../../lib/en-vivo-presentacion.ts";

interface Props {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  /** Pedido abierto en la hoja; null = cerrada. */
  readonly orderId: string | null;
  readonly onCerrar: () => void;
}

type Estado = { readonly fase: "cargando" } | { readonly fase: "no_disponible" } | { readonly fase: "error"; readonly mensaje: string } | { readonly fase: "ok"; readonly linea: LineaDeTiempo };

export function LineaDeTiempoPedido({ apiBaseUrl, token, propertyId, orderId, onCerrar }: Props) {
  const t = useT(restaurantesEnVivo);
  const f = useFormatos();
  const [estado, setEstado] = useState<Estado>({ fase: "cargando" });
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    if (!orderId) return undefined;
    const control = new AbortController();
    setEstado({ fase: "cargando" });
    fetchLineaDeTiempo(fetch, apiBaseUrl, token, propertyId, orderId, control.signal)
      .then((r) => {
        if (!control.signal.aborted) setEstado(r.estado === "ok" ? { fase: "ok", linea: r.datos } : { fase: "no_disponible" });
      })
      .catch((err: unknown) => {
        if (!control.signal.aborted) setEstado({ fase: "error", mensaje: err instanceof Error ? err.message : String(err) });
      });
    return () => control.abort();
  }, [apiBaseUrl, token, propertyId, orderId, intento]);

  const linea = estado.fase === "ok" ? estado.linea : null;
  const hitos = linea
    ? ([
        ["creado", linea.createdAt],
        ["listo", linea.listoAt],
        ["salio", linea.salioAt],
        ["entregado", linea.deliveredAt],
        ["estimado", linea.estimatedDeliveryAt],
      ] as const).filter((h): h is readonly [typeof h[0], string] => h[1] !== null)
    : [];

  return (
    <Sheet open={orderId !== null} onOpenChange={(abierto) => !abierto && onCerrar()}>
      <SheetContent side="right" data-testid="linea-de-tiempo">
        <SheetHeader>
          <SheetTitle>{linea ? t("restaurantes.enVivo.linea.titulo", { numero: linea.numero }) : t("restaurantes.enVivo.linea.tituloCorto")}</SheetTitle>
          {linea ? (
            <SheetDescription>
              {[etiquetaEstado(linea.estado), linea.repartidor ? t("restaurantes.enVivo.linea.repartidor", { nombre: linea.repartidor.nombre ?? t("restaurantes.enVivo.rep.sinNombre") }) : null].filter(Boolean).join(" · ")}
            </SheetDescription>
          ) : null}
        </SheetHeader>
        <div className="mt-4 flex flex-col gap-5">
          {estado.fase === "cargando" ? <CargandoLogo tamano="panel" etiqueta={t("restaurantes.enVivo.linea.cargando")} /> : null}
          {estado.fase === "no_disponible" ? <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.enVivo.linea.noDisponible")} /> : null}
          {estado.fase === "error" ? <EstadoError compacto titulo={t("restaurantes.enVivo.linea.error")} mensaje={estado.mensaje} onReintentar={() => setIntento((n) => n + 1)} /> : null}
          {linea ? (
            <>
              <section aria-label={t("restaurantes.enVivo.linea.hitos")} className="flex flex-col gap-2">
                <h3 className="m-0 text-sm font-semibold text-foreground">{t("restaurantes.enVivo.linea.hitos")}</h3>
                <ol className="ds3-linea-tiempo ds3-escalon">
                  {hitos.map(([clave, at]) => (
                    <li key={clave}>
                      <b>{t(`restaurantes.enVivo.linea.${clave}`)}</b>
                      <time dateTime={at}>{f.hora(at)}</time>
                    </li>
                  ))}
                </ol>
              </section>
              <section aria-label={t("restaurantes.enVivo.linea.eventos")} className="flex flex-col gap-2">
                <h3 className="m-0 text-sm font-semibold text-foreground">{t("restaurantes.enVivo.linea.eventos")}</h3>
                {linea.eventos.length === 0 ? (
                  <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.enVivo.linea.sinEventos")} />
                ) : (
                  <ol className="ds3-linea-tiempo">
                    {linea.eventos.map((e, i) => (
                      <li key={`${e.at}-${i}`}>
                        <b>{etiquetaEstado(e.a)}</b>
                        <time dateTime={e.at}>{f.hora(e.at)}</time>
                        <small>{[["staff", "agente", "pos", "sistema"].includes(e.actor) ? t(`restaurantes.enVivo.linea.actor.${e.actor}` as "restaurantes.enVivo.linea.actor.staff") : e.actor, e.actorNombre, e.motivo].filter(Boolean).join(" · ")}</small>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
