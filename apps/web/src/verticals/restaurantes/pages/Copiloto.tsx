// Copiloto ("Pregúntale a tus datos") de restaurantes: conecta la pagina generica `CopilotoPage` con la API real
// `/v1/restaurantes/:propertyId/admin/chat-datos` (sesion con refresh de `restaurantesAuthContext`). El alcance
// (organizacion, sucursales, rol) lo decide el servidor a partir del token; aqui solo viaja la sucursal activa en la URL.
import { useMemo } from "react";
import { PageContainer, PageHeader, useI18n } from "@atiende/ui";
import { shell } from "@atiende/ui/i18n/shell";
import { general } from "@atiende/ui/i18n/general";
import { SinPermiso } from "../components/SinPermiso.tsx";
import { apiBaseUrlFromRequestUrl, withAuthRefresh } from "../../../lib/authed-fetch.ts";
import { textoSinAccesoEn } from "../../../lib/copiloto/config/idioma.ts";
import { COPILOTO_RESTAURANTES } from "../../../lib/copiloto/config/restaurantes.ts";
import { consultarEstadoCopiloto, crearTransporteCopiloto } from "../../../lib/copiloto/transporte.ts";
import type { CopilotoTransporteConfig } from "../../../lib/copiloto/transporte.ts";
import { CopilotoPage } from "../../../pages/CopilotoPage.tsx";
import { restaurantesAuthContext } from "../dashboard-client.ts";
import { accionesCopilotoRestaurantes } from "../lib/copiloto-acciones.ts";
import { puedeEn } from "../lib/permisos.ts";
import { urlChatDatosRestaurantes } from "../lib/copiloto-url.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

/** Contesta con ventas y clientes: quien no puede verlas (`ventas.ver`) recibe la explicacion, sin pedirle nada al servidor. */
export function RestaurantesCopilotoPage(props: RestaurantesShellContext) {
  const { t, idioma } = useI18n(general, shell);
  if (puedeEn(props.role, "ventas.ver")) return <CopilotoConAcceso {...props} />;
  return (
    <PageContainer>
      <PageHeader titulo={t("shell.preguntale")} />
      <SinPermiso titulo={t("general.sinAcceso.titulo")} mensaje={textoSinAccesoEn(COPILOTO_RESTAURANTES, idioma)} />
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
