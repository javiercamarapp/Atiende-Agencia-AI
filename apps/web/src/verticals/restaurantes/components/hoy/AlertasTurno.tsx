// «Atención» del turno: en camino de mas de 90 min (rojo) y pedidos sin aceptar. Color + icono + texto. Sin alertas no se pinta.
import { Card, CardContent, StatusBadge, useT } from "@atiende/ui";
import { restaurantesOperacion } from "@atiende/ui/i18n/restaurantes/operacion";
import { AlertTriangle } from "@atiende/ui/iconos";
import type { AlertaTurno } from "../../lib/turno-hoy.ts";

export function AlertasTurno({ alertas }: { readonly alertas: readonly AlertaTurno[] }) {
  const t = useT(restaurantesOperacion);
  if (alertas.length === 0) return null;
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 p-4">
        <h2 className="sec-t">{t("restaurantes.operacion.turno.atencion")}</h2>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {alertas.map((a) => (
              <li key={`${a.critica ? "r" : "a"}-${a.pedidoId}`} className="flex items-center gap-2 text-base text-foreground" data-alerta={a.critica ? "roja" : "amarilla"}>
                <StatusBadge tone={a.critica ? "danger" : "warning"} dot={false}>
                  <AlertTriangle className="size-3.5" aria-hidden="true" />
                  {t(a.critica ? "restaurantes.operacion.turno.urgente" : "restaurantes.operacion.turno.pendiente")}

                </StatusBadge>
                {a.texto}
              </li>
            ))}
          </ul>
      </CardContent>
    </Card>
  );
}
