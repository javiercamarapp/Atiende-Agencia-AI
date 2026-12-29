// Productos con `?sucursal=<id>`: arma el menú de una sucursal que todavía no abre y por eso no está en el selector del panel. El servidor valida
// el alcance de la persona sobre esa sucursal en cada petición; si el enlace no es de esta cuenta, se queda en la sucursal del panel.
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Store } from "@atiende/ui/iconos";
import { AvisoFila, Button, EstadoCargando, useT } from "@atiende/ui";
import { restaurantesAltaSucursal } from "@atiende/ui/i18n/restaurantes/altaSucursal";
import { fetchBranchDetail } from "../lib/branches-client.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import { ProductosPage } from "./Productos.tsx";

export function ProductosDeSucursalPage(ctx: RestaurantesShellContext) {
  const t = useT(restaurantesAltaSucursal);
  const [params] = useSearchParams();
  const pedida = params.get("sucursal");
  const otra = pedida && pedida !== ctx.propertyId ? pedida : null;
  const [resuelta, setResuelta] = useState<{ readonly id: string; readonly nombre: string | null } | null>(null);
  const { apiBaseUrl, token, propertyId } = ctx;
  useEffect(() => {
    if (!otra) return;
    let vivo = true;
    fetchBranchDetail(fetch, apiBaseUrl, token, propertyId, otra).then(
      (b) => vivo && setResuelta({ id: otra, nombre: b.name }),
      () => vivo && setResuelta({ id: otra, nombre: null }),
    );
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, otra]);

  if (otra && resuelta?.id !== otra) return <EstadoCargando etiqueta={t("restaurantes.alta.cargando")} />;
  const deOtra = otra && resuelta?.nombre ? { propertyId: otra, nombre: resuelta.nombre } : null;
  const nueva = !deOtra && ctx.sucursalInactiva === true;
  return (
    <>
      {(deOtra || nueva) && (
        <AvisoFila
          icono={Store}
          accion={
            <Button asChild size="sm" variant="outline">
              <Link to={nueva ? `/restaurantes/${ctx.orgSlug}` : `/restaurantes/${ctx.orgSlug}/sucursales`}>{t(nueva ? "restaurantes.alta.menu.volverPasos" : "restaurantes.alta.menu.volverSucursales")}</Link>
            </Button>
          }
        >
          {t("restaurantes.alta.menu.deOtra", { sucursal: deOtra?.nombre ?? ctx.nombreSucursal ?? "" })}
        </AvisoFila>
      )}
      <ProductosPage {...ctx} {...(deOtra ? { propertyId: deOtra.propertyId, nombreSucursal: deOtra.nombre } : {})} />
    </>
  );
}
