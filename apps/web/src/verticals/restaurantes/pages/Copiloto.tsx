// Copiloto ("Pregúntale a tus datos") de restaurantes: conecta la pagina generica `CopilotoPage` con la API real
// `/v1/restaurantes/:propertyId/admin/chat-datos` (sesion con refresh de `restaurantesAuthContext`). El alcance
// (organizacion, sucursales, rol) lo decide el servidor a partir del token; aqui solo viaja la sucursal activa en la URL.
import { useMemo } from "react";
import { Lock } from "lucide-react";
import { EstadoVacio, PageContainer, SeccionFijadosCopiloto, useI18n } from "@atiende/ui";
import { general } from "@atiende/ui/i18n/general";
import { apiBaseUrlFromRequestUrl, withAuthRefresh } from "../../../lib/authed-fetch.ts";
import { textoSinAccesoEn } from "../../../lib/copiloto/config/idioma.ts";
import { COPILOTO_RESTAURANTES } from "../../../lib/copiloto/config/restaurantes.ts";
import { crearClienteFijados } from "../../../lib/copiloto/fijados.ts";
import { consultarEstadoCopiloto, crearTransporteCopiloto } from "../../../lib/copiloto/transporte.ts";
import type { CopilotoTransporteConfig } from "../../../lib/copiloto/transporte.ts";
import { CopilotoPage } from "../../../pages/CopilotoPage.tsx";
import { restaurantesAuthContext } from "../dashboard-client.ts";
import { accionesCopilotoRestaurantes } from "../lib/copiloto-acciones.ts";
import { puedeEn } from "../lib/permisos.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

export function urlChatDatosRestaurantes(apiBaseUrl: string, propertyId: string): string {
  return `${apiBaseUrl}/v1/restaurantes/${encodeURIComponent(propertyId)}/admin/chat-datos`;
}

/** Contesta con ventas y clientes: quien no puede verlas (`ventas.ver`) recibe la explicacion, sin pedirle nada al servidor. */
export function RestaurantesCopilotoPage(props: RestaurantesShellContext) {
  const { t, idioma } = useI18n(general);
  if (puedeEn(props.role, "ventas.ver")) return <CopilotoConAcceso {...props} />;
  return (
    <PageContainer>
      <EstadoVacio icon={Lock} titulo={t("general.sinAcceso.titulo")} mensaje={textoSinAccesoEn(COPILOTO_RESTAURANTES, idioma)} tituloNivel1 />
    </PageContainer>
  );
}

function CopilotoConAcceso({ apiBaseUrl, token, propertyId, orgSlug, role }: RestaurantesShellContext) {
  const cfg = useMemo<CopilotoTransporteConfig>(() => {
    const baseUrl = urlChatDatosRestaurantes(apiBaseUrl, propertyId);
    const fetchImpl: typeof fetch = (...args) => fetch(...args);
    return {
      baseUrl,
      fetchImpl,
      token,
      conAuth: (hacer) => withAuthRefresh(fetchImpl, apiBaseUrlFromRequestUrl(baseUrl), restaurantesAuthContext(), token, hacer),
    };
  }, [apiBaseUrl, propertyId, token]);
  // Quien puede editar promociones ve, bajo la tabla de promociones, «Pausar / Reactivar» (confirmacion + PATCH real con bitacora).
  const puedeEditarPromos = puedeEn(role, "promociones.editar");
  const transporte = useMemo(() => {
    const base = crearTransporteCopiloto(cfg);
    return puedeEditarPromos ? { ...base, accionesDeBloque: accionesCopilotoRestaurantes({ fetchImpl: cfg.fetchImpl, apiBaseUrl, token, propertyId }) } : base;
  }, [cfg, puedeEditarPromos, apiBaseUrl, token, propertyId]);

  return (
    <CopilotoPage
      config={COPILOTO_RESTAURANTES}
      transporte={transporte}
      consultarEstado={(senal) => consultarEstadoCopiloto(cfg, senal)}
      propertyId={propertyId}
      orgSlug={orgSlug}
    />
  );
}

/** Lo minimo que necesita el tablero de fijados del contexto del shell (la pagina de Resumen lo pasa tal cual). */
export type RestaurantesFijadosCopilotoProps = Pick<RestaurantesShellContext, "apiBaseUrl" | "token" | "propertyId" | "orgSlug">;

/** Tablero de fijados del Copiloto para la pagina de Resumen (si el rol no tiene Copiloto el servidor responde 403 y la seccion no se pinta). */
export function RestaurantesFijadosCopiloto({ apiBaseUrl, token, propertyId, orgSlug }: RestaurantesFijadosCopilotoProps) {
  const cliente = useMemo(() => {
    const baseUrl = urlChatDatosRestaurantes(apiBaseUrl, propertyId);
    const fetchImpl: typeof fetch = (...args) => fetch(...args);
    return crearClienteFijados({ baseUrl, fetchImpl, token, conAuth: (hacer) => withAuthRefresh(fetchImpl, apiBaseUrlFromRequestUrl(baseUrl), restaurantesAuthContext(), token, hacer) });
  }, [apiBaseUrl, propertyId, token]);
  return <SeccionFijadosCopiloto cliente={cliente} rutaCopiloto={`/restaurantes/${encodeURIComponent(orgSlug)}/copiloto`} />;
}
