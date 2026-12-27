// Costo de envio de un pedido a domicilio (migracion 115): de donde sale la distancia y como se cotiza el cargo.
//
// DISTANCIA (la decide el servidor, nunca el agente). Es la misma fuente que ya usa la cobertura para decidir que sucursal atiende
// (branch-assignment.ts), en este orden:
//   1. el pin que compartio el cliente por WhatsApp (`ubicacion`), contra las coordenadas de la sucursal;
//   2. las coordenadas de la colonia conocida (`known_zone.lat/lng`) que empareja la colonia de entrega, contra las de la sucursal;
//   3. los km de referencia del piloto para ESA sucursal (`known_zone.ref_km` / `ref2_km` de la migracion 056), cuando la colonia los trae.
// Sin ninguna de las tres no hay distancia confiable: el envio queda «por confirmar» (no se cobra a ciegas) y el agente le dice al cliente
// que la sucursal le confirma el costo, sin inventar un monto.
//
// KM POR CALLES, ESTIMADOS: los puntos 1 y 2 miden en linea recta (Haversine) y se multiplican por `FACTOR_CALLES`, porque la mensajeria cobra los km
// de la ruta. En linea recta el tabulador cobraba de menos (17 envios reales del grupo, may-dic 2026: 17 de 17 por debajo, $12 en promedio); con el
// factor, 11 de 17 salen exactos y la diferencia promedio es de -$0.60. El factor es solo para el COBRO: la asignacion de sucursal sigue en linea recta. El
// punto 3 ya son km de referencia y no se multiplica.
//
// KM REALES (Google Routes, `ruta-google.ts`): si el repositorio trae `medirRutaKm`, los puntos 1 y 2 se cobran con los km de la ruta MAS CORTA; si no
// contesta, con la estimacion. `distanciaKm` (lo que se guarda en el pedido y se compara entre marcas) es siempre la estimacion propia: los terminos de
// Google no permiten guardar su distancia. Si al registrar el total sube contra lo que el cliente confirmo, `assertTotalNoSubio` obliga a recotizar.
//
// UBICACION CONTRA LO ESCRITO: el pedido se entrega en la direccion escrita, asi que la ubicacion compartida solo mide el envio si concuerda con la colonia o la
// direccion (`ubicacionConcuerda`). Si no concuerdan, el envio queda «por confirmar» y lo decide el equipo. Una ubicacion que el cliente mando para un pedido
// ANTERIOR solo vale si concuerda; si no, se mide por la colonia.
//
// SIN TARIFA = COMPORTAMIENTO DE SIEMPRE: una sucursal sin tarifa (Los Taquitos de PM, o cualquier cuenta que no la configuro), un pedido para
// recoger o una base sin la migracion 115 devuelven `null` y la cotizacion/pedido no cambia en nada.
import { consultaExterna } from "@atiende/db";
import { FueraDeCoberturaError } from "./errors.ts";
import { haversineKmExact, normalizeZoneText } from "./nearest-branch.ts";
import { normalizePhone } from "./phone.ts";
import { matchKnownZone } from "./reglas-pedido.ts";
import type { RestaurantesRepository } from "./repository.ts";
import { parseUbicacionEntregaNota } from "./whatsapp/location.ts";
import type { MedirRutaKm, Punto } from "./ruta-google.ts";
import { calcularCargoEnvio } from "./tarifa-envio.ts";
import type { Branch, CanalPedido, ColoniaReferencia, KnownZone, Order } from "./types.ts";

/** Ubicacion que compartio el cliente. `dePedidoAnterior`: la mando para un pedido que ya se registro, no para este. */
export interface UbicacionDeEnvio extends Punto {
  readonly dePedidoAnterior?: boolean;
}

/** De donde salio la distancia que se cobro. */
export type FuenteDistanciaEnvio = "pin_cliente" | "colonia_coordenadas" | "colonia_km_referencia" | "ruta_google";

export interface DistanciaEnvio {
  readonly km: number;
  readonly fuente: FuenteDistanciaEnvio;
  /** Punto de entrega con el que se midio; ausente con km de referencia. */
  readonly destino?: Punto;
}

/** Envio de una cotizacion / pedido a domicilio de una sucursal CON tarifa. */
export type EnvioCotizado =
  | {
      readonly estado: "cobrado";
      readonly concepto: "Envío";
      readonly monto: number;
      /** Distancia estimada propia (km, dos decimales) y km enteros con los que se cobro (de la ruta de Google si `fuenteDistancia` es `ruta_google`). */
      readonly distanciaKm: number;
      readonly kmCobrados: number;
      readonly conLluvia: boolean;
      readonly fuenteDistancia: FuenteDistanciaEnvio;
      /** Nombre de la otra marca cuyo pedido ya pago este viaje (misma cocina, mismo destino): entonces `monto` es 0. */
      readonly compartidoCon?: string;
      /** Pedido que pago ese viaje: si se cancela, este queda marcado para revisar su envio (migracion 209). */
      readonly compartidoConPedido?: string;
      /** Punto con el que se midio. Uso interno: nunca viaja al modelo ni al cliente. */
      readonly destino?: Punto;
    }
  | {
      /** Sin distancia confiable: no se cobra; la sucursal confirma el costo con el cliente. */
      readonly estado: "por_confirmar";
      readonly concepto: "Envío";
    };

/** Lo que el agente le dice al cliente cuando el envio queda por confirmar. Frase del servidor: el agente no inventa el monto. */
export const ENVIO_POR_CONFIRMAR_MENSAJE =
  "El costo de envío no está incluido en el total: no se pudo medir la distancia a su domicilio. Dígale al cliente que la sucursal le confirma el costo del envío; NO le dé un monto de envío ni lo calcule.";

/** Mensaje de un domicilio mas alla del km maximo de la tarifa (no se cotiza un precio). */
export function mensajeFueraDeCobertura(sucursal: string, kmCobrados: number, kmMaximo: number): string {
  return `Ese domicilio queda a unos ${kmCobrados} km de «${sucursal}» y la sucursal entrega hasta ${kmMaximo} km: no hay envío a esa distancia. Ofrézcale recoger en sucursal; no le dé un costo de envío.`;
}

/** Minutos en los que un segundo pedido de otra marca de la MISMA cocina se va en el viaje del primero. */
export const VENTANA_ENVIO_COMPARTIDO_MIN = 30;

/** Cuanto alargan las calles la linea recta (ver arriba «KM POR CALLES»). */
export const FACTOR_CALLES = 1.3;

const dosDecimales = (n: number): number => Math.round(n * 100) / 100;

function zonaComoKnownZone(z: ColoniaReferencia, organizationId: string): KnownZone {
  return { id: z.zoneId, organizationId, name: z.name, lat: z.lat, lng: z.lng, createdAt: "" };
}

/** Distancia de cobro (km por calles, estimados) entre la sucursal y el destino, o `null` si no hay un dato confiable. Pura: con test. */
export function resolverDistanciaEnvio(a: {
  readonly branch: Pick<Branch, "slug" | "lat" | "lng" | "organizationId">;
  readonly ubicacion?: { readonly lat: number; readonly lng: number };
  readonly colonia?: string;
  readonly zonas: readonly ColoniaReferencia[];
}): DistanciaEnvio | null {
  const { branch } = a;
  const conCoordenadas = branch.lat !== null && branch.lng !== null;
  if (a.ubicacion && conCoordenadas && Number.isFinite(a.ubicacion.lat) && Number.isFinite(a.ubicacion.lng)) {
    return { km: dosDecimales(FACTOR_CALLES * haversineKmExact(branch.lat!, branch.lng!, a.ubicacion.lat, a.ubicacion.lng)), fuente: "pin_cliente", destino: a.ubicacion };
  }
  const colonia = a.colonia?.trim();
  if (!colonia || a.zonas.length === 0) return null;
  const match = matchKnownZone(a.zonas.map((z) => zonaComoKnownZone(z, branch.organizationId)), colonia);
  if (!match) return null;
  const zona = a.zonas.find((z) => z.zoneId === match.id);
  if (!zona) return null;
  if (conCoordenadas && zona.lat !== null && zona.lng !== null) {
    return { km: dosDecimales(FACTOR_CALLES * haversineKmExact(branch.lat!, branch.lng!, zona.lat, zona.lng)), fuente: "colonia_coordenadas", destino: { lat: zona.lat, lng: zona.lng } };
  }
  if (zona.refSucursalSlug === branch.slug && zona.refKm !== null && zona.refKm >= 0) return { km: dosDecimales(zona.refKm), fuente: "colonia_km_referencia" };
  if (zona.ref2SucursalSlug === branch.slug && zona.ref2Km !== null && zona.ref2Km >= 0) return { km: dosDecimales(zona.ref2Km), fuente: "colonia_km_referencia" };
  return null;
}

/** Hasta donde puede quedar la ubicacion compartida del centro de la colonia escrita y seguir siendo la misma: medio fraccionamiento grande, en linea recta. */
export const TOLERANCIA_COLONIA_KM = 2.5;
/** Dos ubicaciones del mismo domicilio (el telefono no marca siempre el mismo punto). */
const MISMO_PUNTO_KM = 0.1;

const cerca = (a: Punto, b: Punto, km: number): boolean => haversineKmExact(a.lat, a.lng, b.lat, b.lng) <= km;

/** Lugares que se nombran para ubicarse («frente a Plaza Altabrisa»): su nombre no es la colonia de la entrega. */
const REFERENCIA_EN_DIRECCION = /\b(?:frente a|cerca de|junto a|al lado de|a un lado de|atr[aá]s de|detr[aá]s de|a espaldas de|plaza|hospital|cl[ií]nica|escuela|colegio|parque|glorieta|centro comercial)\s[^,.;\n]*/gi;

/** «Mérida, Yucatán, México» cierra una direccion copiada del mapa: ahi México es el pais, no la colonia del mismo nombre. */
const PAIS_EN_DIRECCION = /\b(?:m[eé]rida|yucat[aá]n|yuc)\.?\s*,?\s*m[eé]xico\b(?!\s+(?:norte|oriente|poniente))/gi;

/**
 * ¿La ubicacion compartida queda donde dicen la colonia y la direccion escritas? `sin_dato` = ninguna de las dos nombra una colonia conocida con coordenadas. En la
 * direccion basta que UNA de las colonias que nombra quede cerca.
 */
export function ubicacionConcuerda(a: { readonly ubicacion: Punto; readonly colonia?: string; readonly direccion?: string; readonly zonas: readonly ColoniaReferencia[] }): "si" | "no" | "sin_dato" {
  const conPunto = a.zonas.filter((z): z is ColoniaReferencia & { readonly lat: number; readonly lng: number } => z.lat !== null && z.lng !== null);
  const nombre = (z: ColoniaReferencia) => normalizeZoneText(z.name);
  const colonia = a.colonia?.trim();
  const mejor = colonia ? matchKnownZone(conPunto.map((z) => zonaComoKnownZone(z, "")), colonia) : null;
  // Puede haber dos colonias con el mismo nombre: vale cualquiera de ellas.
  const deLaColonia = mejor ? conPunto.filter((z) => nombre(z) === normalizeZoneText(mejor.name)) : [];
  const escrita = normalizeZoneText((a.direccion ?? "").replace(REFERENCIA_EN_DIRECCION, " ").replace(PAIS_EN_DIRECCION, " "));
  const deLaDireccion = escrita ? conPunto.filter((z) => nombre(z).length >= 5 && escrita.includes(nombre(z))) : [];
  const grupos = [deLaColonia, deLaDireccion].filter((g) => g.length > 0);
  if (grupos.length === 0) return "sin_dato";
  return grupos.every((g) => g.some((z) => cerca(a.ubicacion, z, TOLERANCIA_COLONIA_KM))) ? "si" : "no";
}

const RELLENO_DIRECCION = new Set(["calle", "c", "avenida", "av", "numero", "num", "no", "n", "por", "x", "entre", "y", "e", "con", "esquina", "esq", "de", "del", "la", "el", "los", "las", "col", "colonia", "fracc", "fraccionamiento", "merida", "yucatan", "yuc", "cp"]);

/** ¿Dos direcciones escritas nombran el mismo domicilio? Los mismos numeros, y las palabras de la mas corta estan en la otra (una puede traer mas referencias). */
export function mismaDireccion(a: string | null | undefined, b: string | null | undefined): boolean {
  const partes = (t: string | null | undefined) => {
    const palabras = (t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[a-z]+|\d+/g) ?? [];
    return { numeros: new Set(palabras.filter((p) => /^\d/.test(p)).map(Number)), letras: new Set(palabras.filter((p) => !/^\d/.test(p) && !RELLENO_DIRECCION.has(p))) };
  };
  const x = partes(a);
  const y = partes(b);
  if (x.numeros.size + x.letras.size === 0 || y.numeros.size + y.letras.size === 0) return false;
  if (x.numeros.size !== y.numeros.size || [...x.numeros].some((n) => !y.numeros.has(n))) return false;
  const [corta, larga] = x.letras.size <= y.letras.size ? [x.letras, y.letras] : [y.letras, x.letras];
  return [...corta].every((p) => larga.has(p));
}

/**
 * Ultimo pedido del telefono que ya pago un viaje al que este se puede sumar, o `null`: reciente, de OTRA sucursal con las MISMAS coordenadas, aun en cocina y con su envio
 * cobrado. Falta comprobar que vaya al mismo destino. Lee por la funcion solo-sistema de la 071, que ya trae `cargo_envio` y `envio_distancia_km`.
 */
async function pedidoQuePagoViaje(repo: RestaurantesRepository, branch: Branch, telefono: string): Promise<{ readonly pedido: Order; readonly marca: string } | null> {
  if (branch.lat === null || branch.lng === null) return null;
  const desde = new Date(Date.now() - VENTANA_ENVIO_COMPARTIDO_MIN * 60_000).toISOString();
  const previo = await repo.findLatestOrderByPhone(branch.organizationId, normalizePhone(telefono), desde);
  if (!previo || previo.propertyId === branch.propertyId) return null;
  if (previo.status !== "pending" && previo.status !== "preparando") return null;
  if (previo.programadoPara || typeof previo.cargoEnvio !== "number" || previo.cargoEnvio <= 0 || typeof previo.envioDistanciaKm !== "number") return null;
  const otra = await repo.findBranchById(branch.organizationId, previo.propertyId);
  return otra && otra.lat === branch.lat && otra.lng === branch.lng ? { pedido: previo, marca: otra.name } : null;
}

/** Pin con el que se registro un pedido (linea de sus notas), si lo trae. */
function pinDelPedido(pedido: Order): Punto | null {
  const u = parseUbicacionEntregaNota(pedido.notes);
  return u?.fuente === "pin" ? { lat: u.lat, lng: u.lng } : null;
}

/** La medicion es una llamada a un servicio externo y la cotizacion corre a la mitad de una transaccion: se consulta fuera de ella (ver `consultaExterna`). */
const medirRuta = (medir: MedirRutaKm, origen: Punto, destino: Punto): Promise<number | null> => consultaExterna(`ruta:${origen.lat},${origen.lng}>${destino.lat},${destino.lng}`, () => medir(origen, destino), null);

/**
 * Envio de un pedido a domicilio. `null` = no aplica (para recoger, sucursal sin tarifa, base sin la 115): nada cambia.
 * Mas alla del km maximo lanza `FueraDeCoberturaError` (sin cobertura: el agente ofrece recoger).
 */
export async function cotizarEnvio(
  repo: RestaurantesRepository,
  a: {
    readonly organizationId: string;
    readonly branch: Branch;
    readonly canal: CanalPedido;
    readonly colonia?: string;
    readonly ubicacion?: UbicacionDeEnvio;
    /** Direccion escrita del pedido; ausente al cotizar, cuando el cliente todavia puede no haberla dado. */
    readonly direccion?: string;
    /** La puso una persona del equipo (captura en el panel): su punto no se contrasta con lo escrito. */
    readonly ubicacionDelEquipo?: boolean;
    /** Telefono verificado del cliente (WhatsApp): permite un solo envio entre marcas de la misma cocina. Ausente = cada pedido cobra el suyo. */
    readonly telefono?: string;
  },
): Promise<EnvioCotizado | null> {
  if (a.canal !== "domicilio" || !repo.findConfigEnvio) return null;
  const config = await repo.findConfigEnvio(a.organizationId, a.branch.propertyId);
  if (!config?.tarifa) return null;
  const previo = a.telefono ? await pedidoQuePagoViaje(repo, a.branch, a.telefono) : null;
  const conPin = a.ubicacion !== undefined && a.branch.lat !== null && a.branch.lng !== null;
  const hayTexto = Boolean(a.colonia?.trim() || (conPin && a.direccion?.trim()));
  const zonas = hayTexto && !(conPin && a.ubicacionDelEquipo) ? (await repo.listColoniasReferencia(a.organizationId)).zonas : [];
  let ubicacion = a.ubicacion;
  if (ubicacion && conPin && !a.ubicacionDelEquipo) {
    const concuerda = ubicacionConcuerda({ ubicacion, colonia: a.colonia, direccion: a.direccion, zonas });
    // La de un pedido anterior vale si concuerda con lo escrito o es la del pedido con el que comparte viaje; si no, no es de este pedido.
    const delViaje = previo ? pinDelPedido(previo.pedido) : null;
    if (ubicacion.dePedidoAnterior && concuerda !== "si" && !(concuerda === "sin_dato" && delViaje && cerca(delViaje, ubicacion, MISMO_PUNTO_KM))) ubicacion = undefined;
    else if (concuerda === "no") return { estado: "por_confirmar", concepto: "Envío" };
  }
  const distancia = resolverDistanciaEnvio({ branch: a.branch, ubicacion, colonia: a.colonia, zonas });
  if (!distancia) return { estado: "por_confirmar", concepto: "Envío" };
  // La ruta por calles nunca es menor que la linea recta: si esta ya pasa del maximo, no se gasta una medicion de pago para decir lo mismo.
  const maximo = config.tarifa.kmMaximo;
  const yaFuera = distancia.destino !== undefined && typeof maximo === "number" && distancia.km / FACTOR_CALLES > maximo + 1;
  const kmRuta = distancia.destino && repo.medirRutaKm && !yaFuera ? await medirRuta(repo.medirRutaKm, { lat: a.branch.lat!, lng: a.branch.lng! }, distancia.destino) : null;
  const fuenteDistancia: FuenteDistanciaEnvio = kmRuta === null ? distancia.fuente : "ruta_google";
  const cargo = calcularCargoEnvio(config.tarifa, kmRuta ?? distancia.km, config.lloviendo);
  if (cargo.tipo === "fuera_de_cobertura") throw new FueraDeCoberturaError(mensajeFueraDeCobertura(a.branch.name, cargo.kmCobrados, cargo.kmMaximo));
  const base = { estado: "cobrado", concepto: "Envío", distanciaKm: distancia.km, kmCobrados: cargo.kmCobrados, conLluvia: cargo.conLluvia, fuenteDistancia, ...(distancia.destino ? { destino: { lat: distancia.destino.lat, lng: distancia.destino.lng } } : {}) } as const;
  if (previo && mismoPuntoQue(previo.pedido, distancia)) {
    // Mismo punto: al cotizar (aun sin direccion escrita) se dice que comparten viaje; al registrar, la direccion tambien tiene que ser la misma. Si no lo es, no se
    // regala el envio ni se cobra algo que el cliente no vio: lo confirma el equipo.
    if (a.direccion === undefined || mismaDireccion(a.direccion, previo.pedido.customerAddress)) return { ...base, monto: 0, compartidoCon: previo.marca, compartidoConPedido: previo.pedido.id };
    return { estado: "por_confirmar", concepto: "Envío" };
  }
  return { ...base, monto: cargo.monto };
}

/** ¿Dos cotizaciones se midieron al mismo punto? Con los dos puntos se comparan; sin alguno, la misma distancia (misma colonia). */
export function mismoPuntoCotizado(a: { readonly distanciaKm: number; readonly destino?: Punto }, b: { readonly distanciaKm: number; readonly destino?: Punto }): boolean {
  return a.destino && b.destino ? cerca(a.destino, b.destino, MISMO_PUNTO_KM) : Math.abs(a.distanciaKm - b.distanciaKm) <= 0.05;
}

/** ¿El pedido que pago el viaje se midio al mismo punto? Con los dos pines se comparan; sin alguno, la misma distancia (misma colonia). */
function mismoPuntoQue(previo: Order, d: DistanciaEnvio): boolean {
  if (typeof previo.envioDistanciaKm !== "number" || Math.abs(previo.envioDistanciaKm - d.km) > 0.2) return false;
  const pin = pinDelPedido(previo);
  if (pin && d.fuente === "pin_cliente" && d.destino) return cerca(pin, d.destino, MISMO_PUNTO_KM);
  return Math.abs(previo.envioDistanciaKm - d.km) <= 0.05;
}

/** Monto que suma al total (0 si no aplica o esta por confirmar). */
export function montoEnvio(envio: EnvioCotizado | null | undefined): number {
  return envio?.estado === "cobrado" ? envio.monto : 0;
}

/** Linea legible del envio para las notas del pedido (comanda de cocina y SoftRestaurant, panel). `totalAPagar` ya incluye el envio. `null` si no aplica. */
export function notaEnvio(envio: EnvioCotizado | null | undefined, totalAPagar: number): string | null {
  if (!envio) return null;
  if (envio.estado === "por_confirmar") return "Envío a domicilio: por confirmar con el cliente (no incluido en el total).";
  if (envio.compartidoCon) return `Envío a domicilio: va en el mismo viaje que su pedido de ${envio.compartidoCon}, que ya pagó el envío. Total: $${totalAPagar.toFixed(2)}.`;
  return `Envío a domicilio: $${envio.monto.toFixed(2)} (${envio.kmCobrados} km${envio.conLluvia ? ", con lluvia" : ""}). Total con envío: $${totalAPagar.toFixed(2)}.`;
}
