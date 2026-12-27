import { useState } from "react";
import { cn } from "../lib/utils";

/**
 * La moto de lado con las bolsas que lleva: 0, 1, 2 o 3 a la vista (3 = tres o más). Decorativa: el número va escrito al lado. Mientras no exista la imagen
 * de esa carga, se usa la moto de siempre y las bolsas se cuentan en las casillas del viaje.
 */
export function MotoCarga({ bolsas, className }: { readonly bolsas: number; readonly className?: string }) {
  const [sinImagen, setSinImagen] = useState(false);
  const n = Math.max(0, Math.min(3, Math.trunc(bolsas)));
  return (
    <span className={cn("moto-carga", className)} data-testid="moto-carga" data-bolsas={n} aria-hidden="true">
      {sinImagen ? (
        <img src="/images/pase/moto.webp" alt="" width={120} height={120} decoding="async" draggable={false} />
      ) : (
        // Las cuatro se piden de una vez: marcar un pedido cambia la carga sin parpadeo.
        [0, 1, 2, 3].map((i) => <img key={i} src={`/mapa/moto-lateral-${i}.webp`} data-visible={i === n ? "" : undefined} alt="" decoding="async" draggable={false} onError={() => setSinImagen(true)} />)
      )}
    </span>
  );
}
