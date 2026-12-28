// Correos al owner/admin del restaurante: un aviso critico de la campana y el resumen del dia. Los textos del aviso salen del catalogo de
// notificaciones (sin PII por construccion); el resumen solo lleva nombres de sucursal, conteos y pesos.
import { COLOR_ETIQUETA, componerCorreo, escapeHtml, URL_PANEL } from "./layout.ts";
import type { CorreoListo } from "./layout.ts";

export interface AvisoDuenioCorreo {
  readonly organizacion: string;
  readonly titulo: string;
  readonly cuerpo: string | null;
  readonly critico: boolean;
  /** Ruta interna del catalogo con el slug ya resuelto. */
  readonly ruta: string;
  readonly boton: string;
}

export function correoAvisoDuenio(a: AvisoDuenioCorreo): CorreoListo {
  return componerCorreo(a.titulo, {
    titulo: a.titulo,
    preheader: a.cuerpo ?? "Ábrelo en tu panel para atenderlo.",
    portada: "aviso",
    etiqueta: a.critico ? { texto: "Requiere atención ahora", color: COLOR_ETIQUETA.rojo } : { texto: "Por revisar", color: COLOR_ETIQUETA.ambar },
    parrafosHtml: [a.cuerpo ? escapeHtml(a.cuerpo) : "Ábrelo en tu panel para atenderlo."],
    tabla: { filas: [{ etiqueta: "Restaurante", valor: a.organizacion }] },
    boton: { texto: a.boton, url: `${URL_PANEL}${a.ruta}` },
    nota: "Puede haber más avisos del mismo tipo: en tu panel están todos. Para dejar de recibir avisos urgentes por correo, apágalos en Avisos.",
    piePorQueLlego: "Recibes este correo porque administras este restaurante en atiende.",
  });
}

export interface ResumenDiaSucursal {
  readonly nombre: string;
  readonly pedidos: number;
  readonly ventasCentavos: number;
  readonly cancelados: number;
}

const pesos = (centavos: number): string => new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(centavos / 100);
const entero = (n: number): string => new Intl.NumberFormat("es-MX").format(n);
const conteo = (n: number): string => `${entero(n)} ${n === 1 ? "pedido" : "pedidos"}`;

export function correoResumenDia(r: { readonly organizacion: string; readonly slug: string; readonly fecha: string; readonly sucursales: readonly ResumenDiaSucursal[] }): CorreoListo {
  const dia = new Intl.DateTimeFormat("es-MX", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${r.fecha}T00:00:00Z`));
  const pedidos = r.sucursales.reduce((n, s) => n + s.pedidos, 0);
  const ventas = r.sucursales.reduce((n, s) => n + s.ventasCentavos, 0);
  const cancelados = r.sucursales.reduce((n, s) => n + s.cancelados, 0);
  const una = r.sucursales.length === 1 ? r.sucursales[0]! : null;
  // De mayor a menor y a la misma escala: el largo dice que sucursal empujo el dia. No se compara contra ayer: ese dato no llega aqui.
  const porVenta = [...r.sucursales].sort((a, b) => b.ventasCentavos - a.ventasCentavos);
  const mayor = porVenta[0]?.ventasCentavos ?? 0;
  return componerCorreo(`Resumen del ${dia} · ${r.organizacion}`, {
    titulo: `Resumen del ${dia}`,
    preheader: `${conteo(pedidos)} y ${pesos(ventas)} en ventas.`,
    portada: "resumen",
    parrafosHtml: [`Así cerró <strong>${escapeHtml(una ? `${r.organizacion}, ${una.nombre}` : r.organizacion)}</strong>.`],
    cifra: { etiqueta: "Ventas", valor: pesos(ventas) },
    kpis: [
      { etiqueta: "Pedidos", valor: entero(pedidos) },
      { etiqueta: "Cancelados", valor: entero(cancelados) },
    ],
    ...(una ? {} : { barras: { titulo: "Ventas por sucursal", filas: porVenta.map((s) => ({ etiqueta: s.nombre, valor: `${pesos(s.ventasCentavos)} · ${conteo(s.pedidos)}`, peso: mayor > 0 ? s.ventasCentavos / mayor : 0 })) } }),
    boton: { texto: "Ver el cierre completo", url: `${URL_PANEL}/restaurantes/${encodeURIComponent(r.slug)}/cierres` },
    nota: "Pedidos registrados en atiende; no incluye lo que se cobró solo en tu punto de venta. Para dejar de recibir este resumen, apágalo en Avisos.",
    piePorQueLlego: "Recibes este correo porque administras este restaurante en atiende.",
  });
}
