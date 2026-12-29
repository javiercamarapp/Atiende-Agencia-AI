// Lo que falta para recibir pedidos por WhatsApp, en tres paradas: número conectado, mensajes aprobados por Meta y lista. Los números salen del servidor
// (lo que el envío puede usar hoy); sin ese dato solo se dice lo que se sabe. La última parada se marca solo con las dos anteriores confirmadas.
import { useEffect, useState } from "react";
import { Check } from "@atiende/ui/iconos";
import { cn, useT } from "@atiende/ui";
import { BarraPartes, partesCuadran, type ParteBarra } from "@atiende/ui/plan/BarraPartes";
import { restaurantesConfiguracion } from "@atiende/ui/i18n/restaurantes/configuracion";
import { fetchAvancePlantillas } from "../lib/whatsapp-embedded-signup.ts";
import type { AvancePlantillas } from "../lib/whatsapp-embedded-signup.ts";

/** `undefined` = leyendo; `null` = no se pudo leer. `version` cambia para volver a leer (al conectar). */
export function useAvancePlantillas(apiBaseUrl: string, token: string, propertyId: string, activo: boolean, version = 0, fetchImpl: typeof fetch = fetch): AvancePlantillas | null | undefined {
  const [avance, setAvance] = useState<AvancePlantillas | null | undefined>();
  useEffect(() => {
    if (!activo) return undefined;
    let vivo = true;
    fetchAvancePlantillas(fetchImpl, apiBaseUrl, token, propertyId)
      .then((a) => vivo && setAvance(typeof a?.total === "number" ? a : null))
      .catch(() => vivo && setAvance(null));
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, activo, version, fetchImpl]);
  return avance;
}

export function ParadasWhatsapp({ conNumero, avance }: { readonly conNumero: boolean; readonly avance: AvancePlantillas | null }) {
  const t = useT(restaurantesConfiguracion);
  const aprobados = avance !== null && avance.total > 0 && avance.aprobados >= avance.total;
  const paradas = [
    { id: "numero", hecha: conNumero },
    { id: "mensajes", hecha: aprobados },
    { id: "lista", hecha: conNumero && aprobados },
  ] as const;
  const sigue = paradas.findIndex((p) => !p.hecha);
  // «Sin enviar» sale por diferencia. Si las cuentas no cuadran la barra no se dibuja y quedan los renglones de texto.
  const partes: readonly ParteBarra[] = avance
    ? [
        { id: "a", etiqueta: t("restaurantes.configuracion.whatsapp.parte.aprobados"), valor: avance.aprobados, tono: "acento" },
        { id: "r", etiqueta: t("restaurantes.configuracion.whatsapp.parte.revision"), valor: avance.enRevision, tono: "medio" },
        { id: "p", etiqueta: t("restaurantes.configuracion.whatsapp.parte.problema"), valor: avance.conProblema, tono: "aviso" },
        { id: "s", etiqueta: t("restaurantes.configuracion.whatsapp.parte.sinEnviar"), valor: avance.total - avance.aprobados - avance.enRevision - avance.conProblema, tono: "contorno" },
      ]
    : [];
  const porConectar = avance !== null && !avance.conectada && avance.aprobados === 0;
  const texto = avance ? t("restaurantes.configuracion.whatsapp.aprobados", { n: avance.aprobados, total: avance.total }) : "";
  return (
    <div className="flex flex-col gap-4" data-testid="avance-plantillas">
      <ol className="m-0 grid list-none gap-2 p-0 sm:grid-cols-3">
        {paradas.map((p, i) => (
          <li key={p.id} data-testid={`parada-${p.id}`} data-hecha={p.hecha || undefined} className="flex items-center gap-2.5">
            <span aria-hidden="true" className={cn("grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold", p.hecha ? "bg-primary text-primary-foreground" : i === sigue ? "border-2 border-primary text-primary" : "border border-border-strong text-muted-foreground")}>
              {p.hecha ? <Check className="size-4" /> : i + 1}
            </span>
            <span className={cn("min-w-0 text-sm", i === sigue ? "font-semibold text-foreground" : p.hecha ? "text-foreground" : "text-muted-foreground")}>
              {t(`restaurantes.configuracion.whatsapp.parada.${p.id}` as const)}
              <span className="sr-only">: {t(p.hecha ? "restaurantes.configuracion.whatsapp.parada.hecha" : "restaurantes.configuracion.whatsapp.parada.falta")}</span>
            </span>
            {i < 2 ? <span aria-hidden="true" className="h-px flex-1 bg-border-strong max-sm:hidden" /> : null}
          </li>
        ))}
      </ol>
      {avance && porConectar ? <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.configuracion.whatsapp.alConectar", { total: avance.total })}</p> : null}
      {avance && !porConectar ? (
        <div className="flex flex-col gap-1.5">
          <p className="m-0 text-sm tabular-nums text-foreground">{texto}</p>
          {partesCuadran(avance.total, partes) ? <BarraPartes total={avance.total} partes={partes} texto={texto} /> : null}
          {avance.enRevision > 0 && <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.configuracion.whatsapp.enRevision", { count: avance.enRevision })}</p>}
          {avance.conProblema > 0 && <p className="m-0 text-xs text-warning">{t("restaurantes.configuracion.whatsapp.conProblema", { count: avance.conProblema })}</p>}
        </div>
      ) : null}
    </div>
  );
}
