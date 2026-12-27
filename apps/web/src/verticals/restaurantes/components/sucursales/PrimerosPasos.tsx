// Donde aterriza el dueño de un restaurante que todavía no abre: qué le falta, en orden, con un botón para resolver cada cosa. Sustituye al Inicio
// (que saldría vacío) hasta que activa su sucursal. `PrimeraSucursal` es el caso de una cuenta que aún no tiene ninguna.
import { useEffect, useState } from "react";
import { Button, EscenaPase, EstadoCargando, EstadoError, EstadoVacio, PageContainer, PageHeader, Tarjeta, useT } from "@atiende/ui";
import { restaurantesAltaSucursal } from "@atiende/ui/i18n/restaurantes/altaSucursal";
import { primerNombreOCorreo } from "../../../../lib/greeting.ts";
import { fetchBranchDetail } from "../../lib/branches-client.ts";
import type { RestaurantesShellContext } from "../../RestaurantesShell.tsx";
import { ActivacionSucursal, usePorActivar } from "./ActivacionSucursal.tsx";
import { AsistenteSucursal } from "./AsistenteSucursal.tsx";

export function PrimerosPasos({ apiBaseUrl, token, propertyId, orgSlug, staffFullName, staffEmail, nombreSucursal = "", recargarSucursales }: RestaurantesShellContext) {
  const t = useT(restaurantesAltaSucursal);
  const { lectura, recargar } = usePorActivar(apiBaseUrl, token, orgSlug, true);
  const [sinUbicacion, setSinUbicacion] = useState<boolean | undefined>();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let vivo = true;
    fetchBranchDetail(fetch, apiBaseUrl, token, propertyId, propertyId).then(
      (b) => vivo && setSinUbicacion(b.lat === null || b.lng === null),
      () => undefined,
    );
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, version]);

  const sucursal = lectura.fase === "ok" ? lectura.datos.sucursales.find((s) => s.propertyId === propertyId) : undefined;
  return (
    <PageContainer>
      <PageHeader titulo={t("restaurantes.alta.inicio.hola", { nombre: primerNombreOCorreo(staffFullName, staffEmail) })} descripcion={t("restaurantes.alta.inicio.texto", { sucursal: nombreSucursal })} />
      <div className="grid items-start gap-[var(--gap)] min-[700px]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Tarjeta etiqueta={t("restaurantes.alta.falta.titulo")}>
        {lectura.fase === "cargando" ? (
          <EstadoCargando etiqueta={t("restaurantes.alta.cargando")} />
        ) : lectura.fase === "error" ? (
          <EstadoError mensaje={t("restaurantes.alta.falta.errorCargar")} onReintentar={() => void recargar()} />
        ) : sucursal ? (
          <ActivacionSucursal
            apiBaseUrl={apiBaseUrl}
            token={token}
            orgSlug={orgSlug}
            propertyId={propertyId}
            sucursal={sucursal}
            origenes={[]}
            sinUbicacion={sinUbicacion}
            conWhatsapp
            onCambio={() => {
              void recargar();
              setVersion((n) => n + 1);
            }}
            onActivada={() => recargarSucursales?.()}
          />
        ) : (
          <p className="m-0 text-ui text-muted-foreground">{t("restaurantes.alta.falta.sinLectura")}</p>
        )}
      </Tarjeta>
      <EscenaPase />
      </div>
    </PageContainer>
  );
}

/** La cuenta existe pero no tiene ninguna sucursal (alta hecha por la plataforma): el dueño crea la primera aquí mismo. */
export function PrimeraSucursal({ apiBaseUrl, token, orgSlug, onLista }: { readonly apiBaseUrl: string; readonly token: string; readonly orgSlug: string; readonly onLista: () => void }) {
  const t = useT(restaurantesAltaSucursal);
  const [abierto, setAbierto] = useState(false);
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-md">
        <EstadoVacio
          imagen="fachada"
          variante="centrado"
          tituloNivel1
          titulo={t("restaurantes.alta.primera.titulo")}
          mensaje={t("restaurantes.alta.primera.texto")}
          accion={
            <Button type="button" className="max-md:h-11" onClick={() => setAbierto(true)}>
              {t("restaurantes.alta.agregar")}
            </Button>
          }
        />
      </div>
      {abierto && (
        <AsistenteSucursal
          apiBaseUrl={apiBaseUrl}
          token={token}
          orgSlug={orgSlug}
          propertyId={null}
          origenes={[]}
          onCerrar={(cambio) => {
            setAbierto(false);
            if (cambio) onLista();
          }}
        />
      )}
    </main>
  );
}
