// Acciones del Copiloto de restaurantes sobre las filas de una tabla: hoy, pausar o reactivar una promocion desde la respuesta de
// «¿Qué promociones tengo activas…?» (herramienta `promociones`). La accion NO tiene endpoint propio: es el mismo PATCH que usa la pantalla de
// Promociones (`admin-promotions.ts`), con su rol (`promociones.editar`), alcance por sucursal, validacion y bitacora
// (`promocion.activada` / `promocion.desactivada` con el usuario). El boton solo existe para quien puede editar promociones, y el
// componente de @atiende/ui lo ejecuta UNICAMENTE despues de que la persona confirma el dialogo.
import { leerIdioma, traductorCopiloto } from "@atiende/ui";
import { PROMOCION_ACTIVA_NO, PROMOCION_ACTIVA_SI } from "@atiende/domain-restaurantes/data-chat/valores-promocion";
import type { CopilotoAccionFila, CopilotoBloque } from "@atiende/ui";
import { fetchPromotions, setPromotionActive } from "./promotions-client.ts";

export interface AccionesCopilotoDeps {
  readonly fetchImpl: typeof fetch;
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
}

/** Tope de botones por tabla: la respuesta del Copiloto es compacta; el resto se gestiona en la pantalla de Promociones. */
export const MAX_ACCIONES_POR_TABLA = 10;

/** Acciones de una tabla del Copiloto. Solo la tabla de `promociones`, con `codigo` y `activa` legibles en cada fila; nada mas. */
export function accionesCopilotoRestaurantes(deps: AccionesCopilotoDeps): (bloque: CopilotoBloque) => readonly CopilotoAccionFila[] {
  return (bloque) => {
    if (bloque.tool !== "promociones") return [];
    const t = traductorCopiloto(leerIdioma());
    const acciones: CopilotoAccionFila[] = [];
    for (const fila of bloque.rows) {
      const codigo = fila["codigo"];
      const activa = fila["activa"];
      if (typeof codigo !== "string" || !codigo.trim() || (activa !== PROMOCION_ACTIVA_SI && activa !== PROMOCION_ACTIVA_NO)) continue;
      const pausar = activa === PROMOCION_ACTIVA_SI;
      const c = { c: codigo };
      acciones.push({
        id: `promocion:${pausar ? "pausar" : "reactivar"}:${codigo}`,
        etiqueta: t(pausar ? "promoPausar" : "promoReactivar", c),
        titulo: t(pausar ? "promoPausarTitulo" : "promoReactivarTitulo", c),
        descripcion: t(pausar ? "promoPausarDetalle" : "promoReactivarDetalle", c),
        confirmar: t(pausar ? "promoPausarConfirmar" : "promoReactivarConfirmar"),
        tono: pausar ? "danger" : "default",
        async ejecutar() {
          // El id se resuelve al confirmar (la tabla trae el codigo, unico por organizacion), con el estado ACTUAL del servidor.
          const promos = await fetchPromotions(deps.fetchImpl, deps.apiBaseUrl, deps.token, deps.propertyId);
          const promo = promos.find((p) => p.code === codigo);
          if (!promo) throw new Error(t("promoNoExiste", c));
          if (promo.isActive === !pausar) return t("promoYaEstaba", c);
          await setPromotionActive(deps.fetchImpl, deps.apiBaseUrl, deps.token, deps.propertyId, promo.id, !pausar);
          return t(pausar ? "promoPausada" : "promoReactivada", c);
        },
      });
      if (acciones.length >= MAX_ACCIONES_POR_TABLA) break;
    }
    return acciones;
  };
}
