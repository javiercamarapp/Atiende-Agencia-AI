// Lo que se necesita saber de un repartidor de un vistazo: qué lleva y en qué orden, cuánto le falta y a qué hora llega. La misma información en la
// tarjeta del mapa, en la lista y en la pantalla de cocina (nunca solo en el mapa). La hora estimada lo dice; la prometida, también.
import { useEffect, useState } from "react";
import { AlertTriangle, LocateFixed, Route } from "@atiende/ui/iconos";
import { Button, cn, useT } from "@atiende/ui";
import { useFormatos } from "@atiende/ui/i18n/formato";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";
import { restaurantesSeguimiento } from "@atiende/ui/i18n/restaurantes/seguimiento";
import type { EnVivo, RepartidorVivo } from "../../mapas-client.ts";
import { textoDistancia, type Avance, type Entrega } from "../../lib/reparto-vivo.ts";
import { textoAntiguedad } from "../../lib/en-vivo-presentacion.ts";

type T = (clave: string, params?: Record<string, string | number>) => string;

export function textoGps(t: T, r: RepartidorVivo): string {
  // No hay GPS detrás: decir «GPS hace 3 s» sería mentir.
  if (r.demostracion) return t("restaurantes.seguimiento.demostracion");
  return r.estadoUbicacion === "sin_ubicacion" || !r.ubicacion
    ? t("restaurantes.enVivo.rep.sinUbicacion")
    : t(r.estadoUbicacion === "reciente" ? "restaurantes.enVivo.rep.reciente" : "restaurantes.enVivo.rep.desactualizada", { tiempo: textoAntiguedad(r.ubicacion.antiguedadS) });
}

/** Ya pasó la hora prometida, o al paso que va no llega a ella. */
const tarde = (e: Avance, ahora: number) => e.prometidaMs !== null && (e.prometidaMs < ahora || (e.llegada?.tipo === "estimada" && e.llegada.atMs > e.prometidaMs));

/** «1.2 km por calle · Llega 11:08 p.m. (estimado)». */
export function ResumenEntrega({ entrega: e, ahora, conPor = false }: { readonly entrega: Avance; readonly ahora: number; readonly conPor?: boolean }) {
  const t = useT(restaurantesEnVivo, restaurantesSeguimiento);
  const f = useFormatos();
  const demorado = tarde(e, ahora);
  const distancia = e.metros === null ? null : textoDistancia(e.metros, f.numero);
  // El punto va delante de cada dato y la caja lo recorta cuando el dato queda al principio de un renglón: nunca se ve un punto suelto.
  const dato = "relative pl-3 before:absolute before:left-1 before:content-['·']";
  return (
    <span className="inline-block max-w-full overflow-hidden align-bottom tabular-nums">
      <span className="-ml-3 flex flex-wrap items-center">
        {distancia ? <span className={dato}>{conPor || !e.porCalle ? t(e.porCalle ? "restaurantes.enVivo.distancia.calle" : "restaurantes.enVivo.distancia.recta", { distancia }) : distancia}</span> : null}
        {e.llegada ? (
          <span className={cn(dato, demorado && "inline-flex items-center gap-1 font-semibold text-destructive")}>
            {demorado ? <AlertTriangle className="size-3.5" aria-label={t("restaurantes.enVivo.demorado")} /> : null}
            {t(e.llegada.tipo === "estimada" ? "restaurantes.enVivo.llegada.estimada" : "restaurantes.enVivo.llegada.prometida", { hora: f.hora(e.llegada.atMs) })}
          </span>
        ) : null}
      </span>
    </span>
  );
}

interface Props {
  readonly repartidor: RepartidorVivo;
  readonly entregas: readonly Entrega[];
  readonly ahora: number;
  readonly siguiendo: boolean;
  readonly onSeguir: () => void;
  readonly onRecorrido: (orderId: string) => void;
}

export function TarjetaRepartidor({ repartidor: r, entregas, ahora, siguiendo, onSeguir, onRecorrido }: Props) {
  const t = useT(restaurantesEnVivo, restaurantesSeguimiento);
  const estimada = entregas.some((e) => e.llegada?.tipo === "estimada");
  return (
    <div data-testid="tarjeta-repartidor">
      <h4>{r.nombre ?? t("restaurantes.enVivo.rep.sinNombre")}</h4>
      <p>
        {t("restaurantes.enVivo.rep.pedidos", { count: r.pedidosAbiertos })} · {textoGps(t as T, r)}
      </p>
      {entregas.length > 0 ? (
        <ol className="m-0 mt-2 flex list-none flex-col gap-1 p-0" aria-label={t("restaurantes.enVivo.tarjeta.orden")}>
          {entregas.map((e, i) => (
            <li key={e.pedido.id} className="flex items-center gap-2.5">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-bold text-primary-ink" aria-hidden="true">{i + 1}</span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-semibold text-foreground">{[t("restaurantes.enVivo.pedido", { numero: String(e.pedido.numero) }), e.pedido.cliente].filter(Boolean).join(" · ")}</span>
                <span className="text-xs text-muted-foreground">
                  {e.metros === null && e.llegada === null ? t(e.pedido.destino ? "restaurantes.enVivo.llegada.sinDato" : "restaurantes.enVivo.sinDestino") : <ResumenEntrega entrega={e} ahora={ahora} conPor />}
                </span>
              </span>
              <Button type="button" size="sm" variant="ghost" className="shrink-0" aria-label={t("restaurantes.enVivo.verRecorridoDe", { numero: String(e.pedido.numero) })} onClick={() => onRecorrido(e.pedido.id)}>
                <Route className="size-4" aria-hidden="true" />
                {t("restaurantes.enVivo.verRecorrido")}
              </Button>
            </li>
          ))}
        </ol>
      ) : null}
      {estimada ? <p className="mt-2">{t("restaurantes.enVivo.llegada.explica")}</p> : null}
      {r.ubicacion ? (
        <div className="at-mapa-ficha-acciones">
          <Button type="button" size="sm" variant={siguiendo ? "outline" : "solid"} aria-pressed={siguiendo} onClick={onSeguir}>
            <LocateFixed className="size-4" aria-hidden="true" />
            {t(siguiendo ? "restaurantes.enVivo.dejarDeSeguir" : "restaurantes.enVivo.seguir")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Al lado del mapa en pantalla completa: se lee desde la línea de cocina. */
export function PanelCocina({ datos, repartos, ahora }: { readonly datos: EnVivo; readonly repartos: readonly { readonly repartidor: RepartidorVivo; readonly entregas: readonly Entrega[] }[]; readonly ahora: number }) {
  const t = useT(restaurantesEnVivo, restaurantesSeguimiento);
  const f = useFormatos();
  const [hora, setHora] = useState(() => Date.now());
  useEffect(() => {
    const reloj = window.setInterval(() => setHora(Date.now()), 5_000);
    return () => window.clearInterval(reloj);
  }, []);
  const enCalle = repartos.filter((x) => x.entregas.length > 0);
  const listos = datos.pedidos.filter((p) => p.estado === "listo_para_recoger" && p.canal !== "recoger").length;
  const problema = datos.pedidos.filter((p) => p.estado === "problema").length;
  return (
    <div className="flex flex-col gap-5" data-testid="panel-cocina">
      <p className="m-0 text-5xl font-bold tabular-nums text-foreground">{f.hora(hora)}</p>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-lg text-muted-foreground">
        <span><b className="text-2xl tabular-nums text-foreground">{datos.pedidos.filter((p) => p.estado === "en_camino").length}</b> {t("restaurantes.enVivo.cocina.enCamino")}</span>
        <span><b className="text-2xl tabular-nums text-foreground">{listos}</b> {t("restaurantes.enVivo.cocina.listos")}</span>
        {problema > 0 ? <span className="font-semibold text-destructive"><b className="text-2xl tabular-nums">{problema}</b> {t("restaurantes.enVivo.cocina.problema")}</span> : null}
      </div>
      {enCalle.length === 0 ? (
        <p className="m-0 text-lg text-muted-foreground">{t("restaurantes.enVivo.cocina.nadie")}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-4 p-0">
          {enCalle.map(({ repartidor: r, entregas }) => (
            <li key={r.userId} className="flex flex-col gap-1 border-t border-border pt-4">
              <span className="text-xl font-bold text-foreground">{r.nombre ?? t("restaurantes.enVivo.rep.sinNombre")}</span>
              {entregas.map((e) => (
                <span key={e.pedido.id} className="flex flex-wrap items-baseline justify-between gap-x-3 text-lg text-foreground-2">
                  <span className="font-semibold tabular-nums">#{e.pedido.numero}</span>
                  <ResumenEntrega entrega={e} ahora={ahora} />
                </span>
              ))}
              {r.estadoUbicacion !== "reciente" ? <span className="text-base text-muted-foreground">{textoGps(t as T, r)}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
