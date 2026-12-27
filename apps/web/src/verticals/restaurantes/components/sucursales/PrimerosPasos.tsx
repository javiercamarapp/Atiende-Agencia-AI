// Donde aterriza el dueño de un restaurante que todavía no abre: qué le falta, en orden, con un botón para resolver cada cosa. Sustituye al Inicio
// (que saldría vacío) hasta que activa su sucursal. `PrimeraSucursal` es el caso de una cuenta que aún no tiene ninguna.
import { useEffect, useState } from "react";
import { Button, EscenaPase, EstadoCargando, EstadoError, EstadoVacio, PageContainer, PageHeader, Tarjeta, useT } from "@atiende/ui";
import { EscenaAvance, type CapaAvance } from "@atiende/ui/plan/EscenaAvance";
import { restaurantesAltaSucursal } from "@atiende/ui/i18n/restaurantes/altaSucursal";
import { primerNombreOCorreo } from "../../../../lib/greeting.ts";
import { fetchBranchDetail } from "../../lib/branches-client.ts";
import { fetchWhatsappConfig } from "../../lib/config-client.ts";
import { fetchAvancePlantillas } from "../../lib/whatsapp-embedded-signup.ts";
import type { RestaurantesShellContext } from "../../RestaurantesShell.tsx";
import { ActivacionSucursal, usePorActivar } from "./ActivacionSucursal.tsx";
import { AsistenteSucursal } from "./AsistenteSucursal.tsx";

const CAPA_DE_PASO = { menu: "menu", horario: "horario", zona_de_entrega: "entregas" } as const satisfies Record<string, CapaAvance>;

export function PrimerosPasos({ apiBaseUrl, token, propertyId, orgSlug, staffFullName, staffEmail, nombreSucursal = "", recargarSucursales }: RestaurantesShellContext) {
  const t = useT(restaurantesAltaSucursal);
  const { lectura, recargar } = usePorActivar(apiBaseUrl, token, orgSlug, true);
  const [sinUbicacion, setSinUbicacion] = useState<boolean | undefined>();
  const [whatsapp, setWhatsapp] = useState<boolean | undefined>();
  const [activada, setActivada] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let vivo = true;
    fetchBranchDetail(fetch, apiBaseUrl, token, propertyId, propertyId).then(
      (b) => vivo && setSinUbicacion(b.lat === null || b.lng === null),
      () => undefined,
    );
    Promise.all([fetchWhatsappConfig(fetch, apiBaseUrl, token, propertyId), fetchAvancePlantillas(fetch, apiBaseUrl, token, propertyId).catch(() => null)]).then(
      ([c, a]) => vivo && setWhatsapp(Boolean(c.phoneNumberId) || a?.conectada === true),
      () => undefined,
    );
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, version]);

  const sucursal = lectura.fase === "ok" ? lectura.datos.sucursales.find((s) => s.propertyId === propertyId) : undefined;
  const hechas: readonly CapaAvance[] | null = sucursal
    ? [...sucursal.pasos.filter((p) => p.hecho).map((p) => CAPA_DE_PASO[p.id]), ...(sinUbicacion === false ? (["direccion"] as const) : []), ...(whatsapp ? (["whatsapp"] as const) : [])]
    : null;

  // Recién activada: el video de la cocina a la puerta corre una vez y el panel pasa solo al Inicio (o al tocar el botón).
  if (activada)
    return (
      <PageContainer>
        <PageHeader titulo={t("restaurantes.alta.inicio.abierta", { sucursal: nombreSucursal })} descripcion={t("restaurantes.alta.inicio.abiertaTexto")} acciones={<Button type="button" onClick={() => recargarSucursales?.()}>{t("restaurantes.alta.inicio.irInicio")}</Button>} />
        <EscenaPase className="mx-auto w-full max-w-3xl" alTerminar={() => recargarSucursales?.()} />
      </PageContainer>
    );
  return (
    <PageContainer>
      <PageHeader titulo={t("restaurantes.alta.inicio.hola", { nombre: primerNombreOCorreo(staffFullName, staffEmail) })} descripcion={t("restaurantes.alta.inicio.texto", { sucursal: nombreSucursal })} />
      <div className="grid items-start gap-[var(--gap)] min-[700px]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] min-[1200px]:grid-cols-[minmax(0,1fr)_520px]">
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
            whatsappConectado={whatsapp}
            onCambio={() => {
              void recargar();
              setVersion((n) => n + 1);
            }}
            onActivada={() => setActivada(true)}
          />
        ) : (
          <p className="m-0 text-ui text-muted-foreground">{t("restaurantes.alta.falta.sinLectura")}</p>
        )}
      </Tarjeta>
      <EscenaAvance className="max-[699px]:order-first max-[699px]:mx-auto max-[699px]:h-[150px] max-[699px]:w-auto" hechas={hechas} respaldo={<EscenaPase />} />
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
