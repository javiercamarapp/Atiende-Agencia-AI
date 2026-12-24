import { useState } from "react";
import { AlertTriangle } from "lucide-react";

import { cn } from "../lib/utils";
import { pareceErrorTecnico } from "./ds3-error-textos";
import { useT } from "../i18n/proveedor";
import { comun } from "../i18n/mensajes/comun.ts";

/**
 * `EstadoError` identico al de Likida (kit.tsx; spec UNI-3c 6.5): tarjeta p-4 con
 * chip de peligro (tinte + AlertTriangle de 17 px) y el boton "Reintentar" en
 * pildora, para un fallo de lectura explicito, nunca una pantalla en blanco ni
 * un stack trace. Cuando la causa es una integracion externa sin credenciales,
 * `integracion` nombra la integracion y el mensaje declara el estado "pendiente
 * de credenciales" (REQ-UX-002, ACEPTACION criterio 10).
 */
export function EstadoError({
  titulo: tituloProp,
  mensaje,
  integracion,
  pendienteCredenciales = false,
  onReintentar,
  compacto = false,
  className,
}: {
  titulo?: string;
  mensaje?: string;
  /** Nombre de la integración externa que falló (ej. "PMS Cloudbeds", "API de Atiende Hoteles"). */
  integracion?: string;
  /** Marca el mensaje como bloqueo de credenciales en vez de error transitorio. */
  pendienteCredenciales?: boolean;
  onReintentar?: () => void;
  /** Relleno p-3 en lugar de p-4, para errores dentro de una tarjeta o tabla. */
  compacto?: boolean;
  className?: string;
}) {
  const t = useT(comun);
  const titulo = tituloProp ?? t("comun.error.titulo");
  const descripcion =
    mensaje ??
    (integracion
      ? pendienteCredenciales
        ? t("comun.error.pendienteCredenciales", { integracion })
        : t("comun.error.integracion", { integracion })
      : t("comun.error.servidor"));

  // Un texto técnico (código HTTP, excepción, JSON) no se le muestra a la persona: va plegado en «Ver detalle técnico».
  const tecnico = mensaje !== undefined && pareceErrorTecnico(mensaje);
  const [verDetalle, setVerDetalle] = useState(false);

  return (
    <div role="alert" className={cn("vacio-box border-solid border-destructive/25 bg-card", compacto && "py-5", className)}>
      <AlertTriangle aria-hidden="true" className="text-destructive" />
      <p className="font-semibold text-foreground">{titulo}</p>
      <p className="max-w-md text-ui">{tecnico ? t("comun.error.explicacionTecnica") : descripcion}</p>
      {tecnico && verDetalle ? <p className="max-w-md break-all rounded-item bg-soft px-2.5 py-1.5 font-mono text-xs">{descripcion}</p> : null}
      {pendienteCredenciales ? <span className="badge b-gris">{t("comun.error.etiquetaPendiente")}</span> : null}
      <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
        {/* Sin manejador propio, «Reintentar» recarga la pantalla (salvo si faltan credenciales: eso no se arregla reintentando). */}
        {onReintentar || !pendienteCredenciales ? (
          <button type="button" className="btn btn-s" onClick={onReintentar ?? (() => window.location.reload())}>
            {t("comun.reintentar")}
          </button>
        ) : null}
        {tecnico ? (
          <button type="button" className="btn btn-g" aria-expanded={verDetalle} onClick={() => setVerDetalle((v) => !v)}>
            {verDetalle ? t("comun.error.ocultarDetalle") : t("comun.error.verDetalle")}
          </button>
        ) : null}
      </div>
    </div>
  );
}
