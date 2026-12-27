// Fixtures de Cobros y conciliacion (N4) y Automatizaciones (N8), migracion 117. Forma = apps/web/src/verticals/restaurantes/lib/cobros-client.ts
// y propuestas-client.ts (contrato en apps/api/src/routes/verticals/restaurantes/admin-cobros.ts y admin-propuestas.ts). Datos ficticios; sin
// nombres ni telefonos de clientes. Estado en memoria del proceso: importar agrega un lote y decidir cambia el estado de la propuesta.
import type { Peticion, Ruta } from "../tipos.ts";
import { conStatus, fallo } from "../respuestas.ts";
import { orgDe, propiedadDe } from "../personas.ts";

const PROP = propiedadDe("restaurantes");
const ORG = orgDe("restaurantes");
const B = "/v1/restaurantes/:id/admin";
const GESTORES = ["owner", "admin"] as const;
const GESTION = ["owner", "admin", "staff"] as const;
const dia = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const hace = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

type Lote = { id: string; propertyId: string; plataforma: "uber_eats" | "rappi" | "didi"; archivoNombre: string; periodoDesde: string; periodoHasta: string; filas: number; brutoCentavos: number; comisionCentavos: number; ajustesCentavos: number; netoCentavos: number; importadoAt: string };
const lotesDe = (p: Peticion): Lote[] => p.estado.obtener<Lote[]>("rest.cobros.lotes", () => []);

function resumen(desde: string, hasta: string, alcance: string, lotes: readonly Lote[]) {
  const porMetodo = (e: number, t: number, tr: number) => ({ efectivo: e, tarjeta: t, transferencia: tr, sin_dato: 0 });
  const dias = [
    { dia: dia(0), propertyId: PROP.id, pedidos: 18, porMetodo: porMetodo(182_000, 95_500, 41_000), cobradoCentavos: 318_500, propinaCentavos: 12_000, cierreCentavos: null, diferenciaCierreCentavos: null, softrestaurantCentavos: null, diferenciaSrCentavos: null, plataformasBrutoCentavos: null },
    { dia: dia(1), propertyId: PROP.id, pedidos: 22, porMetodo: porMetodo(201_000, 120_000, 52_500), cobradoCentavos: 373_500, propinaCentavos: 15_500, cierreCentavos: 373_500, diferenciaCierreCentavos: 0, softrestaurantCentavos: 512_000, diferenciaSrCentavos: -138_500, plataformasBrutoCentavos: lotes.length > 0 ? 96_000 : null },
  ];
  const apps = lotes.reduce((s, l) => s + l.brutoCentavos, 0);
  return {
    disponible: true,
    alcance: alcance === "cuenta" ? "cuenta" : "sucursal",
    sucursales: [{ propertyId: PROP.id, nombre: PROP.nombre }],
    desde,
    hasta,
    totales: { pedidos: 40, cobradoCentavos: 692_000, propinaCentavos: 27_500, porMetodo: porMetodo(383_000, 215_500, 93_500) },
    dias,
    plataformas: lotes.length === 0 ? [] : [{ plataforma: "rappi", filas: lotes.reduce((s, l) => s + l.filas, 0), brutoCentavos: apps, comisionCentavos: Math.round(apps * 0.2), ajustesCentavos: 0, netoCentavos: Math.round(apps * 0.8) }],
    canales: lotes.length === 0 ? { directoCentavos: 692_000, appsCentavos: null, appsFuente: null, pctApps: null } : { directoCentavos: 692_000, appsCentavos: apps, appsFuente: "liquidaciones", pctApps: Math.round((apps / (692_000 + apps)) * 1000) / 10 },
    lotesImportados: lotes.length,
  };
}

function vistaPrevia(cuerpo: Record<string, unknown>) {
  if (cuerpo.orgSlug !== ORG.slug) return fallo(403, "El archivo solo se puede importar en la organización de tu sesión.");
  return {
    ok: true,
    organizacion: { id: ORG.id, nombre: ORG.nombre, slug: ORG.slug },
    sucursal: { propertyId: PROP.id, nombre: PROP.nombre },
    plataforma: cuerpo.plataforma,
    encabezados: ["Order ID", "Fecha", "Venta bruta", "Comision", "Pago neto"],
    mapeo: { pedidoExterno: "Order ID", fecha: "Fecha", bruto: "Venta bruta", comision: "Comision", neto: "Pago neto" },
    aceptados: 3,
    rechazados: 0,
    errores: [],
    periodoDesde: dia(3),
    periodoHasta: dia(1),
    totales: { bruto: 96_000, comision: 19_200, ajustes: 0, neto: 76_800 },
    muestra: [{ pedido_externo: "RP-1001", fecha: dia(1), bruto_centavos: 32_000, comision_centavos: 6_400, ajustes_centavos: 0, neto_centavos: 25_600 }],
    huella: "a".repeat(64),
  };
}

const semillaPropuestas = (): Record<string, unknown>[] => [
  { id: "prop-agotado-1", propertyId: PROP.id, tipo: "agotado", nivel: "A", estado: "pendiente", titulo: "Marcar agotado por hoy: Cochinita", payload: { product_id: "p-3", producto: "Cochinita" }, imagenUrl: null, evidencia: { pedidos_cancelados_sin_producto: 2 }, resultado: null, propuestaAt: hace(12), venceAt: hace(-600), decididaAt: null, motivo: null },
  { id: "prop-retraso-1", propertyId: PROP.id, tipo: "aviso_retraso", nivel: "A", estado: "pendiente", titulo: "Avisar retraso del pedido #1003", payload: { order_number: 1003, borrador: "Hola, tu pedido #1003 viene con unos 15 minutos de retraso. Te avisamos en cuanto salga. Gracias por tu paciencia." }, evidencia: { minutos_tarde: 15 }, resultado: null, propuestaAt: hace(3), venceAt: hace(-57), decididaAt: null, motivo: null },
  { id: "prop-fecha-1", propertyId: PROP.id, tipo: "fecha_especial", nivel: "A", estado: "pendiente", titulo: "Nochebuena (24/12): revisar horario y promociones", payload: { fecha: "2026-12-24", nombre: "Nochebuena" }, evidencia: {}, resultado: null, propuestaAt: hace(60), venceAt: hace(-10_000), decididaAt: null, motivo: null },
];

const propuestasDe = (p: Peticion): Record<string, unknown>[] => p.estado.obtener("rest.propuestas", semillaPropuestas);

export const rutasRestaurantesCobrosPropuestas: readonly Ruta[] = [
  { metodo: "GET", patron: `${B}/cobros`, roles: GESTORES, manejador: (p) => resumen(p.query.get("desde") ?? dia(6), p.query.get("hasta") ?? dia(0), p.query.get("alcance") ?? "sucursal", lotesDe(p)) },
  { metodo: "GET", patron: `${B}/cobros/liquidaciones`, roles: GESTORES, manejador: (p) => ({ disponible: true, lotes: lotesDe(p) }) },
  { metodo: "POST", patron: `${B}/cobros/liquidaciones/vista-previa`, roles: GESTORES, manejador: (p) => vistaPrevia((p.cuerpo ?? {}) as Record<string, unknown>) },
  {
    metodo: "POST",
    patron: `${B}/cobros/liquidaciones`,
    roles: GESTORES,
    manejador: (p) => {
      const cuerpo = (p.cuerpo ?? {}) as Record<string, unknown>;
      const v = vistaPrevia(cuerpo);
      if (!("ok" in v)) return v;
      const lotes = lotesDe(p);
      const repetido = lotes.some((l) => l.archivoNombre === cuerpo.archivoNombre);
      if (!repetido) lotes.unshift({ id: `lote-${lotes.length + 1}`, propertyId: PROP.id, plataforma: "rappi", archivoNombre: String(cuerpo.archivoNombre), periodoDesde: dia(3), periodoHasta: dia(1), filas: 3, brutoCentavos: 96_000, comisionCentavos: 19_200, ajustesCentavos: 0, netoCentavos: 76_800, importadoAt: hace(0) });
      return conStatus(repetido ? 200 : 201, { ok: true, loteId: lotes[0]!.id, creado: !repetido, filas: 3, periodoDesde: dia(3), periodoHasta: dia(1), netoCentavos: 76_800, rechazados: 0, errores: [] });
    },
  },
  {
    metodo: "GET",
    patron: `${B}/propuestas`,
    roles: GESTION,
    manejador: (p) => {
      const vista = p.query.get("vista") ?? "pendientes";
      const lista = propuestasDe(p).filter((x) => (vista === "historial" ? x.estado !== "pendiente" : x.estado === "pendiente"));
      return { disponible: true, vista, propuestas: lista };
    },
  },
  {
    metodo: "POST",
    patron: `${B}/propuestas/:propuestaId/decidir`,
    roles: GESTION,
    manejador: (p) => {
      const x = propuestasDe(p).find((y) => y.id === p.params["propuestaId"]);
      if (!x) return fallo(403, "No tienes acceso a esa propuesta.");
      if (x.estado !== "pendiente") return fallo(409, "La propuesta ya no está pendiente.");
      const { decision, motivo } = (p.cuerpo ?? {}) as { decision?: string; motivo?: string | null };
      const estado = decision === "rechazar" ? "rechazada" : x.tipo === "agotado" ? "aplicada" : "aprobada";
      const resultado = decision === "rechazar" ? null : x.tipo === "aviso_retraso" ? { envio: "no_disponible", motivo: "whatsapp_no_conectado" } : x.tipo === "agotado" ? { marcado: true, agotado_hasta: dia(-1) } : { siguiente_paso: "revisar_horario" };
      Object.assign(x, { estado, resultado, decididaAt: hace(0), motivo: motivo ?? null });
      return { id: x.id, estado, resultado };
    },
  },
];
