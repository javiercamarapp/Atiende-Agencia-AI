// Dos cuentas de prueba para lo que una sola sucursal no ensena: un grupo de tres marcas (`grupo-<rol>`) y un negocio de siete sucursales con treinta
// pedidos abiertos y nombres largos (`siete-<rol>`). La sesion siembra el estado del escenario al entrar, asi las rutas de siempre responden con estos
// datos; aqui solo viven las respuestas que en las demas fixtures son fijas. Todo es sintetico y solo existe en la API simulada de e2e.
import { CUENTAS_GRANDES, propiedadDe } from "../personas.ts";
import type { EstadoEscenario, Persona, Peticion, Ruta } from "../tipos.ts";
import { fallo } from "../respuestas.ts";
import { PRODUCTOS_SEMILLA } from "./restaurantes-panel.ts";
import { datosCfoSinteticos } from "./restaurantes-cfo.ts";

const B = "/v1/restaurantes/:id/admin";
const GRUPO = CUENTAS_GRANDES.grupo.slug;
const SIETE = CUENTAS_GRANDES.siete.slug;
const AMBAS: readonly string[] = [GRUPO, SIETE];
const GESTORES = ["owner", "admin"] as const;
const GESTION = ["owner", "admin", "staff"] as const;
const PRIMERA = propiedadDe("restaurantes").id;
const MIN = 60_000;
const DIA = 1_440;
const hace = (min: number): string => new Date(Date.now() - min * MIN).toISOString();
const dia = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const idCfo = (n: number): string => `00000000-0000-4000-8000-0000000000a${n}`;
const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** Dominio reservado: sin una ruta que lo atienda la imagen falla y sale el monograma, como en produccion. */
const logo = (n: string): string => `https://logos.example.test/${n}.png`;

interface Sucursal {
  readonly propertyId: string;
  readonly name: string;
  readonly slug: string;
  readonly logoUrl: string | null;
  readonly ultimaVenta: string | null;
  readonly address: string;
}

const MARCAS = (): Sucursal[] => [
  { propertyId: PRIMERA, name: "La Casona de los Abuelos", slug: "casona", logoUrl: logo("casona"), ultimaVenta: hace(4), address: "Calle 59 #412, Centro, Merida" },
  { propertyId: idCfo(3), name: "Mariscos El Muelle de Progreso", slug: "muelle", logoUrl: logo("muelle"), ultimaVenta: hace(38), address: "Malecon #88, Progreso" },
  { propertyId: idCfo(4), name: "Cafe Jacarandas", slug: "jacarandas", logoUrl: null, ultimaVenta: null, address: "Calle 21 #100, Itzimna, Merida" },
];
const NOMBRES_SIETE = ["Prolongación Montejo", "Francisco de Montejo", "Pensiones", "Victory Platz", "Altabrisa", "Galerías", "Chicxulub Puerto, junto al faro"];
const IDS_SIETE = [PRIMERA, idCfo(2), idCfo(3), idCfo(7), idCfo(8), idCfo(4), idCfo(5)];
const LAS_SIETE = (): Sucursal[] =>
  NOMBRES_SIETE.map((name, i) => ({ propertyId: IDS_SIETE[i]!, name, slug: `t${i + 1}`, logoUrl: null, ultimaVenta: i === 6 ? null : hace(3 + i * i * 41), address: `Calle ${20 + i * 3} #${100 + i}, Merida` }));
const sucursalesDe = (slug: string): Sucursal[] => (slug === GRUPO ? MARCAS() : LAS_SIETE());
const deLaSesion = (p: Peticion): Sucursal[] => sucursalesDe(p.persona?.orgSlug ?? SIETE);

const CLIENTES = ["María Fernanda Castellanos Villanueva de la Garza", "Jorge Canul", "Lucía Xool", "José Guadalupe Hernández Peniche", "Ana", "Ramón Uc May", "Restaurante y Banquetes San Sebastián del Sureste", "Itzel Chan"];
const PLATILLOS = [
  { id: "p-1", name: "Tacos al pastor (orden)", price: 95 },
  { id: "p-3", name: "Cochinita pibil con cebolla morada y habanero (kilo)", price: 480 },
  { id: "p-2", name: "Horchata", price: 48 },
];
/** Estado, canal, minutos desde que entro. De todo: recien llegados, a tiempo, por vencer y tarde. */
const ABIERTOS: readonly (readonly [string, "domicilio" | "recoger", number])[] = [
  ["pending", "domicilio", 1], ["pending", "recoger", 2], ["pending", "domicilio", 4], ["pending", "domicilio", 9], ["pending", "recoger", 12],
  ["preparando", "domicilio", 8], ["preparando", "domicilio", 14], ["preparando", "recoger", 16], ["preparando", "domicilio", 22], ["preparando", "recoger", 27], ["preparando", "domicilio", 31],
  ["preparando", "domicilio", 38], ["preparando", "recoger", 41], ["preparando", "domicilio", 47], ["preparando", "domicilio", 55], ["preparando", "domicilio", 71], ["preparando", "domicilio", 96],
  ["listo_para_recoger", "recoger", 24], ["listo_para_recoger", "recoger", 33], ["listo_para_recoger", "recoger", 52],
  ["en_camino", "domicilio", 28], ["en_camino", "domicilio", 36], ["en_camino", "domicilio", 44], ["en_camino", "domicilio", 49], ["en_camino", "domicilio", 58], ["en_camino", "domicilio", 63], ["en_camino", "domicilio", 74],
  ["en_camino", "domicilio", 88], ["en_camino", "domicilio", 102], ["en_camino", "domicilio", 131],
];
const REPARTIDORES = [
  { id: uuid(900), nombre: "Luis Alberto Domínguez Cetina", disponible: true },
  { id: uuid(901), nombre: "Pedro May", disponible: false },
  { id: uuid(902), nombre: "Ramón Uc", disponible: true },
  { id: uuid(903), nombre: "Wilberth Ek Pool", disponible: true },
  { id: uuid(904), nombre: "Dulce Pech", disponible: true },
];
const renglones = (i: number) => PLATILLOS.slice(0, 1 + (i % 3)).map((x, k) => ({ id: x.id, name: x.name, price: x.price, quantity: 1 + ((i + k) % 3) }));
const totalDe = (i: number): number => renglones(i).reduce((s, r) => s + r.price * r.quantity, 0);
const lleva = (i: number): string => REPARTIDORES[i % 4 === 1 ? 0 : i % 4]!.id;

function pedidosPanel(suc: readonly Sucursal[]) {
  const abiertos = ABIERTOS.map(([status, canal, min], i) => ({
    id: uuid(1200 + i), orderNumber: 1200 + i, propertyId: PRIMERA, branch: suc[0]!.name, customerId: `cli-${i}`, customerName: CLIENTES[i % CLIENTES.length]!, customerPhone: `+5299955502${String(i).padStart(2, "0")}`,
    customerAddress: canal === "domicilio" ? `Calle ${40 + i} #${200 + i} por ${41 + i} y ${43 + i}, Fraccionamiento Las Américas, casa azul junto al parque` : null, total: totalDe(i), status, items: renglones(i), source: ["whatsapp", "voice", "web"][i % 3]!, notes: i % 7 === 0 ? "Sin cebolla y con salsa aparte" : null,
    paymentMethod: ["efectivo", "tarjeta", "transferencia"][i % 3]!, createdAt: hace(min), assignedRepartidorId: status === "en_camino" ? lleva(i) : null, estimatedDeliveryAt: null, incidentNote: null, canal, propina: null, horaRecogida: null, deliveredAt: null,
  }));
  const deOtrosDias = [3, 88].map((d, i) => ({ ...abiertos[5 + i]!, id: uuid(1100 + i), orderNumber: 1100 + i, status: "preparando", createdAt: hace(d * DIA) }));
  const cerrados = Array.from({ length: 12 }, (_, i) => ({ ...abiertos[i]!, id: uuid(1000 + i), orderNumber: 1000 + i, status: i % 5 === 3 ? "cancelado" : "completado", createdAt: hace(300 + i * 190), deliveredAt: hace(260 + i * 190) }));
  return [...abiertos, ...deOtrosDias, ...cerrados];
}

function pedidosCola() {
  return ABIERTOS.map(([estado, canal, min], i) => ({
    id: uuid(1200 + i), numero: 1200 + i, estado, canal, origen: ["whatsapp", "voice", "mostrador"][i % 3]!, clienteNombre: CLIENTES[i % CLIENTES.length]!, resumenItems: renglones(i).map((r) => `${r.quantity} ${r.name}`).join(", "), total: totalDe(i),
    creadoEn: hace(min), aceptadoEn: estado === "pending" ? null : hace(Math.max(0, min - 2)), listoAt: estado === "listo_para_recoger" || estado === "en_camino" || i % 6 === 0 ? hace(Math.max(1, Math.round(min / 3))) : null,
    salioAt: estado === "en_camino" ? hace(Math.max(1, Math.round(min / 3) - 2)) : null, repartidorId: estado === "en_camino" ? lleva(i) : null, sinAviso: i % 9 === 0,
  }));
}

function promociones() {
  const base = { description: null, minOrderTotal: null, startsAt: null, daysOfWeek: null, startTime: null, endTime: null, isActive: true, channels: ["domicilio", "recoger"], productIds: null, autoApply: false, courtesyProductIds: null, courtesyQuantity: null, createdAt: hace(90 * DIA), updatedAt: hace(9 * DIA) };
  return [
    { ...base, id: "promo-1", code: "BIENVENIDA10", name: "Bienvenida", type: "percentage", value: 10, minOrderTotal: 150, endsAt: hace(-60 * DIA), maxUses: 100, timesUsed: 12 },
    { ...base, id: "promo-2", code: "MARTES50", name: "Cincuenta pesos menos los martes y los jueves de quincena", type: "fixed", value: 50, daysOfWeek: [2, 4], endsAt: null, maxUses: null, timesUsed: 208 },
    { ...base, id: "promo-3", code: "PASTOR2X1", name: "Pastor al dos por uno", type: "bogo", value: 0, productIds: ["p-1"], endsAt: hace(-9 * DIA), maxUses: 40, timesUsed: 37 },
    { ...base, id: "promo-4", code: "VERANO15", name: "Verano", type: "percentage", value: 15, endsAt: hace(70 * DIA), maxUses: 200, timesUsed: 200 },
  ];
}

function campanas() {
  const base = { segmento: "inactivo_30", costoEstimadoCentavos: 1840, promoNombre: "Vuelve con 10 por ciento", promoCodigo: "VUELVE10", recompraTratados: 0, recompraControl: 0, ingresoTratadosCentavos: 0, ingresoControlCentavos: 0 };
  return [
    { ...base, id: "camp-1", estado: "borrador", conteo: 23, conteoControl: 2, creadaAt: hace(88 * DIA), decididaAt: null, encolados: null, enviados: 0 },
    { ...base, id: "camp-2", estado: "aprobada", conteo: 340, conteoControl: 38, costoEstimadoCentavos: 27_200, creadaAt: hace(2 * DIA), decididaAt: hace(DIA), encolados: 340, enviados: 128 },
    { ...base, id: "camp-3", estado: "aprobada", conteo: 61, conteoControl: 7, creadaAt: hace(50 * DIA), decididaAt: hace(49 * DIA), encolados: 61, enviados: 61, recompraTratados: 14, recompraControl: 1, ingresoTratadosCentavos: 412_000, ingresoControlCentavos: 19_500 },
  ];
}

const solicitudesPrivacidad = () => {
  const base = { telefono: "+529995550101", canal: "whatsapp", identidadVerificadaPor: "whatsapp_numero", ejecucionVenceEn: null, notaResolucion: null, estado: "recibida" };
  return [
    { ...base, id: "arco-1", folio: "ARCO-0011", derecho: "cancelacion", plazo: "vencida", solicitadaEn: hace(26 * DIA), respuestaVenceEn: hace(6 * DIA) },
    { ...base, id: "arco-2", folio: "ARCO-0014", derecho: "rectificacion", plazo: "por_vencer", solicitadaEn: hace(18 * DIA), respuestaVenceEn: hace(-2 * DIA) },
    { ...base, id: "arco-3", folio: "ARCO-0017", derecho: "acceso", plazo: "en_plazo", solicitadaEn: hace(4 * DIA), respuestaVenceEn: hace(-16 * DIA) },
  ];
};

function propuestas() {
  const base = { propertyId: PRIMERA, nivel: "A", estado: "pendiente", resultado: null, decididaAt: null, motivo: null };
  return [
    { ...base, id: "pr-1", tipo: "agotado", titulo: "Marcar agotado por hoy: Tacos al pastor (orden)", payload: { product_id: "p-1", producto: "Tacos al pastor (orden)" }, imagenUrl: "https://fotos.example.test/p-1.webp", evidencia: { pedidos_cancelados_sin_producto: 2 }, propuestaAt: hace(12), venceAt: hace(-40) },
    { ...base, id: "pr-2", tipo: "aviso_retraso", titulo: "Avisar retraso del pedido #1216", payload: { order_number: 1216, borrador: "Hola, tu pedido #1216 viene con unos 15 minutos de retraso. Te avisamos en cuanto salga. Gracias por tu paciencia." }, evidencia: { minutos_tarde: 15 }, propuestaAt: hace(3), venceAt: hace(-57) },
    { ...base, id: "pr-3", tipo: "diferencia_conciliacion", titulo: "Revisar la diferencia de Rappi de la semana pasada", payload: { liquidaciones_centavos: 1_284_500, softrestaurant_centavos: 1_423_000, diferencia_centavos: -138_500 }, evidencia: { diferencia_centavos: -138_500 }, propuestaAt: hace(300), venceAt: hace(-5 * DIA) },
  ];
}

const notificaciones = (slug: string) => {
  const base = { vertical: "restaurantes", entidadTipo: null, entidadId: null, organizationId: null };
  const a = (r: string): string => `/restaurantes/${slug}${r}`;
  return [
    { ...base, id: "n-1", titulo: "Cliente pide a una persona", cuerpo: "Lleva 14 minutos esperando en WhatsApp.", createdAt: hace(14), readAt: null, tipo: "restaurantes.handoff.solicitado", categoria: "conversaciones", severidad: "critica", enlace: a("/conversaciones") },
    { ...base, id: "n-2", titulo: "Pedido 1200 por aceptar", cuerpo: "Entró por WhatsApp.", createdAt: hace(1), readAt: null, tipo: "restaurantes.pedido.nuevo", categoria: "pedidos", severidad: "atencion", enlace: a("/pedidos") },
    { ...base, id: "n-3", titulo: "Entrega tardía del pedido 1229", cuerpo: "Va 66 minutos después de lo prometido.", createdAt: hace(20), readAt: null, tipo: "restaurantes.pedido.entrega_tardia", categoria: "pedidos", severidad: "atencion", enlace: a("/en-vivo") },
    { ...base, id: "n-4", titulo: "Cierre del día completado", cuerpo: null, createdAt: hace(700), readAt: hace(600), tipo: "restaurantes.cierre.completado", categoria: "cierres", severidad: "info", enlace: a("/cierres") },
  ];
};

/** Deja listo el estado del escenario la primera vez que la cuenta entra. */
export function sembrarCuentaGrande(estado: EstadoEscenario, persona: Persona): void {
  if (!AMBAS.includes(persona.orgSlug)) return;
  estado.obtener("grande.sembrada", () => {
    const suc = sucursalesDe(persona.orgSlug);
    estado.guardar("rest.branches", suc.map(({ address: _a, ...s }) => s));
    estado.guardar("rest.sucursal", { propertyId: PRIMERA, name: suc[0]!.name, slug: suc[0]!.slug, status: "active", phone: "+529995550100", address: suc[0]!.address, lat: 20.9674, lng: -89.6237 });
    estado.guardar("rest.ordenes", pedidosPanel(suc));
    estado.guardar("operacion.cola", pedidosCola());
    estado.guardar("rest.productos", [...PRODUCTOS_SEMILLA.map((x) => ({ ...structuredClone(x), imageUrl: `https://fotos.example.test/${x.id}.webp` })), { ...structuredClone(PRODUCTOS_SEMILLA[0]!), id: "p-3", name: PLATILLOS[1]!.name, price: 480, imageUrl: "https://fotos.example.test/p-3.webp", displayOrder: 3 }]);
    estado.guardar("rest.promos", promociones());
    estado.guardar("rest.marketing.campanas", campanas());
    estado.guardar("rest.arco", solicitudesPrivacidad());
    estado.guardar("rest.propuestas", propuestas());
    estado.guardar("notificaciones", notificaciones(persona.orgSlug));
    estado.guardar("rest.avisos.umbrales", suc.map((s, i) => ({ propertyId: s.propertyId, nombre: s.name, entregaTardiaMin: i === 2 ? 60 : null })));
    return true;
  });
}

function enVivo(p: Peticion) {
  const abiertos = p.estado.obtener<ReturnType<typeof pedidosPanel>>("rest.ordenes", () => []).filter((o) => ["pending", "preparando", "listo_para_recoger", "en_camino"].includes(o.status) && Date.parse(o.createdAt) > Date.now() - 24 * 60 * MIN);
  const punto = (i: number, r: number) => ({ lat: 20.967 + Math.sin(i * 1.7) * r, lng: -89.624 + Math.cos(i * 1.7) * r });
  const choferes = REPARTIDORES.filter((r) => r.disponible).map((r, i) => {
    const suyos = abiertos.filter((o) => o.assignedRepartidorId === r.id);
    return { userId: r.id, nombre: r.nombre, pedidosAbiertos: suyos.length, estadoUbicacion: "reciente" as const, ubicacion: { ...punto(i + 1, 0.012), precisionM: 12, rumbo: 40 + i * 70, velocidadMps: 6, orderId: suyos[0]?.id ?? null, recordedAt: hace(0.5), antiguedadS: 30 } };
  });
  return {
    disponible: true, propertyId: PRIMERA, generadoAt: hace(0), sucursal: { lat: 20.967, lng: -89.624 },
    pedidos: abiertos.map((o, i) => {
      const min = (Date.now() - Date.parse(o.createdAt)) / MIN;
      const listo = o.status === "listo_para_recoger" || o.status === "en_camino";
      return { id: o.id, numero: o.orderNumber, estado: o.status, canal: o.canal, cliente: o.customerName, createdAt: o.createdAt, listoAt: listo ? hace(min / 3) : null, salioAt: o.status === "en_camino" ? hace(Math.max(1, min / 3 - 2)) : null, estimatedDeliveryAt: null, destino: o.canal === "domicilio" ? { ...punto(i, 0.02), fuente: "cliente_ubicacion" } : null, repartidor: choferes.find((c) => c.userId === o.assignedRepartidorId) ?? null };
    }),
    repartidores: choferes,
  };
}

const NOMBRES_MATRIZ = ["Cochinita pibil con cebolla morada y habanero (kilo)", "Tacos al pastor (orden)", "Agua de horchata", "Sopa de lima", "Panucho", "Salbut", "Poc chuc para compartir (cuatro personas)", "Flan de queso"];
function matriz(p: Peticion) {
  const suc = deLaSesion(p);
  return {
    disponible: true,
    sucursales: suc.map((s) => ({ id: s.propertyId, nombre: s.name })),
    productos: NOMBRES_MATRIZ.map((nombre, i) => ({ id: `prod-${i + 1}`, nombre, categoria: i === 2 ? "Bebidas" : i === 7 ? "Postres" : "Platillos", precioBase: 32 + i * 21 })),
    // Un hueco (sin celda) es «no se vende ahi»; tres agotados en dos sucursales.
    celdas: NOMBRES_MATRIZ.flatMap((_, i) =>
      suc.flatMap((s, j) => ((i + j) % 6 === 5 ? [] : [{ productoId: `prod-${i + 1}`, sucursalId: s.propertyId, precio: 32 + i * 21 + (j === 1 ? 3 : 0), disponible: !((i === 0 && j < 2) || (i === 4 && j === 0)), agotadoHasta: i === 0 && j < 2 ? dia(-1) : null }])),
    ),
    puedeEditar: p.persona?.rol === "owner" || p.persona?.rol === "admin",
  };
}

type Kpi = { id: string; valor: { valor: number | null }; base?: number | null; variacion: { tipo: string; valor: number | null } };
type Columna = { propertyId: string; nombre: string; sumas: Record<string, number>; kpis: Kpi[] };
/** Todo el grupo con tres marcas: tres columnas reales del CFO sintetico con otro nombre y el total sumado de esas tres. */
function resumenGrupo(p: Peticion) {
  const vista = structuredClone(datosCfoSinteticos().resumen["todas|impacto"]) as Record<string, unknown> & { kpis: { porSucursal: Columna[]; total: Omit<Columna, "propertyId" | "nombre"> }; titular: { cifra: { valor: number } }; hallazgos: { propertyId: string | null }[] };
  const marcas = MARCAS();
  const origen = [idCfo(1), idCfo(3), idCfo(4)];
  const columnas = origen.map((id, i) => ({ ...vista.kpis.porSucursal.find((c) => c.propertyId === id)!, propertyId: marcas[i]!.propertyId, nombre: marcas[i]!.name }));
  const suma = (f: (c: Columna) => number | null | undefined): number => columnas.reduce((s, c) => s + (f(c) ?? 0), 0);
  const de = (id: string) => (c: Columna) => c.kpis.find((k) => k.id === id);
  const total = vista.kpis.total;
  for (const clave of Object.keys(total.sumas)) if (typeof total.sumas[clave] === "number") total.sumas[clave] = suma((c) => c.sumas[clave]);
  for (const id of ["ventas_netas", "pedidos"]) {
    const k = total.kpis.find((x) => x.id === id)!;
    k.valor.valor = suma((c) => de(id)(c)?.valor.valor);
    k.base = suma((c) => de(id)(c)?.base);
    k.variacion = { ...k.variacion, valor: k.base > 0 ? Math.round(((k.valor.valor - k.base) / k.base) * 1000) / 10 : null };
  }
  const ventas = total.kpis.find((x) => x.id === "ventas_netas")!.valor.valor!;
  const ticket = total.kpis.find((x) => x.id === "ticket")!;
  ticket.valor.valor = Math.round(ventas / total.kpis.find((x) => x.id === "pedidos")!.valor.valor!);
  vista.titular.cifra.valor = ventas;
  vista.hallazgos = vista.hallazgos.filter((h) => h.propertyId === null);
  return { ...vista, alcance: { ...(vista.alcance as object), propertyIds: marcas.map((m) => m.propertyId) }, sucursales: marcas.map((m) => ({ propertyId: m.propertyId, nombre: m.name, slug: m.slug })), kpis: { ...vista.kpis, porSucursal: columnas, total }, rol: p.persona?.rol };
}

function cobros(p: Peticion) {
  const suc = deLaSesion(p);
  const enCuenta = p.query.get("alcance") === "cuenta";
  const vistas = enCuenta ? suc : suc.slice(0, 1);
  const partes = (i: number, d: number) => ({ efectivo: 182_000 + i * 9_000 + d * 4_000, tarjeta: 95_500 + i * 4_000, transferencia: 41_000 + d * 1_500, sin_dato: 0 });
  const dias = [0, 1, 2].flatMap((d) =>
    vistas.map((s, i) => {
      const porMetodo = partes(i, d);
      const cobrado = porMetodo.efectivo + porMetodo.tarjeta + porMetodo.transferencia;
      const cierre = d === 0 ? null : cobrado + (i === 2 && d === 1 ? -21_500 : 0);
      const sr = d === 2 ? null : cobrado + 88_000;
      return { dia: dia(d), propertyId: s.propertyId, pedidos: 18 + i, porMetodo, cobradoCentavos: cobrado, propinaCentavos: 12_000, cierreCentavos: cierre, diferenciaCierreCentavos: cierre === null ? null : cobrado - cierre, softrestaurantCentavos: sr, diferenciaSrCentavos: sr === null ? null : cobrado - sr, plataformasBrutoCentavos: null };
    }),
  );
  const t = (k: "efectivo" | "tarjeta" | "transferencia") => dias.reduce((s, d) => s + d.porMetodo[k], 0);
  const cobrado = dias.reduce((s, d) => s + d.cobradoCentavos, 0);
  return {
    disponible: true, alcance: enCuenta ? "cuenta" : "sucursal", sucursales: vistas.map((s) => ({ propertyId: s.propertyId, nombre: s.name })), desde: p.query.get("desde") ?? dia(6), hasta: p.query.get("hasta") ?? dia(0),
    totales: { pedidos: dias.reduce((s, d) => s + d.pedidos, 0), cobradoCentavos: cobrado, propinaCentavos: 12_000 * dias.length, porMetodo: { efectivo: t("efectivo"), tarjeta: t("tarjeta"), transferencia: t("transferencia"), sin_dato: 0 } },
    dias, plataformas: [], canales: { directoCentavos: cobrado, appsCentavos: null, appsFuente: null, pctApps: null }, lotesImportados: 0,
  };
}

function bandeja(p: Peticion) {
  const cobertura = { sinCobertura: false, turnosVigentes: [{ id: "turno-1", nombre: "Comida", inicia: "12:00", termina: "01:00" }], guardia: [{ userId: "usr-1", nombre: "Lucía Xool", turno: "Comida", orden: 1 }] };
  const base = { canal: "whatsapp", handoffId: null, motivo: null, solicitadaEn: null, tomadaPor: null, tomadaPorNombre: null, resultadoVoz: null, escalacion: null };
  const espera = (nivel: 0 | 1 | 2, min: number) => ({ nivel, minutosEspera: min, topeMin: 15, sinCobertura: false, avisarAdministracion: nivel === 2, destinatarios: [{ userId: "usr-1", nombre: "Lucía Xool", orden: 1 }] });
  const items = [
    { ...base, conversationId: "conv-1", telefono: "+529995550101", vistaPrevia: "Ya pasó una hora y mi pedido no llega, necesito hablar con alguien del restaurante por favor", actividadEn: hace(14), estado: "pendiente", handoffId: "ho-1", motivo: "El cliente pidió hablar con una persona", solicitadaEn: hace(14), escalacion: espera(2, 14) },
    { ...base, conversationId: "conv-2", telefono: "+529995550102", vistaPrevia: "¿Hacen banquetes para 200 personas?", actividadEn: hace(6), estado: "pendiente", handoffId: "ho-2", motivo: "Evento", solicitadaEn: hace(6), escalacion: espera(1, 6) },
    { ...base, conversationId: "conv-3", telefono: "+529995550103", vistaPrevia: "Me cobraron dos veces", actividadEn: hace(2), estado: "pendiente", handoffId: "ho-3", motivo: "Cobro", solicitadaEn: hace(2), escalacion: espera(0, 2) },
    { ...base, conversationId: "conv-4", telefono: "+529995550104", vistaPrevia: "Gracias, quedo al pendiente", actividadEn: hace(9), estado: "tomada", handoffId: "ho-4", motivo: "Queja", solicitadaEn: hace(30), tomadaPor: "usr-1", tomadaPorNombre: "Lucía Xool" },
    ...[3, 8, 15, 22, 40].map((m, i) => ({ ...base, ...(i === 2 ? { canal: "voz", resultadoVoz: "pedido_creado" } : {}), conversationId: `conv-1${i}`, telefono: `+52999555011${i}`, vistaPrevia: ["Dos órdenes de pastor y una horchata", "¿Tienen terminal a domicilio?", "Pedido tomado por teléfono", "Calle 60 por 45, la casa azul", "Muchas gracias"][i]!, actividadEn: hace(m), estado: "agente" })),
    { ...base, conversationId: "conv-9", telefono: "+529995550109", vistaPrevia: "Todo bien, gracias", actividadEn: hace(DIA), estado: "cerrada", handoffId: "ho-9" },
  ];
  const estado = p.query.get("estado");
  const vistos = estado ? items.filter((x) => x.estado === estado) : items;
  return { disponible: true, total: vistos.length, nextOffset: null, cobertura, items: vistos };
}

function hilo(p: Peticion) {
  const m = (rol: string, texto: string, min: number, autor?: string) => ({ rol, texto, creadoEn: hace(min), ...(autor ? { autor } : {}) });
  return {
    canal: p.params["canal"], conversationId: p.params["conversationId"], transcripcionDisponible: true,
    mensajes: [
      m("cliente", "Hola, buenas tardes", DIA + 40), m("agente", "Hola, soy Mari de La Ermita. ¿Qué le preparo?", DIA + 39), m("cliente", "Nada, solo preguntaba el horario", DIA + 38), m("agente", "Abrimos de 12:00 p. m. a 1:00 a. m.", DIA + 37),
      m("cliente", "Quiero saber de mi pedido", 20), m("cliente", "Ya pasó una hora", 19), m("agente", "Su pedido va en camino. ¿Le puedo ayudar con algo más?", 18), m("cliente", "Ya pasó una hora y mi pedido no llega, necesito hablar con alguien del restaurante por favor", 14),
      m("humano", "Hola, soy Lucía. Ya hablé con el repartidor, llega en cinco minutos.", 8, "Lucía Xool"),
    ],
    handoff: { handoffId: "ho-1", estado: "tomada", solicitadoPor: "agente", motivo: "El cliente pidió hablar con una persona", solicitadaEn: hace(14), tomadaPor: "usr-1", tomadaPorNombre: "Lucía Xool", tomadaEn: hace(9) },
    notas: [{ id: "nota-1", autor: "Lucía Xool", texto: "Se le ofreció una horchata en el siguiente pedido.", creadoEn: hace(7) }],
  };
}

const uso = {
  disponible: true, periodo: dia(0).slice(0, 7), zonaHoraria: "America/Merida",
  mensajes: { usado: 3_120, limite: 4_000, accion: "avisar", excedente: 0, proactivosOmitidos: 0 },
  plan: { id: "crecimiento", nombre: "Crecimiento" }, prueba: { activa: false, terminaEn: null, diasRestantes: null }, portal: { disponible: true, explicacion: null },
};

export const rutasCuentasGrandes: readonly Ruta[] = [
  { metodo: "GET", patron: `${B}/mapas/en-vivo`, soloOrg: AMBAS, roles: GESTION, manejador: enVivo },
  { metodo: "GET", patron: `${B}/mapas/carga-cocina`, soloOrg: AMBAS, roles: GESTION, manejador: () => ({ disponible: true, abiertos: 20, capacidadP90: 22, muestras: 44, horaLocal: 14, generadoAt: hace(0) }) },
  { metodo: "GET", patron: `${B}/catalogo/matriz`, soloOrg: AMBAS, roles: GESTION, manejador: matriz },
  { metodo: "GET", patron: `${B}/cfo/resumen`, soloOrg: [GRUPO], roles: GESTORES, manejador: resumenGrupo },
  { metodo: "GET", patron: `${B}/cobros`, soloOrg: AMBAS, roles: GESTORES, manejador: cobros },
  { metodo: "GET", patron: `${B}/conversaciones/:canal/:conversationId`, soloOrg: AMBAS, manejador: hilo },
  { metodo: "GET", patron: `${B}/conversaciones`, soloOrg: AMBAS, manejador: bandeja },
  { metodo: "GET", patron: "/billing/uso", soloOrg: AMBAS, manejador: () => uso },
  { metodo: "GET", patron: `${B}/sucursales`, soloOrg: AMBAS, manejador: (p) => ({ branches: deLaSesion(p).map((s, i) => ({ propertyId: s.propertyId, name: s.name, slug: s.slug, status: i === 6 ? "inactive" : "active", phone: "+529995550100", address: s.address, lat: 20.9674 + i * 0.01, lng: -89.6237 + i * 0.01 })) }) },
  {
    metodo: "GET",
    patron: `${B}/sucursales/:branchId`,
    soloOrg: AMBAS,
    manejador: (p) => {
      const s = deLaSesion(p).find((x) => x.propertyId === p.params["branchId"]);
      return s ? { branch: { propertyId: s.propertyId, name: s.name, slug: s.slug, status: "active", phone: "+529995550100", address: s.address, lat: 20.9674, lng: -89.6237 } } : fallo(404, "Sucursal no encontrada.");
    },
  },
  {
    metodo: "GET",
    patron: `${B}/operacion/viajes`,
    soloOrg: AMBAS,
    roles: GESTION,
    manejador: async (p) => {
      // La forma y las tarjetas son las de siempre; aqui solo cambia quien reparte.
      const { rutasOperacionEncargado } = await import("./operacion-encargado.ts");
      const v = (await rutasOperacionEncargado.find((r) => r.patron.endsWith("/operacion/viajes"))!.manejador(p)) as { cuerpo: { enCamino: { repartidorId: string | null }[] } };
      return { ...v.cuerpo, repartidores: REPARTIDORES.map((r) => ({ id: r.id, nombre: r.nombre, activos: v.cuerpo.enCamino.filter((m) => m.repartidorId === r.id).length, disponible: r.disponible, sugerido: r.id === uuid(904) })) };
    },
  },
];
