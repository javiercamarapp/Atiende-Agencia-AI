// Encabezado de una pantalla del superadmin que tambien se monta como pestana de otra pagina (`incrustada`): sola, es su PageHeader
// (un solo <h1>); incrustada, solo su descripcion, porque el titulo lo pone la pagina contenedora.
import type { ReactNode } from "react";
import { PageHeader } from "@atiende/ui";

export function EncabezadoPagina({ incrustada, titulo, descripcion, acciones }: { readonly incrustada: boolean; readonly titulo: string; readonly descripcion: string; readonly acciones?: ReactNode }) {
  if (!incrustada) return <PageHeader titulo={titulo} descripcion={descripcion} acciones={acciones} />;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">{descripcion}</p>
      {acciones}
    </div>
  );
}
