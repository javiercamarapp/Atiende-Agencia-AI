// Al lado del formulario de la consola: de quién es, lo que vale hoy y, al teclear, cómo queda. Solo se escribe «Quedará» cuando de verdad cambia.
import { ArrowRight } from "lucide-react";
import { useT } from "@atiende/ui";
import { superadminComun } from "@atiende/ui/i18n/superadmin/comun";

export interface CambioValor {
  readonly id: string;
  readonly etiqueta: string;
  /** `null` = hoy no tiene valor. */
  readonly antes: string | null;
  /** `null` = todavía no se teclea algo válido. */
  readonly despues: string | null;
}

export function ContextoCambio({ cuenta, cambios = [] }: { readonly cuenta?: string; readonly cambios?: readonly CambioValor[] }) {
  const t = useT(superadminComun);
  return (
    <dl data-testid="contexto-cambio" className="grid gap-x-4 gap-y-2.5 max-md:grid-cols-2">
      {cuenta ? (
        <div>
          <dt className="text-xs text-muted-foreground">{t("superadmin.comun.cambio.cuenta")}</dt>
          <dd className="break-words font-semibold">{cuenta}</dd>
        </div>
      ) : null}
      {cambios.map((c) => {
        const cambia = c.despues !== null && c.despues !== c.antes;
        return (
          <div key={c.id} data-cambia={cambia || undefined}>
            <dt className="text-xs text-muted-foreground">{c.etiqueta}</dt>
            <dd className="flex flex-wrap items-center gap-x-1.5 tabular-nums">
              <span className={cambia ? "text-muted-foreground" : "font-semibold"}>
                <span className="sr-only">{t("superadmin.comun.cambio.hoy")}: </span>
                {c.antes ?? t("superadmin.comun.cambio.sinValor")}
              </span>
              {cambia ? (
                <>
                  <ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="font-semibold">
                    <span className="sr-only">{t("superadmin.comun.cambio.quedara")}: </span>
                    {c.despues}
                  </span>
                </>
              ) : null}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
