// Tablero de fijados de «Pregúntale» en el Inicio. Vive fuera de la pagina de Pregúntale para que el Inicio no descargue la conversacion completa.
import { useMemo } from "react";
import { SeccionFijadosCopiloto } from "@atiende/ui";
import { apiBaseUrlFromRequestUrl, withAuthRefresh } from "../../../lib/authed-fetch.ts";
import { crearClienteFijados } from "../../../lib/copiloto/fijados.ts";
import { restaurantesAuthContext } from "../dashboard-client.ts";
import { urlChatDatosRestaurantes } from "../lib/copiloto-url.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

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
