import { useState } from "react";
import { Utensils } from "lucide-react";

/** Foto real del catálogo. Sin foto, o si falla: cuadro gris con cubiertos; nunca un render. Decorativa: el nombre va al lado. */
export function FotoPlatillo({ src, tamano = 40 }: { readonly src: string | null; readonly tamano?: 40 | 56 }) {
  const [rota, setRota] = useState<string | null>(null);
  return (
    <span className="foto-platillo" data-tamano={tamano} data-testid="foto-platillo" aria-hidden="true">
      {src && rota !== src ? <img src={src} width={tamano} height={tamano} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setRota(src)} /> : <Utensils />}
    </span>
  );
}
