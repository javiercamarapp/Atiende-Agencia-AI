// Pedidos importados de antes de Atiende. Tres reglas y un solo lugar para las tres:
//  - los de plataforma (Rappi, Uber Eats, DiDi) no son venta directa: su venta entra por las liquidaciones importadas y se sumaria dos veces;
//  - los de WhatsApp sin detalle traen un renglon de relleno («Pedido histórico (WhatsApp)») que no es un platillo: ni el agente ni el panel lo muestran;
//  - los tomo su personal, aunque digan `source = 'whatsapp'`: cuentan como venta, nunca como venta del agente.
import type { PersistedOrderItem } from "./types.ts";

/** Valores de `orders.source` que son plataforma. El CHECK de la 118 admite hoy `rappi` y `uber`; los otros dos quedan previstos. */
export const FUENTES_PLATAFORMA = ["rappi", "uber", "uber_eats", "didi"] as const;

export function esFuentePlataforma(source: string | null | undefined): boolean {
  return (FUENTES_PLATAFORMA as readonly string[]).includes(source ?? "");
}

/** La misma lista como literal SQL (constante del codigo, nunca texto de fuera). Debe coincidir con la migracion 200. */
export const SQL_FUENTES_PLATAFORMA = `('${FUENTES_PLATAFORMA.join("', '")}')`;

const RENGLON_HISTORICO = /^\s*pedido hist[oó]rico/i;
/** El mismo patron para `!~*` en PostgreSQL. Debe coincidir con la migracion 200. */
export const SQL_PATRON_RENGLON_HISTORICO = "^\\s*pedido hist[oó]rico";

export function esRenglonHistorico(nombre: string | null | undefined): boolean {
  return RENGLON_HISTORICO.test(nombre ?? "");
}

/** Los renglones que si son platillos (vacio si el pedido se importo sin detalle). */
export function renglonesConDetalle<T extends Pick<PersistedOrderItem, "name">>(items: readonly T[]): readonly T[] {
  return items.some((i) => esRenglonHistorico(i.name)) ? items.filter((i) => !esRenglonHistorico(i.name)) : items;
}

/** Solo los pedidos que tienen algun platillo, ya sin el renglon de relleno. */
export function pedidosConDetalle<T extends { readonly items: readonly PersistedOrderItem[] }>(pedidos: readonly T[]): readonly T[] {
  return pedidos.map((p) => ({ ...p, items: renglonesConDetalle(p.items) })).filter((p) => p.items.length > 0);
}

/** Motivo del primer evento de un pedido cargado del historial (`order_status_events.motivo`). */
export const MOTIVO_IMPORTACION_HISTORICA = "importacion_historica";

/** Condicion SQL «este pedido se importo del historial» sobre `restaurantes.orders <alias>`. Corre con la RLS de quien consulta. */
export const sqlEsImportado = (alias: string): string =>
  `exists (select 1 from restaurantes.order_status_events ev where ev.order_id = ${alias}.id and ev.motivo = '${MOTIVO_IMPORTACION_HISTORICA}')`;

/** Lo mismo sin base de datos: la carga deja la procedencia al principio de las notas. */
export const esPedidoImportado = (p: { readonly notes?: string | null }): boolean => /^\s*pedido hist[oó]rico importado/i.test(p.notes ?? "");
