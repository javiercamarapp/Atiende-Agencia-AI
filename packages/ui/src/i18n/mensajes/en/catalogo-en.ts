/**
 * Catalogo en ingles: un chunk APARTE que se descarga solo cuando alguien elige EN (`cargarIdioma("en")`). `satisfies` exige
 * una traduccion por cada modulo de `MODULOS` (y ninguna de mas). Para agregar un modulo: su archivo aqui + una linea abajo.
 */
import type { ModulosTraducidos } from "../index.ts";
import { comunEn } from "./comun.ts";
import { consolaEn } from "./consola.ts";
import { consumoEn } from "./consumo.ts";
import { datosEn } from "./datos.ts";
import { generalEn } from "./general.ts";
import { navEn } from "./nav.ts";
import { notifEn } from "./notif.ts";
import { MODULOS_EN_RESTAURANTES } from "./restaurantes/index.ts";
import { MODULOS_EN_RENTAS } from "./rentas/index.ts";
import { MODULOS_EN_LICITACIONES } from "./licitaciones/index.ts";
import { MODULOS_EN_DESPACHOS } from "./despachos/index.ts";
import { MODULOS_EN_HOTELES } from "./hoteles/index.ts";
import { MODULOS_EN_CITAS } from "./citas/index.ts";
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
  consumo: consumoEn,
  ...MODULOS_EN_RESTAURANTES,
  ...MODULOS_EN_RENTAS,
  ...MODULOS_EN_LICITACIONES,
  ...MODULOS_EN_DESPACHOS,
  ...MODULOS_EN_HOTELES,
  ...MODULOS_EN_CITAS,
  ...MODULOS_EN_SUPERADMIN,
  resumen: resumenEn,
  general: generalEn,
} as const satisfies ModulosTraducidos;
