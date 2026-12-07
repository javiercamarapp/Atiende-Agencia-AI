// «OrderHub · Xpedidos» (POS Xetux): tipos del cuerpo que acepta el API publico y de la configuracion por sucursal.
// Fuente: documentacion de integracion de pedidos de OrderHub (POST /api/public/xpedidos/send). Los montos van en PESOS.

/** Unicos destinos permitidos. No son configurables: una sucursal solo aporta su `branch_code`. */
export const ORDERHUB_HOST_ENVIO = "orderhub.xetuxbi.com";
export const ORDERHUB_HOST_CATALOGO = "apiservices.xetuxcloud.com";

export interface PayformIdsOrderHub {
  /** Id de la forma de pago del POS para efectivo. null = sin capturar. */
  readonly efectivo: number | null;
  readonly tarjeta: number | null;
}

/** Configuracion de una sucursal YA descifrada. Solo vive en memoria durante el envio: nunca se registra ni se serializa. */
export interface ConfigOrderHubSucursal {
  readonly organizationId: string;
  readonly propertyId: string;
  readonly branchCode: string;
  readonly keyXpedidos: string;
  readonly token: string;
  readonly payformIds: PayformIdsOrderHub;
  readonly activa: boolean;
}

export interface AdicionalXpedidos {
  readonly id: number;
  readonly name: string;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly taxValue: number;
}

export interface LineaXpedidos {
  readonly id: number;
  readonly product: { readonly id: number; readonly name: string };
  readonly notes: string;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly remove?: readonly { readonly id: number; readonly name: string }[];
  readonly additionals: readonly AdicionalXpedidos[];
}

export interface OrdenXpedidos {
  readonly id: string;
  readonly shortId: string;
  readonly trackingNumber: string;
  readonly trackingShort: string;
  readonly comments: string;
  /** ISO 8601. */
  readonly createdAt: string;
  readonly totalDiscount: number;
  readonly tip: number;
  readonly shippingCost: number;
  readonly payment: { readonly id: number; readonly type: "cash" | "card"; readonly amount: number };
  readonly customer: {
    readonly firstName: string;
    readonly lastName: string;
    readonly email: string;
    readonly phone: string;
    readonly addressStreet: string;
    readonly addressHome: string;
  };
  readonly body: readonly LineaXpedidos[];
}

export interface CuerpoXpedidos {
  readonly keyXpedidos: string;
  readonly external_order_id: string;
  readonly orders: readonly OrdenXpedidos[];
  readonly ordersCount: number;
  /** AAAAMMDDhhmmss en la hora local de la sucursal. */
  readonly dateSynch: number;
}

/** Llave del mapa producto -> item del POS: `<productId>|<variante>` (variante vacia = el producto tal cual). */
export function llaveMapaOrderHub(productId: string, variante: string | null | undefined): string {
  return `${productId}|${variante ?? ""}`;
}
