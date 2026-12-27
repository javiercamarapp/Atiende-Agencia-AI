// «Mensajes aprobados por Meta: 14 de 20» para el dueño. Los números salen del servidor (lo que el envío puede usar hoy); si no se pueden leer no se muestra nada:
// es un dato de apoyo y nunca tapa la conexión del número.
import { useEffect, useState } from "react";
import { useT } from "@atiende/ui";
import { restaurantesConfiguracion } from "@atiende/ui/i18n/restaurantes/configuracion";
import { fetchAvancePlantillas } from "../lib/whatsapp-embedded-signup.ts";
import type { AvancePlantillas } from "../lib/whatsapp-embedded-signup.ts";

export function AvancePlantillasWhatsapp({ apiBaseUrl, token, propertyId, version = 0, fetchImpl = fetch }: { readonly apiBaseUrl: string; readonly token: string; readonly propertyId: string; /** Cambia para volver a leer (al conectar). */ readonly version?: number; readonly fetchImpl?: typeof fetch }) {
  const t = useT(restaurantesConfiguracion);
  const [avance, setAvance] = useState<AvancePlantillas | null>(null);
  useEffect(() => {
    let vivo = true;
    fetchAvancePlantillas(fetchImpl, apiBaseUrl, token, propertyId)
      .then((a) => vivo && setAvance(typeof a?.total === "number" ? a : null))
      .catch(() => vivo && setAvance(null));
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, version, fetchImpl]);

  if (!avance) return null;
  if (!avance.conectada && avance.aprobados === 0) return <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.configuracion.whatsapp.alConectar", { total: avance.total })}</p>;
  return (
    <div data-testid="avance-plantillas">
      <p className="m-0 text-sm tabular-nums">{t("restaurantes.configuracion.whatsapp.aprobados", { n: avance.aprobados, total: avance.total })}</p>
      {avance.enRevision > 0 && <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.configuracion.whatsapp.enRevision", { count: avance.enRevision })}</p>}
      {avance.conProblema > 0 && <p className="m-0 text-xs text-warning">{t("restaurantes.configuracion.whatsapp.conProblema", { count: avance.conProblema })}</p>}
    </div>
  );
}
