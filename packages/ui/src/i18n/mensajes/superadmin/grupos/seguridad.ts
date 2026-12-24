/** Superadmin, grupo «seguridad»: Seguridad, privacidad, supresion, accesos denegados y operacion (salud, interruptores e integraciones). Un PR por grupo edita SOLO este archivo (y su par en en/), sin chocar con los demas. */
import type { superadminOperacion } from "../operacion.ts";
import type { superadminSeguridad } from "../seguridad.ts";

export interface ModulosSuperadminSeguridad {
  readonly superadminOperacion: typeof superadminOperacion;
  readonly superadminSeguridad: typeof superadminSeguridad;
}
