import { useState } from "react";
import { Check } from "../../iconos.ts";
import { Button } from "../ui/button";
import { useConfirm } from "../useConfirm";
import { useIdiomaCopiloto } from "./idioma";
import type { CopilotoAccionFila, CopilotoBloque, CopilotoTransporte } from "./tipos";

type Estado = { readonly fase: "libre" } | { readonly fase: "ejecutando" } | { readonly fase: "hecha"; readonly mensaje: string } | { readonly fase: "error"; readonly mensaje: string };

/**
 * Acciones que el transporte de la vertical ofrece sobre las filas de una tabla del Copiloto (p. ej. pausar una promocion). Nada se ejecuta
 * sin confirmacion humana explicita: cada boton abre el dialogo de confirmacion de `@atiende/ui` con el efecto exacto, y SOLO «Confirmar»
 * llama a `ejecutar` (el endpoint real de la vertical, con su rol, validacion y bitacora). Cancelar, cerrar o Escape no hacen ninguna
 * peticion. Sin `accionesDeBloque` en el transporte, o sin acciones para esta tabla, no se pinta nada.
 */
export function CopilotoAccionesBloque({ bloque, transporte }: { bloque: CopilotoBloque; transporte: CopilotoTransporte }) {
  const { t } = useIdiomaCopiloto();
  const { confirmar, dialogo } = useConfirm();
  const [estados, setEstados] = useState<Readonly<Record<string, Estado>>>({});
  const acciones: readonly CopilotoAccionFila[] = transporte.accionesDeBloque?.(bloque) ?? [];
  if (acciones.length === 0) return null;

  const fijar = (id: string, e: Estado) => setEstados((prev) => ({ ...prev, [id]: e }));
  const ocupado = Object.values(estados).some((e) => e.fase === "ejecutando");

  const elegir = async (a: CopilotoAccionFila) => {
    if (ocupado) return;
    const si = await confirmar({ titulo: a.titulo, descripcion: a.descripcion, confirmar: a.confirmar, cancelar: t("cancelar"), tono: a.tono ?? "default" });
    if (!si) return;
    fijar(a.id, { fase: "ejecutando" });
    try {
      fijar(a.id, { fase: "hecha", mensaje: await a.ejecutar() });
    } catch (err) {
      fijar(a.id, { fase: "error", mensaje: err instanceof Error && err.message ? err.message : t("accionFilaError") });
    }
  };

  return (
    <div role="group" aria-label={t("accionesTabla")} data-testid="copiloto-acciones-bloque" className="mt-2 flex flex-wrap items-center gap-2">
      {acciones.map((a) => {
        const e = estados[a.id] ?? { fase: "libre" };
        return (
          <span key={a.id} className="inline-flex items-center gap-2">
            <Button type="button" size="sm" variant="outline" disabled={ocupado || e.fase === "hecha"} onClick={() => void elegir(a)}>
              {e.fase === "hecha" ? <Check className="w-3.5 h-3.5" aria-hidden /> : null}
              {e.fase === "ejecutando" ? t("accionFilaEjecutando") : a.etiqueta}
            </Button>
            {e.fase === "hecha" ? (
              <span role="status" className="text-xs text-muted-foreground">
                {e.mensaje}
              </span>
            ) : null}
            {e.fase === "error" ? (
              <span role="alert" className="text-xs text-destructive">
                {e.mensaje}
              </span>
            ) : null}
          </span>
        );
      })}
      {dialogo}
    </div>
  );
}
