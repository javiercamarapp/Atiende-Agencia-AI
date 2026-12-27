/**
 * Catalogo en ingles: un chunk APARTE que se descarga solo cuando alguien elige EN (`cargarIdioma("en")`). `satisfies` exige
 * una traduccion por cada modulo de `MODULOS` (y ninguna de mas). Para agregar un modulo: su archivo aqui + una linea abajo.
 */
import type { ModulosTraducidos } from "../index.ts";
import { comunEn } from "./comun.ts";
import { consolaEn } from "./consola.ts";
import { datosEn } from "./datos.ts";
import { generalEn } from "./general.ts";
import { graficasEn } from "./graficas.ts";
import { cuentaEn } from "./cuenta.ts";
import { navEn } from "./nav.ts";
import { notifEn } from "./notif.ts";
import { MODULOS_EN_RESTAURANTES } from "./restaurantes/index.ts";
import { MODULOS_EN_SUPERADMIN } from "./superadmin/index.ts";
import { resumenEn } from "./resumen.ts";
import { rolEn } from "./rol.ts";
import { shellEn } from "./shell.ts";
import { waMetaEn } from "./waMeta.ts";

export const MODULOS_EN = {
  comun: comunEn,
  nav: navEn,
  shell: shellEn,
  rol: rolEn,
  consola: consolaEn,
  notif: notifEn,
  datos: datosEn,
  waMeta: waMetaEn,
  ...MODULOS_EN_RESTAURANTES,
  ...MODULOS_EN_SUPERADMIN,
  resumen: resumenEn,
  general: generalEn,
  graficas: graficasEn,
  cuenta: cuentaEn,
} as const satisfies ModulosTraducidos;
