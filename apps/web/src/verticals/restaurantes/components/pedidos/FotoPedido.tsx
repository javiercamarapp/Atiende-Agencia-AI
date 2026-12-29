// La comida de un pedido de un vistazo: la foto del primer platillo, cuántos más trae y cómo se entrega. Decorativa: todo va escrito al lado.
import { Bike } from "lucide-react";
import { ShoppingBag } from "@atiende/ui/iconos";
import { FotoPlatillo } from "@atiende/ui";
import type { OrderSummary } from "../../lib/orders-client.ts";

const INSIGNIA = "absolute grid h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-card text-xs font-bold leading-none";

export function FotoPedido({ items, canal, fotos }: { readonly items: OrderSummary["items"]; readonly canal?: OrderSummary["canal"]; readonly fotos: Readonly<Record<string, string>> }) {
  const primero = items[0];
  const Canal = canal === "recoger" ? ShoppingBag : canal === "domicilio" ? Bike : null;
  return (
    <span aria-hidden="true" data-testid="foto-pedido" className="relative block size-12 shrink-0 [&_.foto-platillo]:!size-12 [&_.foto-platillo]:!rounded-xl">
      <FotoPlatillo src={primero ? (fotos[primero.id] ?? null) : null} tamano={56} {...(primero ? { nombre: primero.name } : {})} />
      {items.length > 1 ? <span className={`${INSIGNIA} -right-2 -top-1.5 bg-foreground px-0.5 text-card`}>+{items.length - 1}</span> : null}
      {Canal ? (
        <span className={`${INSIGNIA} -bottom-1.5 -right-2 size-5 bg-primary text-primary-foreground`}>
          <Canal className="size-3" />
        </span>
      ) : null}
    </span>
  );
}
