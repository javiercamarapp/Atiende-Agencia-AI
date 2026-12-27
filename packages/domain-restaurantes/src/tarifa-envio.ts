// Costo de envio por distancia (migracion 115). Funciones PURAS: sin repositorio ni reloj, para que el servidor (cotizacion y pedido) y el
// panel (vista previa del tabulador) usen exactamente la misma cuenta. apps/web la importa por `@atiende/domain-restaurantes/tarifa-envio`,
// asi que este archivo no importa nada.
//
// Reglas (decision del grupo Sandrito's / Dirty Chicken / Salamanca Express, 14-dic-2026: hasta 4 km $40, +$7 por km adicional, +$10 si llueve):
//   * La distancia se redondea HACIA ARRIBA al km entero (4.1 km se cobra como 5). Antes de redondear se recorta a centesimas, para que el ruido
//     de punto flotante de la formula (4.0000001) no cobre un km de mas.
//   * Hasta los km incluidos (inclusive) se cobra la base; arriba, base + km adicionales x precio por km.
//   * Con el interruptor de lluvia encendido se suma el recargo (si la tarifa lo tiene).
//   * Mas alla del km maximo (comparado con el km ya redondeado) NO hay cobertura: nunca se inventa un precio.
//
// Que distancia recibe: ver `envio-pedido.ts` (linea recta entre la sucursal y el destino por un factor de calles; no la ruta exacta).

/** Tarifa de envio de una sucursal (columnas `envio_*` de branch_detail). Una sucursal sin tarifa no tiene objeto: no cobra envio. */
export interface TarifaEnvio {
  /** Costo hasta `kmIncluidos` (MXN). */
  readonly base: number;
  readonly kmIncluidos: number;
  /** Costo de cada km entero por encima de `kmIncluidos` (MXN). */
  readonly precioKmAdicional: number;
  /** Recargo mientras llueve (MXN). `null` = sin recargo por lluvia. */
  readonly recargoLluvia: number | null;
  /** Tope de cobertura en km. `null` = sin tope. */
  readonly kmMaximo: number | null;
}

export type CargoEnvio =
  | {
      readonly tipo: "cobrar";
      /** Monto total del envio (MXN, centavos). */
      readonly monto: number;
      /** Km enteros con los que se cobro (distancia redondeada hacia arriba). */
      readonly kmCobrados: number;
      /** true si el monto incluye el recargo por lluvia. */
      readonly conLluvia: boolean;
    }
  | { readonly tipo: "fuera_de_cobertura"; readonly kmCobrados: number; readonly kmMaximo: number };

const centavos = (n: number): number => Math.round(n * 100) / 100;

/** Km enteros que se cobran: hacia arriba, tras recortar a centesimas (4.004 km -> 4; 4.01 km -> 5). */
export function kmCobrables(distanciaKm: number): number {
  if (!Number.isFinite(distanciaKm) || distanciaKm < 0) throw new RangeError("La distancia de envío debe ser un número mayor o igual a cero.");
  return Math.ceil(Math.round(distanciaKm * 100) / 100);
}

/** ¿La tarifa tiene valores validos? (no negativos, finitos, km maximo positivo y no menor que los incluidos). Mismo criterio que el CHECK de la 115. */
export function tarifaEnvioValida(t: TarifaEnvio): boolean {
  const noNegativo = (n: number) => Number.isFinite(n) && n >= 0;
  if (!noNegativo(t.base) || !noNegativo(t.kmIncluidos) || !noNegativo(t.precioKmAdicional)) return false;
  if (t.recargoLluvia !== null && !noNegativo(t.recargoLluvia)) return false;
  if (t.kmMaximo !== null && (!Number.isFinite(t.kmMaximo) || t.kmMaximo <= 0 || t.kmMaximo < t.kmIncluidos)) return false;
  return true;
}

/** Cargo de envio para una distancia (km por calles, estimados) y el estado de lluvia de la sucursal. */
export function calcularCargoEnvio(tarifa: TarifaEnvio, distanciaKm: number, lloviendo: boolean): CargoEnvio {
  const km = kmCobrables(distanciaKm);
  if (tarifa.kmMaximo !== null && km > tarifa.kmMaximo) return { tipo: "fuera_de_cobertura", kmCobrados: km, kmMaximo: tarifa.kmMaximo };
  const adicionales = Math.max(0, Math.ceil(km - tarifa.kmIncluidos));
  const conLluvia = lloviendo && tarifa.recargoLluvia !== null && tarifa.recargoLluvia > 0;
  const monto = centavos(tarifa.base + adicionales * tarifa.precioKmAdicional + (conLluvia ? (tarifa.recargoLluvia ?? 0) : 0));
  return { tipo: "cobrar", monto, kmCobrados: km, conLluvia };
}

export interface RenglonTabulador {
  readonly km: number;
  /** `null` = fuera de cobertura en ese km. */
  readonly monto: number | null;
  /** `null` = fuera de cobertura, o la tarifa no tiene recargo por lluvia. */
  readonly montoConLluvia: number | null;
}

/** Tabulador de `desdeKm` a `hastaKm` (km enteros), sin y con lluvia: la vista previa del panel. */
export function tabuladorEnvio(tarifa: TarifaEnvio, desdeKm = 4, hastaKm = 10): readonly RenglonTabulador[] {
  const renglones: RenglonTabulador[] = [];
  for (let km = Math.max(0, Math.floor(desdeKm)); km <= Math.floor(hastaKm); km += 1) {
    const seco = calcularCargoEnvio(tarifa, km, false);
    const mojado = calcularCargoEnvio(tarifa, km, true);
    renglones.push({
      km,
      monto: seco.tipo === "cobrar" ? seco.monto : null,
      montoConLluvia: mojado.tipo === "cobrar" && mojado.conLluvia ? mojado.monto : null,
    });
  }
  return renglones;
}

/** Tarifa y lluvia de una sucursal, como las lee el repositorio. */
export interface ConfigEnvioSucursal {
  /** `null` = la sucursal no cobra envio por distancia. */
  readonly tarifa: TarifaEnvio | null;
  readonly lloviendo: boolean;
  /** Ultimo cambio del interruptor de lluvia (ISO); `null` si nunca se cambio. */
  readonly lluviaCambiadaAt: string | null;
}

/** Estado del interruptor de lluvia despues de cambiarlo. */
export interface LluviaSucursal {
  readonly lloviendo: boolean;
  readonly cambiadaAt: string;
}

/** Envio guardado en un pedido (columnas de la 115). */
export interface EnvioDePedido {
  readonly monto: number;
  readonly distanciaKm: number;
  readonly conLluvia: boolean;
  /** Pedido que pago el viaje de este (migracion 209): entonces `monto` es 0. */
  readonly compartidoConPedido?: string;
}

export interface OrderEnvioInfo extends Omit<EnvioDePedido, "compartidoConPedido"> {
  readonly orderId: string;
  /** Se cancelo el pedido que pagaba el envio de este y nadie lo ha revisado (209). Ausente = nada que revisar o base sin migrar. */
  readonly porRevisar?: true;
}
