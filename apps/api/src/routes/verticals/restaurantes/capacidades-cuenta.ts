// Que tiene contratado o configurado la cuenta, para que el panel no muestre «Voz» ni «Transferencia» a quien no las usa. Son señales reales, nunca una lista
// de clientes. Un campo AUSENTE = no se sabe (base sin la migracion, lectura fallida, agente sin configurar): el panel sigue mostrando todo como antes.
//   voz             alguna sucursal con el agente de voz encendido o con instrucciones/saludo propios (`branch_voice_config`). La fila que siembra el alta
//                   (apagada y vacia) no cuenta como configurada.
//   transferencias  la misma regla que aplica el agente al cobrar (`aceptaTransferencia`: el perfil de la cuenta) o datos bancarios ya capturados.
// Son lecturas de la pantalla, no permisos: los endpoints de voz y transferencia siguen decidiendo por rol.
import { aceptaTransferencia, descripcionSeguraDeError } from "@atiende/domain-restaurantes";
import type { RestaurantesRepository } from "@atiende/domain-restaurantes";
import type { AppDeps } from "../../../deps.ts";

export interface CapacidadesDeCuenta {
  readonly voz?: boolean;
  readonly transferencias?: boolean;
}

async function tieneVoz(deps: AppDeps, propertyIds: readonly string[]): Promise<boolean | undefined> {
  const { vozRepo } = deps;
  if (!vozRepo) return undefined;
  // Sesion de sistema: la configuracion de voz solo la leen owner/admin y aqui unicamente sale un si/no de la cuenta a la que la persona YA pertenece.
  return deps.engine.withAppSession({ userId: null }, async (db) => {
    const repo = vozRepo(db);
    for (const id of propertyIds) {
      const { disponible, valor } = await repo.getConfig(id);
      if (!disponible) return undefined;
      if (valor.habilitado || valor.comportamiento.trim() !== "" || valor.mensajeInicial.trim() !== "") return true;
    }
    return false;
  });
}

async function recibeTransferencias(repo: RestaurantesRepository, organizationId: string, propertyIds: readonly string[]): Promise<boolean | undefined> {
  let configurado = false;
  for (const entryPropertyId of propertyIds) {
    if (await aceptaTransferencia(repo, { organizationId, channel: "whatsapp", entryPropertyId })) return true;
    configurado ||= (await repo.findWhatsAppAgentConfig(organizationId, entryPropertyId)) !== null;
  }
  const datos = await repo.leerDatosTransferencia?.(organizationId, null);
  if (datos?.disponible && datos.texto !== null) return true;
  return configurado ? false : undefined;
}

async function oDesconocido(que: string, leer: () => Promise<boolean | undefined>): Promise<boolean | undefined> {
  try {
    return await leer();
  } catch (err) {
    console.warn(JSON.stringify({ level: "warn", event: "restaurantes_capacidad_no_leida", que, message: descripcionSeguraDeError(err) }));
    return undefined;
  }
}

export async function leerCapacidadesDeCuenta(deps: AppDeps, repo: RestaurantesRepository, organizationId: string, propertyIds: readonly string[]): Promise<CapacidadesDeCuenta> {
  const voz = await oDesconocido("voz", () => tieneVoz(deps, propertyIds));
  const transferencias = await oDesconocido("transferencias", () => recibeTransferencias(repo, organizationId, propertyIds));
  return { ...(voz !== undefined ? { voz } : {}), ...(transferencias !== undefined ? { transferencias } : {}) };
}
