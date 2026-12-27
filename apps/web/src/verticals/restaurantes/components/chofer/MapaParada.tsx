// Mapa de la parada abierta: de dónde sales (tú, si compartes ubicación; si no, el restaurante) a dónde vas, y las demás paradas del viaje. Es un vistazo:
// para manejar están los botones de Google Maps y Waze.
import { lazy, Suspense, useMemo } from "react";
import { RegionCargando, useT } from "@atiende/ui";
import type { LineaMapa, PuntoMapa } from "@atiende/ui/mapa";
import { restaurantesChofer } from "@atiende/ui/i18n/restaurantes/chofer";
import { useFormatos } from "@atiende/ui/i18n/formato";
import { textoDistancia } from "../../lib/reparto-vivo.ts";
import type { LecturaGps } from "../../lib/envio-ubicacion.ts";
import { metrosEnRecta } from "../../lib/paradas-client.ts";
import type { Parada } from "../../lib/paradas-client.ts";

const MapaBase = lazy(() => import("@atiende/ui/mapa").then((m) => ({ default: m.MapaBase })));

export interface MapaParadaProps {
  readonly orderId: string;
  readonly numero: number;
  readonly paradas: readonly Parada[];
  /** Número visible de cada pedido del viaje. */
  readonly numeros: ReadonlyMap<string, number>;
  readonly posicion: LecturaGps | null;
}

export function MapaParada({ orderId, numero, paradas, numeros, posicion }: MapaParadaProps) {
  const t = useT(restaurantesChofer);
  const f = useFormatos();
  const parada = paradas.find((p) => p.orderId === orderId);
  const destino = parada?.destino ?? null;
  const sucursal = parada?.sucursal ?? null;
  const { puntos, lineas } = useMemo(() => {
    const puntosMapa: PuntoMapa[] = [];
    if (!destino) return { puntos: puntosMapa, lineas: [] as LineaMapa[] };
    if (sucursal) puntosMapa.push({ id: "restaurante", tipo: "sucursal", ...sucursal, titulo: t("restaurantes.chofer.mapa.restaurante") });
    for (const p of paradas) {
      const n = numeros.get(p.orderId);
      if (p.destino && n !== undefined) {
        puntosMapa.push({ id: p.orderId, tipo: "cliente", lat: p.destino.lat, lng: p.destino.lng, titulo: t("restaurantes.chofer.tarjeta.aria", { numero: String(n) }), aproximado: p.destino.fuente === "zona_centroide" });
      }
    }
    if (posicion) puntosMapa.push({ id: "yo", tipo: "repartidor", lat: posicion.lat, lng: posicion.lng, titulo: t("restaurantes.chofer.mapa.tu"), rumbo: posicion.rumbo, velocidadMps: posicion.velocidadMps, precisionM: posicion.precisionM, atMs: posicion.atMs });
    const desde = posicion ?? sucursal;
    const hasta = { lat: destino.lat, lng: destino.lng };
    return { puntos: puntosMapa, lineas: desde ? [{ id: "parada", desde: { lat: desde.lat, lng: desde.lng }, hasta, ...(posicion ? { sigueA: "yo", desdeMs: posicion.atMs } : {}) }] : [] };
  }, [destino, sucursal, paradas, numeros, posicion, t]);

  if (!destino) return <p className="m-0 text-sm text-muted-foreground">{t("restaurantes.chofer.mapa.sinPunto")}</p>;
  const desde = posicion ?? sucursal;
  const distancia = desde ? textoDistancia(metrosEnRecta(desde, destino), f.numero) : null;
  return (
    <div className="flex flex-col gap-1.5">
      <Suspense fallback={<RegionCargando etiqueta={t("restaurantes.chofer.mapa.aria", { numero: String(numero) })} className="min-h-80 rounded-xl border border-border bg-canvas" />}>
        <MapaBase etiqueta={t("restaurantes.chofer.mapa.aria", { numero: String(numero) })} alto="m" puntos={puntos} lineas={lineas} centro={{ lat: destino.lat, lng: destino.lng }} />
      </Suspense>
      <p className="m-0 text-xs text-muted-foreground">
        {distancia === null ? null : t(posicion ? "restaurantes.chofer.mapa.kmDesdeTi" : "restaurantes.chofer.mapa.kmDesdeRestaurante", { distancia })}
        {destino.fuente === "zona_centroide" ? ` ${t("restaurantes.chofer.mapa.aproximado")}` : null}
      </p>
    </div>
  );
}
