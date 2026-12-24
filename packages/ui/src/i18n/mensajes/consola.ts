import type { ModuloEs } from "../tipos.ts";

/** Lo propio de cada consola (nombre de la vertical, titulo, carga inicial, vacios y selector de sucursal): solo lo usan los
 * shells de apps/web, asi que viaja con su chunk y no con el de arranque (a diferencia de `shell`, que usan los componentes). */
export const consola = {
  "consola.vertical.restaurantes": "Restaurantes",
  "consola.titulo": "{vertical} · {nombre}",
  "consola.consolaAtiende": "Consola de Atiende",
  "consola.superadmin": "Superadmin",
  "consola.cargandoSucursales": "Cargando sucursales…",
  "consola.cargandoOrganizacion": "Cargando organización…",
  "consola.vacio.sinSucursal": "Este negocio todavía no tiene ninguna sucursal configurada.",
  "consola.vacio.sinOrganizacion": "Esta organización todavía no tiene ninguna property configurada.",
  "consola.selector.sucursal": "Sucursal activa",
  "consola.selector.todoElGrupo": "Todo el grupo",
} as const satisfies ModuloEs;
