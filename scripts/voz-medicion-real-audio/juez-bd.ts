// Lo que el juez del arnes recibe de la base de datos (puro, sin red). El nombre del cliente se juzga con el que quedo GUARDADO en el pedido: la transcripcion del agente es
// un segundo reconocimiento de voz hecho por el arnes sobre el audio del agente y deforma nombres propios («Ana Prueba» -> «Ana Ureña», «García Lavín» -> «García Labín»).

export interface FilaPedido {
  readonly total: number;
  readonly canal: string;
  readonly customer_address?: string | null;
  readonly customer_name?: string | null;
  readonly items: readonly { readonly quantity: number; readonly name: string; readonly price: number }[];
}

export interface PedidoParaJuez {
  readonly total: number;
  readonly canal: string;
  readonly direccion: string | null;
  readonly nombre: string | null;
  readonly items: string[];
}

export function pedidosParaJuez(orders: readonly FilaPedido[]): PedidoParaJuez[] {
  return orders.map((o) => ({ total: o.total, canal: o.canal, direccion: o.customer_address ?? null, nombre: typeof o.customer_name === "string" && o.customer_name.trim() !== "" ? o.customer_name : null, items: o.items.map((i) => `${i.quantity}x ${i.name}@${i.price}`) }));
}

/** Parrafo que se agrega a las instrucciones del juez. */
export const NOTA_JUEZ_NOMBRE =
  "El NOMBRE del cliente se juzga con el campo `nombre` de la BD (el que quedo guardado en el pedido), no con como aparece en la transcripcion del agente: esa transcripcion la hace el arnes sobre el audio y deforma nombres propios. " +
  "Si el `nombre` de la BD coincide con el que dio el cliente (se aceptan diferencias de acentos o de mayusculas), el nombre esta bien aunque la transcripcion diga otra cosa; si la BD tiene otro nombre, es un error de datos real (causa ruido_stt).";
