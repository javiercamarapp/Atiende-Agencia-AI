// La cara de una cuenta: hasta tres logos reales de sus sucursales y «+N» con las demás. Sin logos, su inicial.
import { LogoNegocio, useT } from "@atiende/ui";
import { superadminOrganizaciones } from "@atiende/ui/i18n/superadmin/organizaciones";
import type { CaraCuenta } from "../lib/organizaciones.ts";

export function LogosCuenta({ nombre, cara, tamano = 28 }: { readonly nombre: string; readonly cara: CaraCuenta | undefined; readonly tamano?: 28 | 44 }) {
  const logos = cara?.logos.slice(0, 3) ?? [];
  const resto = logos.length > 0 && cara ? cara.total - logos.length : 0;
  return (
    <span aria-hidden="true" data-testid="logos-cuenta" className="inline-flex shrink-0 items-center gap-1">
      {logos.length === 0 ? <LogoNegocio nombre={nombre} tamano={tamano} /> : logos.map((l) => <LogoNegocio key={l} nombre={nombre} logoUrl={l} tamano={tamano} />)}
      {resto > 0 ? <span className="text-xs font-semibold text-muted-foreground">+{resto}</span> : null}
    </span>
  );
}

/** «3 sucursales»; cadena vacía si no se sabe cuántas hay. */
export function useTextoSucursales(): (cara: CaraCuenta | undefined) => string {
  const t = useT(superadminOrganizaciones);
  return (cara) => (cara ? t("superadmin.organizaciones.nSucursales", { count: cara.total }) : "");
}
