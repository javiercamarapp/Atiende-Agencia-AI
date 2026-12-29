// Ubicar algo tocando el mapa, en vez de escribir latitud y longitud. El mapa se descarga solo cuando se abre. Un punto lejos de la zona de servicio se avisa,
// no se bloquea. Los campos de texto siguen en la página para quien usa teclado.
import { Suspense, lazy, useState } from "react";
import { ExternalLink } from "lucide-react";
import { MapPin } from "@atiende/ui/iconos";
import { Button, EstadoCargando, useT } from "@atiende/ui";
import { restaurantesAltaSucursal } from "@atiende/ui/i18n/restaurantes/altaSucursal";
import { restaurantesSucursales } from "@atiende/ui/i18n/restaurantes/sucursales";
import { fueraDeYucatan, urlVerEnMapa, type Coordenadas } from "../../lib/coordenadas.ts";

const MapaBase = lazy(() => import("@atiende/ui/mapa").then((m) => ({ default: m.MapaBase })));

export interface ElegirPuntoProps {
  readonly valor: Coordenadas | null;
  readonly alElegir: (punto: Coordenadas) => void;
  /** Nombre de lo que se ubica («Altabrisa»). */
  readonly nombre?: string;
  /** Dónde arranca el mapa si todavía no hay punto. */
  readonly centro?: Coordenadas | null;
}

export function ElegirPunto({ valor, alElegir, nombre, centro = null }: ElegirPuntoProps) {
  const t = useT(restaurantesAltaSucursal, restaurantesSucursales);
  const [abierto, setAbierto] = useState(false);
  const enlace = valor ? urlVerEnMapa(valor.lat, valor.lng) : null;
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="elegir-punto">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="button" variant="outline" className="max-md:h-11" aria-expanded={abierto} iconLeft={<MapPin aria-hidden="true" />} onClick={() => setAbierto((v) => !v)}>
          {t(abierto ? "restaurantes.alta.punto.cerrar" : "restaurantes.alta.punto.abrir")}
        </Button>
        {enlace ? (
          <a href={enlace} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 text-sm text-primary underline max-md:min-h-11">
            {t("restaurantes.alta.ubicacion.verEnMapa")}
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        ) : null}
      </div>
      {abierto ? (
        <>
          <p className="m-0 text-sm text-muted-foreground">{t(valor ? "restaurantes.alta.punto.mover" : "restaurantes.alta.punto.toca")}</p>
          <Suspense fallback={<EstadoCargando etiqueta={t("restaurantes.alta.cargando")} />}>
            <MapaBase
              etiqueta={t("restaurantes.alta.punto.aria")}
              alto="m"
              base="claro"
              puntos={valor ? [{ id: "elegido", tipo: "cliente", lat: valor.lat, lng: valor.lng, titulo: nombre?.trim() || t("restaurantes.alta.punto.elegido"), imagen: "casa" }] : []}
              centro={valor ?? centro}
              alElegirPunto={alElegir}
            />
          </Suspense>
        </>
      ) : null}
      {valor && fueraDeYucatan(valor.lat, valor.lng) ? (
        <p role="status" className="m-0 text-sm text-warning">
          {t("restaurantes.sucursales.coord.fueraYucatan")}
        </p>
      ) : null}
    </div>
  );
}
