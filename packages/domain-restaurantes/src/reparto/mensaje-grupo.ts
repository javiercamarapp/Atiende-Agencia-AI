// Mensaje que el equipo copia y pega en el grupo de repartidores (fase 1, sin WhatsApp al grupo: la API de WhatsApp no publica en grupos).
// Formato del despachador de Pegaso/PYE: primera linea «MARCA PARA COLONIA $MONTO», luego referencia, cobro y costo de envio si lo hay. El nombre y la
// direccion completa del cliente solo vienen cuando la organizacion lo permite: la base (restaurantes.reparto_datos_mensaje, migracion 119) los entrega
// nulos en caso contrario, y esta funcion no los inventa. Pura. Formato de dinero propio (no toca reparto/mensajes.ts).

export interface DatosMensajeGrupo {
  readonly marca: string;
  readonly folio: number | null;
  readonly colonia: string | null;
  readonly referencia: string | null;
  readonly formaPago: string | null;
  /** Estado real de la transferencia: pendiente | por_verificar | verificado (108) | no_llego (196). */
  readonly pagoTransferenciaEstado: string | null;
  readonly total: number;
  readonly pagaCon: number | null;
  /** Costo de envio del pedido; `null` cuando no hay (la tabla de tarifas vive en otro carril). */
  readonly costoEnvio: number | null;
  /** Solo con permiso de la organizacion; si no, `null`. */
  readonly clienteNombre: string | null;
  readonly clienteDireccion: string | null;
}

/** Pesos sin centavos cuando son enteros: «$250», «$1,250.50». */
export function montoGrupo(valor: number): string {
  const entero = Math.round(valor * 100) % 100 === 0;
  return `$${new Intl.NumberFormat("es-MX", { minimumFractionDigits: entero ? 0 : 2, maximumFractionDigits: 2 }).format(valor)}`;
}

function limpio(texto: string | null | undefined, max: number): string | null {
  const t = (texto ?? "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
}

const DESDE_LA_CALLE = /\s+(?:(?:calle|c\.|av|ave|avenida|andador|privada|priv|prol|blvd|boulevard|carretera|carr|km|entre|esq|esquina|num|numero|número|casa|depto|departamento|mz|manzana|lote|lt|cp|c\.p|tel|cel)(?![\p{L}\d])|\d{3}|\d{1,2}[a-z]?\s+(?:x\s+|y\s+)?\d|#).*$/iu;

/** La colonia sin lo que siga de calle o numero. Conserva las que llevan numero en el nombre («5 de Febrero», «Vergel 2»). */
export function coloniaSinDomicilio(colonia: string | null | undefined): string | null {
  return limpio(limpio(colonia, 120)?.replace(DESDE_LA_CALLE, ""), 60);
}

function lineaCobro(d: DatosMensajeGrupo): string {
  const total = montoGrupo(d.total);
  if (d.formaPago === "tarjeta") return `Cobrar ${total} con terminal`;
  if (d.formaPago === "transferencia") {
    if (d.pagoTransferenciaEstado === "verificado") return "Pagado por transferencia: no cobrar";
    if (d.pagoTransferenciaEstado === "no_llego") return `La transferencia de ${total} no ha llegado: pregunta al restaurante antes de entregar`;
    if (d.pagoTransferenciaEstado === "por_verificar") return `Transferencia por verificar: ${total}. El cliente dice que ya pagó; confirma con el restaurante antes de entregar`;
    return `Transferencia por confirmar: ${total}. Confirma con el restaurante antes de entregar`;
  }
  if (d.formaPago === "efectivo") {
    if (d.pagaCon !== null && d.pagaCon > d.total) return `Cobrar ${total} en efectivo (paga con ${montoGrupo(d.pagaCon)}, llevar cambio de ${montoGrupo(d.pagaCon - d.total)})`;
    return `Cobrar ${total} en efectivo`;
  }
  return `Cobrar ${total}`;
}

export function mensajeGrupoRepartidores(d: DatosMensajeGrupo): string {
  const marca = (limpio(d.marca, 60) ?? "PEDIDO").toUpperCase();
  // Sin datos completos solo sale la colonia: una deducida del texto de la direccion puede traer la calle (la 215 ya la corta en la base).
  const colonia = (limpio(d.clienteDireccion === null ? coloniaSinDomicilio(d.colonia) : d.colonia, 60) ?? "COLONIA POR CONFIRMAR").toUpperCase();
  const lineas = [`${marca} PARA ${colonia} ${montoGrupo(d.total)}`];
  if (d.folio !== null) lineas.push(`Pedido #${d.folio}`);
  const referencia = limpio(d.referencia, 240);
  if (referencia) lineas.push(`Referencia: ${referencia}`);
  lineas.push(lineaCobro(d));
  if (d.costoEnvio !== null && d.costoEnvio > 0) lineas.push(`Envío: ${montoGrupo(d.costoEnvio)}`);
  const nombre = limpio(d.clienteNombre, 80);
  const direccion = limpio(d.clienteDireccion, 240);
  if (nombre) lineas.push(`Cliente: ${nombre}`);
  if (direccion) lineas.push(`Dirección: ${direccion}`);
  return lineas.join("\n");
}
