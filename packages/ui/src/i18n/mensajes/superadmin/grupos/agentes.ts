/** Superadmin, grupo «agentes»: Agentes, model ops, taxonomia, acciones, salud, integraciones, paneles, ejecutivo y copiloto. Un PR por grupo edita SOLO este archivo (y su par en en/), sin chocar con los demas. */
import type { superadminAgentes } from "../agentes.ts";
import type { superadminEntradas } from "../entradas.ts";

export interface ModulosSuperadminAgentes {
  readonly superadminAgentes: typeof superadminAgentes;
  readonly superadminEntradas: typeof superadminEntradas;
}
