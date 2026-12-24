// Los supuestos de un calculo (los manda la API), plegados: estan a la mano sin ocupar la pantalla.
import { useT } from "@atiende/ui";
import { superadminCostos } from "@atiende/ui/i18n/superadmin/costos";

export function ComoSeCalcula({ supuestos }: { readonly supuestos: readonly string[] }) {
  const t = useT(superadminCostos);
  if (supuestos.length === 0) return null;
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="w-fit cursor-pointer font-medium text-foreground">{t("superadmin.costos.comoSeCalcula")}</summary>
      <ul className="mt-2 grid list-disc gap-1 pl-5">
        {supuestos.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
    </details>
  );
}
