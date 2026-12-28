import type { NombreImagenPase } from "../ImagenPase";
import type { CopilotoDirecta } from "./tipos";

/** Qué forma tendrá la respuesta: la que el catálogo del servidor ya eligió para esa consulta. */
export type FormaRespuesta = "linea" | "barras" | "lista" | "cifra";

const FORMA: Readonly<Record<string, FormaRespuesta>> = {
  ventas_por_dia: "linea",
  horas_pico: "barras",
  ventas_por_sucursal: "lista",
  productos_mas_vendidos: "lista",
  pedidos_por_canal: "barras",
  ticket_medio: "cifra",
  clientes_recurrentes: "cifra",
  promociones: "lista",
  cfo_resumen: "cifra",
  cfo_clientes: "cifra",
  cfo_lo_mas_importante: "lista",
  cfo_estado_resultados: "lista",
  cfo_comparar_sucursales: "lista",
  cfo_platillos: "lista",
  cfo_agente: "lista",
};
const PATRONES: Readonly<Record<string, FormaRespuesta>> = { dia_semana: "barras", hora: "barras", colonias: "lista" };

const IMAGEN: Readonly<Record<string, NombreImagenPase>> = {
  ventas_por_dia: "grafica", horas_pico: "reloj", ventas_por_sucursal: "fachada", productos_mas_vendidos: "carta", pedidos_por_canal: "conversacion",
  ticket_medio: "comanda", clientes_recurrentes: "clientes", promociones: "promocion", cfo_resumen: "archivo", cfo_clientes: "clientes",
  cfo_lo_mas_importante: "campana", cfo_estado_resultados: "archivo", cfo_comparar_sucursales: "fachada", cfo_platillos: "carta", cfo_agente: "llamada",
  cfo_patrones: "calendario",
};

/** La ilustración de la tarjeta, según de qué trata la consulta. */
export const imagenDe = (directa: CopilotoDirecta | undefined): NombreImagenPase | null => (directa ? (IMAGEN[directa.tool] ?? null) : null);

/** `null` = consulta que no está en la lista (otra vertical, texto libre): la tarjeta va sin trazo. */
export function formaDe(directa: CopilotoDirecta | undefined): FormaRespuesta | null {
  if (!directa) return null;
  if (directa.tool === "cfo_patrones") return PATRONES[String(directa.args?.["vista"] ?? "hora")] ?? "barras";
  return FORMA[directa.tool] ?? null;
}

/** Silueta de lo que va a contestar, sin una sola cifra: línea, barras, lista o número grande. */
export function TrazoPregunta({ forma }: { readonly forma: FormaRespuesta }) {
  return (
    <svg viewBox="0 0 56 32" aria-hidden="true" data-forma={forma} className="h-8 w-14 shrink-0">
      {forma === "linea" ? <path d="M2 24 12 17l10 4 11-11 10 5L54 5" fill="none" className="stroke-chart-1" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /> : null}
      {forma === "barras" ? [12, 20, 28, 17, 9].map((h, i) => <rect key={i} x={3 + i * 11} y={31 - h} width={7} height={h} rx={2} className={i === 2 ? "fill-chart-1" : "fill-chart-4"} />) : null}
      {forma === "lista" ? [52, 38, 24].map((w, i) => <rect key={w} x={2} y={3 + i * 10} width={w} height={6} rx={3} className={i === 0 ? "fill-chart-1" : "fill-chart-4"} />) : null}
      {forma === "cifra" ? (
        <>
          <rect x={2} y={6} width={34} height={13} rx={4} className="fill-chart-1" />
          <rect x={2} y={24} width={50} height={4} rx={2} className="fill-chart-4" />
        </>
      ) : null}
    </svg>
  );
}
