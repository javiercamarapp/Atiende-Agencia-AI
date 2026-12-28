// Interruptor «Lluvia» de la sucursal en Operación › En vivo (migración 115). Encendido, el envío a domicilio de ESTA sucursal suma el
// recargo por lluvia de su tarifa en cada cotización y pedido nuevo; cada cambio deja quién y cuándo, entra a la bitácora y avisa al
// equipo (notificación in-app). Owner/admin/staff con alcance a la sucursal; el servidor (admin-envio.ts + restaurantes.lluvia_cambiar)
// es el enforcement real. Base sin la 115: lo dice en vez de mostrar un control que no haría nada.
import { useEffect, useId, useState } from "react";
import { Button, Switch, formatMoney, notify, useT } from "@atiende/ui";
import { comun } from "@atiende/ui/i18n/comun";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";
import { fetchLluvia, updateLluvia } from "../../lib/envio-client.ts";
import type { EstadoLluvia } from "../../lib/envio-client.ts";

interface Props {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
}

export function InterruptorLluvia({ apiBaseUrl, token, propertyId }: Props) {
  const t = useT(comun, restaurantesEnVivo);
  const id = useId();
  const [lluvia, setLluvia] = useState<EstadoLluvia | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cambiando, setCambiando] = useState(false);

  async function cargar() {
    setError(null);
    try {
      setLluvia(await fetchLluvia(fetch, apiBaseUrl, token, propertyId));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.enVivo.lluvia.error"));
    }
  }

  useEffect(() => {
    setLluvia(null);
    void cargar();
    // Se vuelve a leer solo al cambiar de sucursal.
  }, [apiBaseUrl, token, propertyId]);

  async function cambiar(lloviendo: boolean) {
    setCambiando(true);
    try {
      const nuevo = await updateLluvia(fetch, apiBaseUrl, token, propertyId, lloviendo);
      setLluvia(nuevo);
      const cobra = nuevo.conTarifa && (nuevo.recargoLluvia ?? 0) > 0;
      notify.success(t(!nuevo.lloviendo ? (cobra ? "restaurantes.enVivo.lluvia.apagada" : "restaurantes.enVivo.lluvia.apagadaSinCambio") : cobra ? "restaurantes.enVivo.lluvia.encendida" : "restaurantes.enVivo.lluvia.encendidaSinCambio"));
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.enVivo.lluvia.error"));
    } finally {
      setCambiando(false);
    }
  }

  // Un renglón en el sitio del interruptor: una tarjeta de error aquí empujaba el título y el mapa.
  if (error)
    return (
      <span role="alert" className="flex items-center gap-2 text-xs text-destructive" title={error}>
        {t("restaurantes.enVivo.lluvia.error")}
        <Button type="button" variant="outline" size="sm" onClick={() => void cargar()}>
          {t("comun.reintentar")}
        </Button>
      </span>
    );
  if (!lluvia) return <span className="text-xs text-muted-foreground">{t("restaurantes.enVivo.lluvia.cargando")}</span>;
  if (!lluvia.disponible) return <span className="text-xs text-muted-foreground">{t("restaurantes.enVivo.lluvia.noDisponible")}</span>;

  const ayuda = !lluvia.conTarifa
    ? t("restaurantes.enVivo.lluvia.sinTarifa")
    : lluvia.recargoLluvia && lluvia.recargoLluvia > 0
      ? t("restaurantes.enVivo.lluvia.conRecargo", { monto: `$${formatMoney(lluvia.recargoLluvia)}` })
      : t("restaurantes.enVivo.lluvia.sinRecargo");

  return (
    <div className="flex items-center gap-2" data-testid="interruptor-lluvia">
      <Switch id={id} checked={lluvia.lloviendo} onCheckedChange={(v) => void cambiar(v)} disabled={cambiando} aria-describedby={`${id}-ayuda`} />
      <span className="flex flex-col">
        <label htmlFor={id} className="text-sm font-semibold text-foreground">
          {t("restaurantes.enVivo.lluvia.etiqueta")}
        </label>
        <span id={`${id}-ayuda`} className="text-xs text-muted-foreground">
          {ayuda}
        </span>
      </span>
    </div>
  );
}
