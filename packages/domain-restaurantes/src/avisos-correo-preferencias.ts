// Interruptores de CORREO de cada owner/admin (pantalla Avisos): los avisos urgentes y el resumen del dia, por separado. Son dos tipos mas de
// `core.notification_preference` (sin fila = encendido), guardados con la misma funcion que los avisos de la campana. Los lee quien envia:
// `core.correo_destinatarios` (packages/db, 0114). Sin esa funcion no sale ningun correo de estos, asi que el interruptor se declara no disponible.
import type { TenantDbSession } from "@atiende/core-tenancy";
import { isMigrationPendingError, runWithSavepointFallback } from "@atiende/db";
import { AvisosNoDisponiblesError, AvisosPermisoError } from "./avisos-preferencias.ts";

export const CANALES_CORREO = {
  avisos: "restaurantes.correo.avisos_urgentes",
  resumen: "restaurantes.correo.resumen_dia",
} as const;
export type CanalCorreo = keyof typeof CANALES_CORREO;
export const esCanalCorreo = (v: unknown): v is CanalCorreo => typeof v === "string" && Object.hasOwn(CANALES_CORREO, v);

export interface PreferenciasCorreo {
  readonly disponible: boolean;
  readonly avisos: boolean;
  readonly resumen: boolean;
}

/** Preferencias propias (la sesion es la de la persona). `disponible: false` = la base aun no tiene la 0114. */
export async function leerPreferenciasCorreo(session: TenantDbSession, organizationId: string): Promise<PreferenciasCorreo> {
  return runWithSavepointFallback<PreferenciasCorreo>({
    session,
    primary: async () => {
      const lista = (await session.query<{ existe: boolean }>(`select to_regprocedure('core.correo_destinatarios(uuid,text[],uuid,text[])') is not null as existe;`)).rows[0]?.existe === true;
      const { rows } = await session.query<{ tipo: string; enabled: boolean }>(`select tipo, enabled from core.list_notification_preferences($1::uuid, false);`, [organizationId]);
      const encendido = (canal: CanalCorreo) => rows.find((r) => r.tipo === CANALES_CORREO[canal])?.enabled ?? true;
      return { disponible: lista, avisos: encendido("avisos"), resumen: encendido("resumen") };
    },
    isRecoverable: (err) => isMigrationPendingError(err),
    fallback: async () => ({ disponible: false, avisos: true, resumen: true }),
  });
}

export async function guardarPreferenciaCorreo(session: TenantDbSession, organizationId: string, canal: CanalCorreo, enabled: boolean): Promise<void> {
  const previas = await leerPreferenciasCorreo(session, organizationId);
  if (!previas.disponible) throw new AvisosNoDisponiblesError();
  try {
    await session.query(`select core.set_notification_preference($1::uuid, null::uuid, $2, $3::boolean, true);`, [organizationId, CANALES_CORREO[canal], enabled]);
  } catch (err) {
    if ((err as { code?: unknown })?.code === "42501") throw new AvisosPermisoError("No tienes permiso para cambiar este aviso.");
    throw err;
  }
}
