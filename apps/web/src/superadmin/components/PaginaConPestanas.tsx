// Pagina del superadmin que junta varias pantallas en pestanas. Cada pestana MONTA la pantalla existente con `incrustada` (sin h1
// propio), sin duplicar su logica, sus permisos ni sus confirmaciones. La pestana activa vive en la URL (`?tab=`) para poder
// enlazarla y para que las rutas viejas redirijan a su pestana; un valor desconocido cae en la primera.
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { PageContainer, PageHeader, Tabs, TabsContent, TabsList, TabsTrigger, useT } from "@atiende/ui";
import { superadminPaginas } from "@atiende/ui/i18n/superadmin/paginas";
import { HuecosEncabezado } from "./EncabezadoPagina.tsx";

export interface PestanaPagina {
  readonly valor: string;
  readonly etiqueta: string;
  readonly contenido: ReactNode;
}

/** La pestana pedida en `?tab=`, o la primera si no existe. */
export function pestanaActiva(pestanas: readonly Pick<PestanaPagina, "valor">[], valor: string | null): string {
  return pestanas.find((p) => p.valor === valor)?.valor ?? pestanas[0]?.valor ?? "";
}

export function PaginaConPestanas({
  titulo,
  descripcion,
  acciones,
  cabecera,
  pestanas,
}: {
  readonly titulo: string;
  readonly descripcion: string;
  readonly acciones?: ReactNode;
  /** Bloque entre el encabezado y las pestanas (p. ej. indicadores comunes a todas). */
  readonly cabecera?: ReactNode;
  readonly pestanas: readonly PestanaPagina[];
}) {
  const t = useT(superadminPaginas);
  const [params, setParams] = useSearchParams();
  const activa = pestanaActiva(pestanas, params.get("tab"));
  const lista = useRef<HTMLDivElement>(null);
  // La pestana puede traer su propia frase y sus botones: van en el encabezado de la pagina, no en otro renglon.
  const [frase, setFrase] = useState<HTMLElement | null>(null);
  const [botones, setBotones] = useState<HTMLElement | null>(null);
  const [propia, setPropia] = useState(false);
  const huecos = useMemo(() => ({ frase, botones, setPropia }), [frase, botones]);
  // En el celular la fila se desplaza: la pestana abierta por enlace siempre queda a la vista.
  useEffect(() => {
    lista.current?.querySelector("[data-state=active]")?.scrollIntoView?.({ block: "nearest", inline: "center" });
  }, [activa]);

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      <PageHeader
        titulo={titulo}
        descripcion={
          <>
            <span ref={setFrase} />
            {propia ? null : descripcion}
          </>
        }
        acciones={
          <>
            {acciones}
            <span ref={setBotones} className="contents" />
          </>
        }
      />
      {cabecera}
      <Tabs value={activa} onValueChange={(v) => setParams({ tab: pestanaActiva(pestanas, v) }, { replace: true })} className="grid gap-2.5">
        <TabsList ref={lista} aria-label={t("superadmin.paginas.secciones", { pagina: titulo })}>
          {pestanas.map((p) => (
            <TabsTrigger key={p.valor} value={p.valor}>
              {p.etiqueta}
            </TabsTrigger>
          ))}
        </TabsList>
        {pestanas.map((p) => (
          <TabsContent key={p.valor} value={p.valor} className="mt-0">
            <HuecosEncabezado.Provider value={huecos}>{p.contenido}</HuecosEncabezado.Provider>
          </TabsContent>
        ))}
      </Tabs>
    </PageContainer>
  );
}
