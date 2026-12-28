// Encabezado de una pantalla del superadmin que tambien se monta como pestana de otra pagina (`incrustada`): sola, es su PageHeader
// (un solo <h1>); incrustada, su frase y sus botones viajan al encabezado de la pagina contenedora, sin repetir otro renglon debajo.
import { createContext, useContext, useLayoutEffect } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { PageHeader } from "@atiende/ui";

/** Los huecos del encabezado que ofrece `PaginaConPestanas`. */
export const HuecosEncabezado = createContext<{ readonly frase: HTMLElement | null; readonly botones: HTMLElement | null; readonly setPropia: (si: boolean) => void } | null>(null);

export function EncabezadoPagina({ incrustada, titulo, descripcion, acciones }: { readonly incrustada: boolean; readonly titulo: string; readonly descripcion: string; readonly acciones?: ReactNode }) {
  const huecos = useContext(HuecosEncabezado);
  const setPropia = incrustada ? huecos?.setPropia : undefined;
  useLayoutEffect(() => {
    if (!setPropia) return undefined;
    setPropia(true);
    return () => setPropia(false);
  }, [setPropia]);
  if (!incrustada) return <PageHeader titulo={titulo} descripcion={descripcion} acciones={acciones} />;
  if (huecos)
    return (
      <>
        {huecos.frase ? createPortal(descripcion, huecos.frase) : null}
        {huecos.botones && acciones ? createPortal(acciones, huecos.botones) : null}
      </>
    );
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">{descripcion}</p>
      {acciones}
    </div>
  );
}
