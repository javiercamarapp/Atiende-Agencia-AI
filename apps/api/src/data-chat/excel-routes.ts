// Excel de una respuesta del Copiloto ("Pregúntale a tus datos").
//
//   POST <base>/conversaciones/:conversationId/excel?seq=N  -> application/vnd.openxmlformats-officedocument.spreadsheetml.sheet
//
// MISMA cadena que el reporte PDF (`conTablasDelMensaje` de ./reporte-routes.ts): rol de la vertical (403), conversacion PROPIA (404
// indistinguible si es ajena, de otra organizacion, inexistente o la base no tiene la 0041), limite de uso fail-closed, RE-EJECUCION
// de las herramientas del mensaje con el alcance ACTUAL (cada consulta en SAVEPOINT: la base sin migrar no aborta la transaccion) y
// bitacora de cada consulta. A diferencia del PDF NO usa IA: el libro lleva solo las tablas, asi que su limite es mas holgado.
import type { Hono } from "hono";
import type { CoreAuthHonoEnv } from "@atiende/core-auth";
import { Errors } from "../errors.ts";
import type { AppDeps } from "../deps.ts";
import { logEvent } from "../logger.ts";
import { conTablasDelMensaje, nombreOrganizacion, sinCache, type DescargaConfig, type ReporteRoutesConfig } from "./reporte-routes.ts";
import { construirLibroCopiloto, XLSX_CONTENT_TYPE } from "./reporte-xlsx.ts";

/** Tope del archivo: 4 tablas x 50 filas pesan unos KB; pasarse de aqui indica un fallo. */
export const EXCEL_COPILOTO_MAX_BYTES = 5 * 1024 * 1024;

export const DESCARGA_EXCEL: DescargaConfig = {
  clave: "datachat:excel",
  usuario: { limit: 20, windowMs: 10 * 60_000 },
  organizacion: { limit: 120, windowMs: 60 * 60_000 },
  textos: {
    limite: "Has pedido muchas descargas de Excel en poco tiempo. Espera unos minutos e inténtalo de nuevo.",
    noActivado: "La descarga a Excel todavía no está activada para tu cuenta.",
    noDisponible: "La descarga a Excel todavía no está disponible para tu cuenta.",
    sinCifras: "Esta respuesta no tiene una tabla para descargar en Excel.",
  },
  eventoError: "data_chat_excel_error",
};

function nombreArchivo(vertical: string, ahora: Date): string {
  return `copiloto-${vertical}-${ahora.toISOString().slice(0, 10)}.xlsx`;
}

export function mountExcelRoutes(app: Hono<CoreAuthHonoEnv>, deps: AppDeps, cfg: ReporteRoutesConfig): void {
  app.post(`${cfg.base}/conversaciones/:conversationId/excel`, (c) =>
    conTablasDelMensaje(c, deps, cfg, DESCARGA_EXCEL, async ({ tablas, omitidas, resolved, organizationId, db }) => {
      const organizacion = await nombreOrganizacion(db, organizationId);
      const generadoEn = new Date();
      const bytes = construirLibroCopiloto({ tablas, omitidas, organizacion, generadoEn, zonaHoraria: resolved.scope.timezone });
      if (bytes.byteLength > EXCEL_COPILOTO_MAX_BYTES) throw Errors.payloadTooLarge("El archivo excede el tamaño máximo permitido.");

      logEvent(c, "info", "data_chat_excel", { vertical: cfg.vertical, tablas: tablas.length, omitidas: omitidas.length, bytes: bytes.byteLength });
      sinCache(c);
      c.header("content-type", XLSX_CONTENT_TYPE);
      c.header("content-disposition", `attachment; filename="${nombreArchivo(cfg.vertical, generadoEn)}"`);
      return c.body(bytes as unknown as ArrayBuffer);
    }),
  );
}
