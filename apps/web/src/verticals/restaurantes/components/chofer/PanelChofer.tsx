// Contenedor de la pantalla del chofer (fuera del shell de gestion): «En camino», «Historial del dia» y «Mi perfil». Usa el ambito visual de restaurantes
// (UNI-R0b). Mientras la primera lista nueva no responda bien se muestra `legado` (la vista anterior, sin parpadeo); si el servidor aun no tiene las rutas
// (501/no_implementado/404) se queda en `legado`. «Historial del dia» (efectivo a rendir y lo entregado, endpoint vivo `repartidor/historial-dia`) se
// conserva tal cual hasta que «Hoy» del servidor nuevo cubra el mismo cuadre.
import { useCallback, useState } from "react";
import type { ReactNode } from "react";
import { CompartirUbicacion, UBICACION_AUTORIZADA } from "./CompartirUbicacion.tsx";
import { PageContainer, Tabs, TabsContent, TabsList, TabsTrigger, useT } from "@atiende/ui";
import { restaurantesChofer } from "@atiende/ui/i18n/restaurantes/chofer";
import { CerrarSesionChofer, HistorialDiaTab, MiPerfilTab } from "../RepartidorPestanas.tsx";
import { MisEntregas } from "./MisEntregas.tsx";
import type { MisEntregasProps } from "./MisEntregas.tsx";
import type { LecturaGps } from "../../lib/envio-ubicacion.ts";

export interface PanelChoferProps extends Omit<MisEntregasProps, "onNoDisponible" | "onListaLista" | "posicion" | "onEnEntrega"> {
  /** Vista anterior del chofer: se muestra hasta que la lista nueva responda bien y para siempre si el servidor no tiene las rutas. */
  readonly legado: ReactNode;
  /** Salir de la cuenta desde «Mi perfil». */
  readonly onCerrarSesion?: () => Promise<void>;
}

type Modo = "probando" | "nuevo" | "legado";

export function PanelChofer({ legado, onCerrarSesion, ...conexion }: PanelChoferProps) {
  const t = useT(restaurantesChofer);
  const [modo, setModo] = useState<Modo>("probando");
  const [posicion, setPosicion] = useState<LecturaGps | null>(null);
  const [enEntrega, setEnEntrega] = useState(false);
  const alNoDisponible = useCallback(() => setModo("legado"), []);
  const alListaLista = useCallback(() => setModo((m) => (m === "legado" ? m : "nuevo")), []);

  if (modo === "legado") return <>{legado}</>;

  const panel = (
    // El id solo existe cuando el panel es el visible: en "probando" la vista anterior (legado) trae su propio main#contenido-principal y el oculto no debe duplicarlo.
    <main id={modo === "nuevo" ? "contenido-principal" : undefined} tabIndex={-1} className="min-h-screen bg-background focus:outline-none" hidden={modo !== "nuevo"}>
      <PageContainer padding="default" className="mx-auto max-w-2xl gap-4">
        <h1 className="m-0 font-display text-xl font-semibold text-foreground">{t("restaurantes.chofer.titulo")}</h1>
        {UBICACION_AUTORIZADA && <CompartirUbicacion apiBaseUrl={conexion.apiBaseUrl} token={conexion.token} propertyId={conexion.propertyId} enEntrega={enEntrega} onPosicion={setPosicion} />}
        <Tabs defaultValue="entregas" className="flex flex-col gap-3">
          <TabsList>
            <TabsTrigger value="entregas">{t("restaurantes.chofer.tab.enCamino")}</TabsTrigger>
            <TabsTrigger value="historial">{t("restaurantes.chofer.tab.historial")}</TabsTrigger>
            <TabsTrigger value="perfil">{t("restaurantes.chofer.tab.perfil")}</TabsTrigger>
          </TabsList>
          <TabsContent value="entregas" className="mt-0">
            <MisEntregas {...conexion} onNoDisponible={alNoDisponible} onListaLista={alListaLista} posicion={posicion} onEnEntrega={setEnEntrega} />
          </TabsContent>
          <TabsContent value="historial" className="mt-0">
            <HistorialDiaTab apiBaseUrl={conexion.apiBaseUrl} token={conexion.token} propertyId={conexion.propertyId} {...(conexion.fetchImpl ? { fetchImpl: conexion.fetchImpl } : {})} />
          </TabsContent>
          <TabsContent value="perfil" className="mt-0">
            <MiPerfilTab apiBaseUrl={conexion.apiBaseUrl} token={conexion.token} propertyId={conexion.propertyId} />
            {onCerrarSesion && <CerrarSesionChofer onCerrarSesion={onCerrarSesion} />}
          </TabsContent>
        </Tabs>
      </PageContainer>
    </main>
  );

  // Probando: la vista anterior es la visible y el panel nuevo corre oculto solo para consultar la lista.
  return (
    <>
      {modo === "probando" && legado}
      {panel}
    </>
  );
}
