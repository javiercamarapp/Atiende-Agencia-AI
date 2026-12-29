// Configuración → aviso por WhatsApp «su pedido va en camino»: encendido o apagado para toda la organización.
// Backend: GET/PUT .../admin/whatsapp/aviso-en-camino (lo cambia owner/admin de todas las sucursales; el servidor re-valida y deja bitácora).
import { useEffect, useState } from "react";
import { Truck } from "@atiende/ui/iconos";
import { Callout, EstadoCargando, EstadoError, Plegado, Switch, useT } from "@atiende/ui";
import { restaurantesConfiguracion } from "@atiende/ui/i18n/restaurantes/configuracion";
import { fetchAvisoEnCamino, guardarAvisoEnCamino } from "../lib/config-client.ts";
import type { AvisoEnCamino } from "../lib/config-client.ts";

export function AvisoEnCaminoTarjeta({ apiBaseUrl, token, propertyId, puedeEditar }: { readonly apiBaseUrl: string; readonly token: string; readonly propertyId: string; readonly puedeEditar: boolean }) {
  const t = useT(restaurantesConfiguracion);
  const [datos, setDatos] = useState<AvisoEnCamino | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<{ readonly mal: boolean; readonly texto: string } | null>(null);

  useEffect(() => {
    let vivo = true;
    setDatos(null);
    setErrorCarga(null);
    fetchAvisoEnCamino(fetch, apiBaseUrl, token, propertyId).then(
      (d) => vivo && setDatos(d),
      (err: unknown) => vivo && setErrorCarga(err instanceof Error && err.message ? err.message : t("restaurantes.configuracion.enCamino.error.cargar")),
    );
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, version]);

  async function cambiar(activo: boolean) {
    setOcupado(true);
    setAviso(null);
    try {
      const d = await guardarAvisoEnCamino(fetch, apiBaseUrl, token, propertyId, activo);
      setDatos(d);
      setAviso({ mal: false, texto: t(d.activo ? "restaurantes.configuracion.enCamino.encendido" : "restaurantes.configuracion.enCamino.apagado") });
    } catch (err) {
      setAviso({ mal: true, texto: err instanceof Error && err.message ? err.message : t("restaurantes.configuracion.enCamino.error.guardar") });
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Plegado
      titulo={t("restaurantes.configuracion.enCamino.titulo")}
      icono={Truck}
      abierto={errorCarga !== null}
      {...(errorCarga
        ? { falta: t("restaurantes.configuracion.noSeCargo") }
        : { valor: !datos ? "" : !datos.disponible ? t("restaurantes.configuracion.noActivo") : t(datos.activo ? "restaurantes.configuracion.enCamino.on" : "restaurantes.configuracion.enCamino.off") })}
    >
      <p className="m-0 mb-3 text-xs text-muted-foreground">{t("restaurantes.configuracion.enCamino.descripcion")}</p>
      <div className="flex flex-col gap-3" data-testid="aviso-en-camino">
        {errorCarga && <EstadoError mensaje={errorCarga} onReintentar={() => setVersion((n) => n + 1)} compacto />}
        {!datos && !errorCarga && <EstadoCargando etiqueta={t("restaurantes.configuracion.cargando")} />}
        {datos && !datos.disponible && <Callout tone="info">{t("restaurantes.configuracion.enCamino.noDisponible")}</Callout>}
        {datos?.disponible && (
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="li-t m-0">{t("restaurantes.configuracion.enCamino.interruptor")}</p>
              <p className="m-0 mt-0.5 text-xs text-muted-foreground">{t(puedeEditar ? "restaurantes.configuracion.enCamino.todas" : "restaurantes.configuracion.enCamino.soloDueno")}</p>
            </div>
            <Switch aria-label={t("restaurantes.configuracion.enCamino.interruptor")} checked={datos.activo} disabled={ocupado || !puedeEditar} onCheckedChange={(v) => void cambiar(v)} />
          </div>
        )}
        {aviso && (
          <p role={aviso.mal ? "alert" : "status"} className={`m-0 text-sm ${aviso.mal ? "text-destructive" : "text-foreground"}`}>
            {aviso.texto}
          </p>
        )}
      </div>
    </Plegado>
  );
}
