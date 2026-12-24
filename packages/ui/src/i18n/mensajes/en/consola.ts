import type { Traduccion } from "../../tipos.ts";
import type { consola } from "../consola.ts";

export const consolaEn: Traduccion<typeof consola> = {
  "consola.vertical.restaurantes": "Restaurants",
  "consola.titulo": "{vertical} · {nombre}",
  "consola.consolaAtiende": "Atiende console",
  "consola.superadmin": "Super admin",
  "consola.cargandoSucursales": "Loading locations…",
  "consola.cargandoOrganizacion": "Loading organization…",
  "consola.vacio.sinSucursal": "This business doesn't have any locations set up yet.",
  "consola.vacio.sinOrganizacion": "This organization isn't set up yet.",
  "consola.selector.sucursal": "Active location",
  "consola.selector.todoElGrupo": "Whole group",
};
