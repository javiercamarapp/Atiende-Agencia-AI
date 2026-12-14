// i18n ES/EN del menu de superadmin. rutas.ts conserva la etiqueta canonica en espanol (la usan otras pantallas y specs y viaja
// en el bundle de arranque); aqui, que solo importa SuperAdminShell (chunk perezoso), se asocia cada (ruta, etiqueta) con su clave
// del catalogo. La prueba i18n-shell exige que no falte ninguna.
import type { Clave } from "@atiende/ui";

export const CLAVE_RUTA_SUPERADMIN: Readonly<Record<string, Clave>> = {
  "/superadmin|Resumen": "nav.resumen",
  "/superadmin/organizaciones|Cuentas": "nav.cuentas",
  "/superadmin/agentes|Agentes": "nav.agentes",
  "/superadmin/costos-facturacion|Consumo y costos": "nav.consumoCostos",
  "/superadmin/operacion|Operación": "nav.operacion",
  "/superadmin/seguridad|Seguridad": "nav.seguridad",
  "/superadmin/privacidad|Privacidad": "nav.privacidad",
};

/** Clave de una entrada del menu (ruta + etiqueta canonica); `undefined` si nadie la registro (la prueba lo impide). */
export function claveRutaSuperadmin(to: string, label: string): Clave | undefined {
  return CLAVE_RUTA_SUPERADMIN[`${to}|${label}`];
}
