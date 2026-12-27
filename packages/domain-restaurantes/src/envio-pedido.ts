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
// SIN TARIFA = COMPORTAMIENTO DE SIEMPRE: una sucursal sin tarifa (Los Taquitos de PM, o cualquier cuenta que no la configuro), un pedido para
// recoger o una base sin la migracion 115 devuelven `null` y la cotizacion/pedido no cambia en nada.
import { FueraDeCoberturaError } from "./errors.ts";
import { haversineKmExact } from "./nearest-branch.ts";
import { normalizePhone } from "./phone.ts";
import { matchKnownZone } from "./reglas-pedido.ts";
import type { RestaurantesRepository } from "./repository.ts";
import type { Punto } from "./ruta-google.ts";
import { calcularCargoEnvio } from "./tarifa-envio.ts";
import type { Branch, CanalPedido, ColoniaReferencia, KnownZone } from "./types.ts";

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

/**
 * Dos marcas de una misma cocina al mismo domicilio = un solo viaje y un solo envio. Devuelve el nombre de la marca del pedido que ya lo pago, o `null`.
 * Exige que el ultimo pedido del telefono sea reciente, de OTRA sucursal con las MISMAS coordenadas, siga en cocina, y que su envio se haya cobrado a la misma
 * distancia (misma colonia o mismo pin). Lee por la funcion solo-sistema de la 071, que ya trae `cargo_envio` y `envio_distancia_km`.
 */
async function marcaQueYaPagoElEnvio(repo: RestaurantesRepository, branch: Branch, telefono: string, distanciaKm: number): Promise<string | null> {
  if (branch.lat === null || branch.lng === null) return null;
  const desde = new Date(Date.now() - VENTANA_ENVIO_COMPARTIDO_MIN * 60_000).toISOString();
  const previo = await repo.findLatestOrderByPhone(branch.organizationId, normalizePhone(telefono), desde);
  if (!previo || previo.propertyId === branch.propertyId) return null;
  if (previo.status !== "pending" && previo.status !== "preparando") return null;
  if (previo.programadoPara || typeof previo.cargoEnvio !== "number" || previo.cargoEnvio <= 0 || typeof previo.envioDistanciaKm !== "number") return null;
  if (Math.abs(previo.envioDistanciaKm - distanciaKm) > 0.05) return null;
  const otra = await repo.findBranchById(branch.organizationId, previo.propertyId);
  return otra && otra.lat === branch.lat && otra.lng === branch.lng ? otra.name : null;
}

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
    readonly ubicacion?: { readonly lat: number; readonly lng: number };
    /** Telefono verificado del cliente (WhatsApp): permite un solo envio entre marcas de la misma cocina. Ausente = cada pedido cobra el suyo. */
    readonly telefono?: string;
  },
): Promise<EnvioCotizado | null> {
  if (a.canal !== "domicilio" || !repo.findConfigEnvio) return null;
  const config = await repo.findConfigEnvio(a.organizationId, a.branch.propertyId);
  if (!config?.tarifa) return null;
  // Las colonias solo se leen si hacen falta (sin pin): un pedido con pin no agrega lecturas.
  const conPin = a.ubicacion !== undefined && a.branch.lat !== null && a.branch.lng !== null;
  const zonas = conPin || !a.colonia?.trim() ? [] : (await repo.listColoniasReferencia(a.organizationId)).zonas;
  const distancia = resolverDistanciaEnvio({ branch: a.branch, ubicacion: a.ubicacion, colonia: a.colonia, zonas });
  if (!distancia) return { estado: "por_confirmar", concepto: "Envío" };
  // La ruta por calles nunca es menor que la linea recta: si esta ya pasa del maximo, no se gasta una medicion de pago para decir lo mismo.
  const maximo = config.tarifa.kmMaximo;
  const yaFuera = distancia.destino !== undefined && typeof maximo === "number" && distancia.km / FACTOR_CALLES > maximo + 1;
  const kmRuta = distancia.destino && repo.medirRutaKm && !yaFuera ? await repo.medirRutaKm({ lat: a.branch.lat!, lng: a.branch.lng! }, distancia.destino) : null;
  const fuenteDistancia: FuenteDistanciaEnvio = kmRuta === null ? distancia.fuente : "ruta_google";
  const cargo = calcularCargoEnvio(config.tarifa, kmRuta ?? distancia.km, config.lloviendo);
  if (cargo.tipo === "fuera_de_cobertura") throw new FueraDeCoberturaError(mensajeFueraDeCobertura(a.branch.name, cargo.kmCobrados, cargo.kmMaximo));
  const compartidoCon = a.telefono ? await marcaQueYaPagoElEnvio(repo, a.branch, a.telefono, distancia.km) : null;
  if (compartidoCon) {
    return { estado: "cobrado", concepto: "Envío", monto: 0, distanciaKm: distancia.km, kmCobrados: cargo.kmCobrados, conLluvia: cargo.conLluvia, fuenteDistancia, compartidoCon };
  }
  return { estado: "cobrado", concepto: "Envío", monto: cargo.monto, distanciaKm: distancia.km, kmCobrados: cargo.kmCobrados, conLluvia: cargo.conLluvia, fuenteDistancia };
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
