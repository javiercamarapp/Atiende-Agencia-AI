import type { Traduccion } from "../../tipos.ts";
import type { rol } from "../rol.ts";

export const rolEn: Traduccion<typeof rol> = {
  "rol.owner": "Owner",
  "rol.admin": "Admin",
  "rol.staff": "Staff",
  "rol.repartidor": "Delivery driver",
};
