// Lo que comparten las dos pantallas del repartidor (la del panel y la anterior), para que orden y palabras sean los mismos: navegar y llamar en una fila
// arriba, y cuánto efectivo trae.
import { LogoServicio } from "../../../../components/LogoServicio.tsx";
import { Banknote, Phone } from "@atiende/ui/iconos";
import { Button, cn, formatMoney, useT } from "@atiende/ui";
import { restaurantesChofer } from "@atiende/ui/i18n/restaurantes/chofer";

/** Tres acciones en una fila a 390 px: ícono arriba y texto de 12 px abajo, 56 px de alto. */
const BOTON_ALTO = "h-14 w-full flex-col gap-0.5 px-1 text-xs";

const APPS_PARA_NAVEGAR = [
  { app: "Google Maps", enlace: "google", aria: "restaurantes.chofer.tarjeta.navegarGoogleAria" },
  { app: "Waze", enlace: "waze", aria: "restaurantes.chofer.tarjeta.navegarWazeAria" },
] as const;

export interface NavegarYLlamarProps {
  /** Número del pedido (o el nombre del cliente en un servidor que no lo manda), para el lector. */
  readonly numero: string;
  /** `waze` falta cuando el cliente mandó un enlace corto de Google, que Waze no abre. */
  readonly navegar: { readonly google: string; readonly waze: string | null } | null;
  readonly ocupado: boolean;
  readonly llamando: boolean;
  readonly onLlamar: () => void;
}

export function NavegarYLlamar({ numero, navegar, ocupado, llamando, onLlamar }: NavegarYLlamarProps) {
  const t = useT(restaurantesChofer);
  const apps = APPS_PARA_NAVEGAR.flatMap((a) => (navegar?.[a.enlace] ? [{ ...a, href: navegar[a.enlace]! }] : []));
  return (
    <div className={cn("grid gap-2", apps.length === 2 ? "grid-cols-3" : apps.length === 1 ? "grid-cols-2" : "grid-cols-1")}>
      {apps.map(({ app, href, aria }) =>
        ocupado ? (
          <Button key={app} type="button" variant="outline" className={BOTON_ALTO} disabled>
            <LogoServicio nombre={app} tam="s" />
            {app}
          </Button>
        ) : (
          <Button key={app} asChild variant="outline" className={BOTON_ALTO}>
            <a href={href} target="_blank" rel="noreferrer" aria-label={t(aria, { numero })}>
              <LogoServicio nombre={app} tam="s" />
              {app}
            </a>
          </Button>
        ),
      )}
      <Button type="button" variant="outline" className={apps.length > 0 ? BOTON_ALTO : "h-14 w-full"} disabled={ocupado} loading={llamando} aria-label={t("restaurantes.chofer.tarjeta.llamarAria", { numero })} onClick={onLlamar}>
        <Phone />
        {t("restaurantes.chofer.llamar")}
      </Button>
    </div>
  );
}

/** Efectivo de lo entregado hoy: solo lo marcado en efectivo (lo suma el servidor). `null` = el servidor no lo sabe; se dice, no se pone $0. */
export function EfectivoQueTraes({ entregas, efectivo }: { readonly entregas: number; readonly efectivo: number | null }) {
  const t = useT(restaurantesChofer);
  return (
    <div className="card flex items-center gap-3 px-[18px] py-3" data-testid="efectivo-que-traes">
      <Banknote className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
      <p className="m-0 min-w-0 flex-1">
        <span className="block text-base text-foreground">{t("restaurantes.chofer.efectivo.traes")}</span>
        <span className="block text-sm text-muted-foreground">{t("restaurantes.chofer.efectivo.nota", { count: entregas })}</span>
      </p>
      <b className={efectivo === null ? "text-sm font-normal text-muted-foreground" : "font-display text-xl font-semibold tabular-nums text-foreground"}>
        {efectivo === null ? t("restaurantes.chofer.efectivo.sinDato") : `$${formatMoney(efectivo)}`}
      </b>
    </div>
  );
}
