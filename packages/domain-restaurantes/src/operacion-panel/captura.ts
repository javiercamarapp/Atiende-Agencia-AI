// Captura de un pedido por el personal (telefono, mostrador, WhatsApp a mano). No hay reglas de precio aqui: el total, la promocion, el minimo, el horario,
// la cobertura, el envio y el alcohol los decide `quoteOrder` y el pedido lo crea `createOrder`, los mismos servicios que usa el agente. Este archivo solo
// traduce lo que la persona capturo a esa entrada, convierte los rechazos en mensajes para ella y deja registrado quien lo capturo y el permiso del cliente.
//
// `cotizarCaptura` y `crearCaptura` corren en la sesion de SISTEMA (igual que el agente): la ruta autoriza antes a la persona en su propia sesion.
import { createHash } from "node:crypto";
import { estimarTiempoSucursal } from "../autopiloto/index.ts";
import type { AutopilotoRepository } from "../autopiloto/index.ts";
import { aceptaTransferencia, assertProductosDelDia, assertSinAlcoholPm } from "../agent-tools/registry.ts";
import { montoEnvio } from "../envio-pedido.ts";
import { FueraDeCoberturaError, OrderValidationError } from "../errors.ts";
import { isTortillaChoice, PM_BASIC_COMPLEMENTS } from "../order-quote.ts";
import { createOrder, quoteOrder, resolveBranchOrderItems } from "../orders.ts";
import type { CotizacionOperador, CotizarPedidoOperadorEntrada, CrearPedidoOperadorEntrada, RespuestaCotizar } from "../operacion/contratos.ts";
import { mismosRenglones, VENTANA_PEDIDO_IGUAL_MIN } from "../pedido-igual-reciente.ts";
import { canonicalizeMexicanPhone } from "../phone.ts";
import { matchKnownZone } from "../reglas-pedido.ts";
import type { RestaurantesRepository } from "../repository.ts";
import { sucursalesParaClientes } from "../solo-venta-local.ts";
import type { Branch, CreateOrderInput, Order, RequestedOrderItemInput, TortillaChoice } from "../types.ts";
import { OperacionNoDisponibleError } from "./tipos.ts";
import type { CapturaRegistrada, OperacionPanelRepository } from "./tipos.ts";

export interface DepsCaptura {
  readonly repo: RestaurantesRepository;
  readonly panel: OperacionPanelRepository;
  readonly auto: AutopilotoRepository | null;
}
export interface AlcanceCaptura {
  readonly organizationId: string;
  readonly propertyId: string;
}

export type CodigoRechazoCaptura = "validation_error" | "producto_no_disponible" | "requiere_mayor_de_edad" | "total_cambio" | "pedido_duplicado_reciente" | "idempotency_conflict";

/** Rechazo pensado para quien captura: `message` se muestra tal cual. */
export class CapturaRechazadaError extends Error {
  constructor(
    readonly codigo: CodigoRechazoCaptura,
    message: string,
    readonly detalles?: Readonly<Record<string, string>>,
  ) {
    super(message);
    this.name = "CapturaRechazadaError";
  }
}

const sha256 = (t: string): string => createHash("sha256").update(t, "utf8").digest("hex");
const pesos = (n: number): string => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** JSON con las claves en orden: dos cuerpos iguales dan la misma huella aunque el navegador los serialice distinto. */
function canonico(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonico);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canonico(x)]));
  return v;
}
/** Huella del cuerpo capturado (sin la bandera de «ya se que se parece a otro»: insistir no es otro pedido). */
export function huellaDeCaptura(entrada: CrearPedidoOperadorEntrada): string {
  const { forzarDuplicado: _, ...resto } = entrada;
  return sha256(JSON.stringify(canonico(resto)));
}
/** Llave que se manda a `createOrder`: por persona y sucursal, para que la llave de un celular nunca devuelva el pedido de otro. */
export const llaveDeCaptura = (a: AlcanceCaptura, actorUserId: string, llave: string): string => `captura:${a.propertyId}:${actorUserId}:${llave}`;
/** La misma llave tal como queda en `orders.idempotency_key` (ver `createOrder`). */
export const llaveGuardada = (a: AlcanceCaptura, actorUserId: string, llave: string): string => sha256(`${a.organizationId}:${llaveDeCaptura(a, actorUserId, llave)}`);

interface RenglonCaptura {
  readonly productId: string;
  readonly cantidad: number;
  readonly packSize: number;
  readonly tortilla?: TortillaChoice;
  readonly nota: string | null;
}

interface CapturaPreparada {
  readonly branch: Branch;
  readonly telefono10: string;
  readonly renglones: readonly RenglonCaptura[];
  readonly colonia: string | undefined;
  readonly ubicacion: { readonly lat: number; readonly lng: number } | undefined;
}

/** Corre una regla compartida con el agente y cambia su texto (escrito para el modelo) por uno para la persona. */
async function conMensaje(regla: () => Promise<void>, mensaje: string): Promise<void> {
  try {
    await regla();
  } catch (err) {
    if (err instanceof OrderValidationError) throw new CapturaRechazadaError("validation_error", mensaje);
    throw err;
  }
}

async function preparar(d: DepsCaptura, a: AlcanceCaptura, e: CotizarPedidoOperadorEntrada): Promise<CapturaPreparada> {
  const branch = await d.repo.findBranchById(a.organizationId, a.propertyId);
  if (!branch || branch.status !== "active") throw new CapturaRechazadaError("validation_error", "Esta sucursal no está activa: no se le pueden capturar pedidos.");
  const telefono10 = canonicalizeMexicanPhone(e.cliente.telefono);
  if (!telefono10) throw new CapturaRechazadaError("validation_error", "El teléfono debe ser de México, a 10 dígitos.");
  if (e.canal === "domicilio" && !e.direccion?.texto.trim()) throw new CapturaRechazadaError("validation_error", "Falta la dirección de entrega.");

  // Los productos se revisan contra el menu vigente de la sucursal antes de cotizar, para decir CUAL falla y que hacer.
  const disponibles = new Set((await d.repo.listAvailableProductsForBranch(a.propertyId)).map((p) => p.id));
  const faltante = e.items.find((i) => !disponibles.has(i.productId));
  if (faltante) {
    const nombre = (await d.repo.findProduct(a.organizationId, faltante.productId))?.name;
    throw new CapturaRechazadaError("producto_no_disponible", nombre ? `${nombre} no está disponible en esta sucursal. Quítalo del pedido.` : "Un producto del pedido ya no está en el menú. Quítalo del pedido.", { productId: faltante.productId });
  }
  const { items, products } = await resolveBranchOrderItems(d.repo, a.propertyId, e.items.map((i) => ({ productId: i.productId, requestedQuantity: 1 })));
  const renglones = e.items.map((i, n): RenglonCaptura => {
    const p = products.find((x) => x.id === items[n]!.productId)!;
    const tortilla = (i.modificadores ?? []).map((m) => m.replace(/^tortilla_/, "")).find(isTortillaChoice);
    const otros = (i.modificadores ?? []).filter((m) => !isTortillaChoice(m.replace(/^tortilla_/, "")));
    if (p.noDomicilio === true && e.canal === "domicilio") throw new CapturaRechazadaError("validation_error", `${p.name} no se vende a domicilio. Quítalo o cambia el pedido a recoger.`, { productId: p.id });
    if (p.requiresTortilla === true && !tortilla) throw new CapturaRechazadaError("validation_error", `Elige la tortilla de ${p.name}.`, { productId: p.id });
    if (p.requiresAdultConfirmation && e.mayorDeEdad !== true) {
      throw new CapturaRechazadaError("requiere_mayor_de_edad", `${p.name} lleva alcohol: confirma que quien recibe es mayor de edad.`, { productId: p.id });
    }
    const nota = [...otros, i.nota?.trim() ?? ""].filter((t) => t !== "").join(", ");
    return { productId: p.id, cantidad: i.cantidad, packSize: p.packSize && p.packSize > 1 ? p.packSize : 1, ...(tortilla ? { tortilla } : {}), nota: nota ? `${i.cantidad} ${p.name}: ${nota}.` : null };
  });

  const ids = e.items.map((i) => ({ product_id: i.productId }));
  await conMensaje(() => assertProductosDelDia(d.repo, { organizationId: a.organizationId }, branch.slug, ids, e.programadoPara ?? undefined), "Un producto del pedido solo se vende de lunes a viernes. Quítalo del pedido.");
  // La cuenta que no toma alcohol por telefono ni WhatsApp tampoco lo toma por aqui; en el mostrador el cliente ya esta en la sucursal.
  if (e.canalCaptura !== "mostrador") {
    await conMensaje(() => assertSinAlcoholPm(d.repo, { organizationId: a.organizationId, lockedPropertyId: a.propertyId }, ids), "Las bebidas con alcohol solo se venden en la sucursal, no por teléfono ni por WhatsApp. Quítalas del pedido.");
  }
  const lat = e.direccion?.lat;
  const lng = e.direccion?.lng;
  return {
    branch,
    telefono10,
    renglones,
    colonia: e.canal === "domicilio" ? e.direccion?.colonia?.trim() || undefined : undefined,
    ubicacion: e.canal === "domicilio" && typeof lat === "number" && typeof lng === "number" ? { lat, lng } : undefined,
  };
}

type Cotizado = Awaited<ReturnType<typeof quoteOrder>>;

async function cotizar(d: DepsCaptura, a: AlcanceCaptura, e: CotizarPedidoOperadorEntrada, p: CapturaPreparada, canal = e.canal): Promise<Cotizado> {
  const items: RequestedOrderItemInput[] = p.renglones.map((r) => ({ productId: r.productId, requestedQuantity: r.cantidad * r.packSize, ...(r.tortilla ? { tortilla: r.tortilla } : {}) }));
  return quoteOrder(d.repo, {
    organizationId: a.organizationId,
    branchSlug: p.branch.slug,
    items,
    adultConfirmed: e.mayorDeEdad === true,
    canal,
    source: "admin",
    ...(canal === "domicilio" && p.colonia ? { colonia: p.colonia } : {}),
    ...(canal === "domicilio" && p.ubicacion ? { ubicacion: p.ubicacion } : {}),
    ...(e.programadoPara ? { programadoPara: e.programadoPara } : {}),
  });
}

async function respuesta(d: DepsCaptura, a: AlcanceCaptura, canal: CotizarPedidoOperadorEntrada["canal"], q: Cotizado): Promise<CotizacionOperador> {
  const tiempo = await estimarTiempoSucursal({ auto: d.auto, repo: d.repo }, { ...a, canal, ahora: new Date() });
  const configurado = (await d.repo.findWhatsAppAgentConfig(a.organizationId, a.propertyId))?.deliveryTimeText?.trim();
  return {
    subtotal: q.subtotal,
    envio: montoEnvio(q.envio),
    total: q.total,
    tiempoEstimadoMin: tiempo.rango ? [tiempo.rango.minimo, tiempo.rango.maximo] : null,
    tiempoTexto: !tiempo.rango && configurado ? tiempo.texto.slice(0, 400) : null,
    descuento: q.descuento,
    promocion: q.promocionAplicada?.name.slice(0, 200) ?? null,
    envioPorConfirmar: q.envio?.estado === "por_confirmar",
  };
}

/** Otra sucursal de la cuenta que si reparte en la colonia, para darle su telefono al cliente. */
async function sucursalQueCubre(d: DepsCaptura, a: AlcanceCaptura, colonia: string | undefined): Promise<{ nombre: string; telefono: string } | null> {
  const zona = colonia ? matchKnownZone(await d.repo.listKnownZones(a.organizationId), colonia) : null;
  if (!zona) return null;
  for (const b of await sucursalesParaClientes(d.repo, a.organizationId)) {
    if (b.propertyId === a.propertyId || !b.phone) continue;
    if ((await d.repo.listBranchDeliveryZoneIds(b.propertyId)).includes(zona.id)) return { nombre: b.name.slice(0, 120), telefono: b.phone.slice(0, 40) };
  }
  return null;
}

export async function cotizarCaptura(d: DepsCaptura, a: AlcanceCaptura, e: CotizarPedidoOperadorEntrada): Promise<RespuestaCotizar> {
  if (!(await d.panel.capturaDisponible())) throw new OperacionNoDisponibleError("198");
  const p = await preparar(d, a, e);
  try {
    return { cotizacion: await respuesta(d, a, e.canal, await cotizar(d, a, e, p)), cobertura: { dentro: true } };
  } catch (err) {
    if (!(err instanceof FueraDeCoberturaError)) throw err;
    // Fuera de zona: se dice cuanto seria si pasa a recoger y que sucursal si llega. Si tampoco se puede recoger, queda el rechazo original.
    try {
      const sucursalAlterna = await sucursalQueCubre(d, a, p.colonia);
      return { cotizacion: await respuesta(d, a, "recoger", await cotizar(d, a, e, p, "recoger")), cobertura: { dentro: false, sucursalAlterna } };
    } catch (otro) {
      throw otro instanceof OrderValidationError ? err : otro;
    }
  }
}

export interface CapturaCreada extends CapturaRegistrada {
  readonly order: Order;
  readonly cotizacion: CotizacionOperador;
}

/** Renglones de lo que este cliente pidio hace un momento, para reconocer un pedido repetido. Se lee en la sesion de la PERSONA: la de sistema no ve
 *  `orders` (RLS). */
export async function pedidosRecientesDelCliente(panel: OperacionPanelRepository, a: AlcanceCaptura, telefono: string): Promise<RenglonesRecientes> {
  const telefono10 = canonicalizeMexicanPhone(telefono);
  return telefono10 ? panel.renglonesRecientes(a.organizationId, a.propertyId, telefono10, new Date(Date.now() - VENTANA_PEDIDO_IGUAL_MIN * 60_000)) : [];
}
export type RenglonesRecientes = Awaited<ReturnType<OperacionPanelRepository["renglonesRecientes"]>>;

/** Misma regla que el agente (perfil de la cuenta); una cuenta sin agente configurado la recibe si ya capturo sus datos bancarios. */
async function recibeTransferencia(repo: RestaurantesRepository, a: AlcanceCaptura): Promise<boolean> {
  if (await aceptaTransferencia(repo, { organizationId: a.organizationId, channel: "whatsapp", entryPropertyId: a.propertyId })) return true;
  if ((await repo.findWhatsAppAgentConfig(a.organizationId, a.propertyId)) !== null) return false;
  const datos = await repo.leerDatosTransferencia?.(a.organizationId, a.propertyId);
  return datos?.disponible === true && datos.texto !== null;
}

/** Crea el pedido y registra la captura en la MISMA transaccion: o quedan las dos cosas o ninguna. */
export async function crearCaptura(d: DepsCaptura, a: AlcanceCaptura, actorUserId: string, e: CrearPedidoOperadorEntrada, llave: string, recientes: RenglonesRecientes,
  /** El cliente pidio BAJA: el pedido se guarda igual, sin permiso de avisos (la huella sigue siendo la de lo que se capturo). */
  sinAvisos = false,
): Promise<CapturaCreada> {
  if (!(await d.panel.capturaDisponible())) throw new OperacionNoDisponibleError("198");
  if (e.pago.forma === "transferencia" && !(await recibeTransferencia(d.repo, a))) {
    throw new CapturaRechazadaError("validation_error", "Esta cuenta no recibe transferencias. Elige efectivo o tarjeta.");
  }
  const p = await preparar(d, a, e);
  const q = await cotizar(d, a, e, p);
  const exigirTotal = (total: number): void => {
    if (e.totalEsperado !== undefined && Math.abs(total - e.totalEsperado) > 0.005) {
      throw new CapturaRechazadaError("total_cambio", `El total cambió: ahora son ${pesos(total)}. Revísalo con el cliente y guarda otra vez.`, { total: String(total) });
    }
  };
  exigirTotal(q.total);
  const pagaCon = e.pago.forma === "efectivo" ? (e.pago.pagaCon ?? null) : null;
  if (pagaCon !== null && pagaCon < q.total) throw new CapturaRechazadaError("validation_error", `El cliente paga con ${pesos(pagaCon)} y el total es ${pesos(q.total)}: no alcanza.`);

  if (e.forzarDuplicado !== true && recientes.some((r) => mismosRenglones(r, q.lines))) {
    throw new CapturaRechazadaError("pedido_duplicado_reciente", `Este cliente ya tiene un pedido igual de hace menos de ${VENTANA_PEDIDO_IGUAL_MIN} minutos.`);
  }

  const config = await d.repo.findWhatsAppAgentConfig(a.organizationId, a.propertyId);
  const texto = e.direccion?.texto.trim() ?? "";
  const direccion = p.colonia && !texto.toLowerCase().includes(p.colonia.toLowerCase()) ? `${texto}, ${p.colonia}` : texto;
  const notas = p.renglones.map((r) => r.nota).filter((n): n is string => n !== null).join("\n");
  const indicaciones = e.canal === "domicilio" ? e.indicacionesEntrega?.trim() || null : null;
  const entrada: CreateOrderInput = {
    organizationId: a.organizationId,
    branchSlug: p.branch.slug,
    customerName: e.cliente.nombre.trim(),
    customerPhone: p.telefono10,
    items: p.renglones.map((r) => ({ productId: r.productId, quantity: r.cantidad, ...(r.tortilla ? { tortilla: r.tortilla } : {}) })),
    source: "admin",
    canal: e.canal,
    paymentMethod: e.pago.forma,
    idempotencyKey: llaveDeCaptura(a, actorUserId, llave),
    adultConfirmed: e.mayorDeEdad === true,
    ...(e.canal === "domicilio" ? { customerAddress: direccion } : {}),
    ...(p.colonia ? { colonia: p.colonia } : {}),
    ...(p.ubicacion ? { ubicacion: p.ubicacion } : {}),
    ...(notas ? { notes: notas } : {}),
    ...(pagaCon !== null && pagaCon > 0 ? { efectivoCon: pagaCon } : {}),
    ...(indicaciones ? { indicacionesAcceso: indicaciones } : {}),
    ...(e.programadoPara ? { programadoPara: e.programadoPara } : {}),
    // La misma linea de complementos que imprime el agente de esta cuenta en la comanda.
    ...(config?.perfil === "taqueria_pm" ? { basicComplements: PM_BASIC_COMPLEMENTS } : config ? { sinComplementosDeTaqueria: true } : {}),
  };
  const order = await createOrder(d.repo, entrada, {
    // El pedido se vuelve a cotizar al crearlo: si algo cambio entre medio (precio, promocion que acaba de vencer), no se cobra un total que nadie vio.
    beforePersist: (prepared) => {
      if (Math.abs(prepared.total - q.total) > 0.005) throw new CapturaRechazadaError("total_cambio", `El total cambió: ahora son ${pesos(prepared.total)}. Revísalo con el cliente y guarda otra vez.`, { total: String(prepared.total) });
    },
  });
  const registro = await d.panel.registrarCaptura({
    organizationId: a.organizationId,
    orderId: order.id,
    actorUserId,
    canalCaptura: e.canalCaptura,
    huella: huellaDeCaptura(e),
    indicaciones,
    pagaCon,
    telefono: `+52${p.telefono10}`,
    consentimiento: e.consentimientoWhatsapp.otorgado && !sinAvisos,
    via: e.consentimientoWhatsapp.via,
  });
  return { order, cotizacion: await respuesta(d, a, e.canal, q), ...registro };
}
