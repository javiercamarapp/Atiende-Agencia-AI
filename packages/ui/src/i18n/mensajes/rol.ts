import type { ModuloEs } from "../tipos.ts";

/** Etiquetas de los roles (tarjeta de cuenta del Sidebar y menu de cuenta movil). */
export const rol = {
  "rol.owner": "Propietario",
  "rol.admin": "Administrador",
  "rol.staff": "Equipo",
  "rol.repartidor": "Repartidor",
} as const satisfies ModuloEs;
