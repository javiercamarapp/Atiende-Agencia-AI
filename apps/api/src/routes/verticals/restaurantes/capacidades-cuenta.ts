// Que tiene contratado o configurado la cuenta, para que el panel no muestre «Voz» ni «Transferencia» a quien no las usa. Son señales reales, nunca una lista
// de clientes. Un campo AUSENTE = no se sabe (base sin la migracion, lectura fallida, agente sin configurar): el panel sigue mostrando todo como antes.
//   voz             alguna sucursal con el agente de voz encendido o con instrucciones/saludo propios (`branch_voice_config`). La fila que siembra el alta
//                   (apagada y vacia) no cuenta como configurada.
//   vozActiva       alguna sucursal con el agente de voz ENCENDIDO: solo entonces el Inicio habla de llamadas.
//   whatsapp        la cuenta o alguna sucursal tiene un numero de WhatsApp conectado.
//   transferencias  la misma regla que aplica el agente al cobrar (`aceptaTransferencia`: el perfil de la cuenta) o datos bancarios ya capturados.
// Son lecturas de la pantalla, no permisos: los endpoints de voz y transferencia siguen decidiendo por rol.
import { aceptaTransferencia, descripcionSeguraDeError } from "@atiende/domain-restaurantes";
import type { RestaurantesRepository } from "@atiende/domain-restaurantes";
import type { AppDeps } from "../../../deps.ts";

export interface CapacidadesDeCuenta {
  readonly voz?: boolean;
  readonly vozActiva?: boolean;
  readonly whatsapp?: boolean;
  readonly transferencias?: boolean;
}

async function leerVoz(deps: AppDeps, propertyIds: readonly string[]): Promise<{ readonly voz: boolean; readonly vozActiva: boolean } | undefined> {
  const { vozRepo } = deps;
  if (!vozRepo) return undefined;
  // Sesion de sistema: la configuracion de voz solo la leen owner/admin y aqui unicamente sale un si/no de la cuenta a la que la persona YA pertenece.
  return deps.engine.withAppSession({ userId: null }, async (db) => {
    const repo = vozRepo(db);
    let configurada = false;
    for (const id of propertyIds) {
      const { disponible, valor } = await repo.getConfig(id);
      if (!disponible) return undefined;
      if (valor.habilitado) return { voz: true, vozActiva: true };
      configurada ||= valor.comportamiento.trim() !== "" || valor.mensajeInicial.trim() !== "";
    }
    return { voz: configurada, vozActiva: false };
  });
}

async function tieneWhatsapp(repo: RestaurantesRepository, organizationId: string): Promise<boolean> {
  return (await repo.getWhatsappChannelConfig(organizationId)).phoneNumberId !== null || (await repo.listWhatsappBranchChannels(organizationId)).length > 0;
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

async function oDesconocido<T>(que: string, leer: () => Promise<T | undefined>): Promise<T | undefined> {
  try {
    return await leer();
  } catch (err) {
    console.warn(JSON.stringify({ level: "warn", event: "restaurantes_capacidad_no_leida", que, message: descripcionSeguraDeError(err) }));
    return undefined;
  }
}

export async function leerCapacidadesDeCuenta(deps: AppDeps, repo: RestaurantesRepository, organizationId: string, propertyIds: readonly string[]): Promise<CapacidadesDeCuenta> {
  const voz = await oDesconocido("voz", () => leerVoz(deps, propertyIds));
  const whatsapp = await oDesconocido("whatsapp", () => tieneWhatsapp(repo, organizationId));
  const transferencias = await oDesconocido("transferencias", () => recibeTransferencias(repo, organizationId, propertyIds));
  return { ...(voz ?? {}), ...(whatsapp !== undefined ? { whatsapp } : {}), ...(transferencias !== undefined ? { transferencias } : {}) };
}
