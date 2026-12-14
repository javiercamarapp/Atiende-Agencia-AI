// Fixtures de las paginas «ops» (migracion 116): Indicadores de operacion, metas, Solicitudes y matriz de Disponibilidad. Forma = tipos de
// apps/web/src/verticals/restaurantes/lib/reportes-ops-client.ts. Datos ficticios; las metas guardadas se reflejan en el GET siguiente del escenario.
// La edicion de la matriz usa las rutas ya simuladas de restaurantes-panel.ts (branch-availability) y restaurantes-qa5.ts (autopiloto/agotado).
import type { Ruta } from "../tipos.ts";
import { propiedadDe } from "../personas.ts";
import { fallo } from "../respuestas.ts";

const PROP = propiedadDe("restaurantes");
const B = "/v1/restaurantes/:id/admin";
const OWNER_ADMIN = ["owner", "admin"] as const;
const GESTION = ["owner", "admin", "staff"] as const;
const CLAVE_METAS = "reportesOps.metas";
const hace = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

type Metas = { metaCancelacionPct: number | null; metaQuejaPct: number | null; metaDemoraPct: number | null };
const METAS_INICIALES: Metas = { metaCancelacionPct: 5, metaQuejaPct: null, metaDemoraPct: 10 };

function fecha(desplazamientoDias: number): string {
  return new Date(Date.now() - desplazamientoDias * 86_400_000).toISOString().slice(0, 10);
}

function indicadores(desde: string | null, hasta: string | null, metas: Metas, rol: string) {
  const d = desde ?? fecha(6);
  const h = hasta ?? fecha(0);
  const cumple = (valor: number | null, meta: number | null) => (valor === null || meta === null ? null : valor * 100 <= meta);
  return {
    disponible: true,
    periodo: { desde: d, hasta: h },
    anterior: { desde: fecha(13), hasta: fecha(7) },
    zonaHoraria: "America/Merida",
    indicadores: [
      { clave: "cancelacion", valor: 0.06, numerador: 3, denominador: 50, anterior: 0.08, meta: metas.metaCancelacionPct, cumpleMeta: cumple(0.06, metas.metaCancelacionPct) },
      { clave: "queja", valor: 0.0455, numerador: 2, denominador: 44, anterior: 0.025, meta: metas.metaQuejaPct, cumpleMeta: cumple(0.0455, metas.metaQuejaPct) },
      { clave: "demora", valor: null, numerador: 0, denominador: 0, anterior: null, meta: metas.metaDemoraPct, cumpleMeta: null },
    ],
    canceladosSinProducto: 1,
    pedidos: 50,
    pedidosAnterior: 38,
    preparacion: { minutos: 17.5, anterior: 19, muestras: 41 },
    productos: { disponibles: 46, agotados: 2, agotadosHoy: 1 },
    metas,
    puedeEditarMetas: rol === "owner",
  };
}

function solicitudes(tipo: string | null) {
  const todas = [
    { id: "sol-1", tipo: "exportacion", accion: "historial.exportado", estado: "completada", origen: "staff", actorNombre: "Dueña Demo", propertyId: null, sucursal: null, detalle: "formato=xlsx", creadaAt: hace(30) },
    { id: "sol-2", tipo: "cierre", accion: "cierre.dia_automatico", estado: "completada", origen: "sistema", actorNombre: null, propertyId: PROP.id, sucursal: PROP.nombre, detalle: `dia ${fecha(1)}`, creadaAt: hace(420) },
    { id: "sol-3", tipo: "importacion_clientes", accion: "clientes.importados", estado: "con_rechazos", origen: "staff", actorNombre: "Dueña Demo", propertyId: null, sucursal: null, detalle: "creados=120 actualizados=4 sin_cambios=0 rechazados=3", creadaAt: hace(2880) },
    { id: "sol-4", tipo: "importacion_softrestaurant", accion: "cfo.sr_importado", estado: "aplicada", origen: "staff", actorNombre: "Admin Demo", propertyId: PROP.id, sucursal: PROP.nombre, detalle: "renglones=310;aceptados=310;rechazados=0;dias=7", creadaAt: hace(4320) },
  ];
  return { disponible: true, items: tipo ? todas.filter((s) => s.tipo === tipo) : todas, limite: 200 };
}

function matriz(rol: string) {
  return {
    disponible: true,
    sucursales: [{ id: PROP.id, nombre: PROP.nombre }, { id: "prop-norte", nombre: "Sucursal Norte" }],
    productos: [
      { id: "prod-1", nombre: "Cochinita pibil", categoria: "Tacos", precioBase: 32 },
      { id: "prod-2", nombre: "Agua de horchata", categoria: "Bebidas", precioBase: 25 },
    ],
    celdas: [
      { productoId: "prod-1", sucursalId: PROP.id, precio: 32, disponible: true, agotadoHasta: null },
      { productoId: "prod-1", sucursalId: "prod-norte", precio: 34, disponible: false, agotadoHasta: fecha(-1) },
      { productoId: "prod-2", sucursalId: PROP.id, precio: 25, disponible: true, agotadoHasta: null },
    ],
    puedeEditar: rol === "owner" || rol === "admin",
  };
}

function leerMetas(cuerpo: unknown): Metas | null {
  if (!cuerpo || typeof cuerpo !== "object") return null;
  const c = cuerpo as Record<string, unknown>;
  const ok = (v: unknown) => v === null || (typeof v === "number" && v >= 0 && v <= 100);
  if (!ok(c.metaCancelacionPct) || !ok(c.metaQuejaPct) || !ok(c.metaDemoraPct)) return null;
  return { metaCancelacionPct: c.metaCancelacionPct as number | null, metaQuejaPct: c.metaQuejaPct as number | null, metaDemoraPct: c.metaDemoraPct as number | null };
}

export const rutasRestaurantesReportesOps: readonly Ruta[] = [
  {
    metodo: "GET",
    patron: `${B}/kpis/operacion`,
    roles: OWNER_ADMIN,
    manejador: (p) => indicadores(p.query.get("desde"), p.query.get("hasta"), p.estado.obtener(CLAVE_METAS, () => METAS_INICIALES), p.persona?.rol ?? ""),
  },
  {
    metodo: "PUT",
    patron: `${B}/kpis/operacion/metas`,
    roles: ["owner"],
    manejador: (p) => {
      const metas = leerMetas(p.cuerpo);
      if (!metas) return fallo(400, "Metas inválidas.");
      p.estado.guardar(CLAVE_METAS, metas);
      return { metas };
    },
  },
  { metodo: "GET", patron: `${B}/solicitudes`, roles: OWNER_ADMIN, manejador: (p) => solicitudes(p.query.get("tipo")) },
  { metodo: "GET", patron: `${B}/catalogo/matriz`, roles: GESTION, manejador: (p) => matriz(p.persona?.rol ?? "") },
];
