// Herramientas (server tools) que el agente de voz de restaurantes puede llamar.
// Son las que YA existen en la API: buscar_sucursal_cercana / buscar_producto /
// cotizar_pedido en routes/verticals/restaurantes/voice-tools.ts, y buscar_cliente /
// crear_pedido en routes/verticals/restaurantes/public.ts (ver el comentario de
// cabecera de voice-tools.ts). El contador de ejecuciones NUNCA se fija aquí: sale
// de las conversaciones reales (ver contarEjecuciones).
import { traductorActivo } from "@atiende/ui";
import { restaurantesAgenteVoz } from "@atiende/ui/i18n/restaurantes/agenteVoz";
import type { ConversacionVoz } from "../lib/voz-client.ts";

export interface HerramientaAgente {
  readonly nombre: string;
  readonly titulo: string;
  readonly descripcion: string;
}

const tr = traductorActivo(restaurantesAgenteVoz);

/** Titulo y descripcion para la persona, en el idioma activo; `nombre` es la llave que usa la API. */
function herramienta<N extends "buscar_sucursal_cercana" | "buscar_producto" | "cotizar_pedido" | "buscar_cliente" | "historial_pedidos" | "repetir_pedido" | "crear_pedido">(nombre: N): HerramientaAgente {
  return {
    nombre,
    get titulo() {
      return tr(`restaurantes.agenteVoz.herramienta.${nombre}.titulo`);
    },
    get descripcion() {
      return tr(`restaurantes.agenteVoz.herramienta.${nombre}.descripcion`);
    },
  };
}

export const HERRAMIENTAS_AGENTE: readonly HerramientaAgente[] = [
  herramienta("buscar_sucursal_cercana"),
  herramienta("buscar_producto"),
  herramienta("cotizar_pedido"),
  herramienta("buscar_cliente"),
  herramienta("historial_pedidos"),
  herramienta("repetir_pedido"),
  herramienta("crear_pedido"),
];

export type EjecucionesPorHerramienta =
  | { readonly disponible: false; readonly motivo: string }
  | { readonly disponible: true; readonly llamadas: number; readonly cuentas: Readonly<Record<string, number>> };

/**
 * Cuenta ejecuciones REALES a partir de las conversaciones que el servicio devolvió.
 * Si el servicio no reporta herramientas por conversación, no hay dato: se dice
 * `disponible: false` con el motivo, en vez de mostrar "0 ejecuciones".
 */
export function contarEjecuciones(conversaciones: readonly ConversacionVoz[] | null): EjecucionesPorHerramienta {
  if (conversaciones === null) return { disponible: false, motivo: tr("restaurantes.agenteVoz.herramienta.motivo.sinHistorial") };
  const conDato = conversaciones.filter((c) => c.herramientas !== undefined);
  if (conDato.length === 0) {
    return {
      disponible: false,
      motivo: conversaciones.length === 0 ? tr("restaurantes.agenteVoz.herramienta.motivo.sinConversaciones") : tr("restaurantes.agenteVoz.herramienta.motivo.sinDato"),
    };
  }
  const cuentas: Record<string, number> = {};
  for (const c of conDato) for (const h of c.herramientas ?? []) cuentas[h] = (cuentas[h] ?? 0) + 1;
  return { disponible: true, llamadas: conDato.length, cuentas };
}
