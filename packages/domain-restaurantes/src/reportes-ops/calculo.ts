// Calculo puro de los indicadores de operacion. Regla de honestidad: sin denominador no hay porcentaje (`valor: null` = «sin dato»), nunca un 0 % inventado.
import type { ConteosOperacion, MetasOperacion } from "./tipos.ts";

export const REPORTES_OPS_DIAS_MAX = 367;
export const META_OPS_MIN = 0;
export const META_OPS_MAX = 100;

export type ClaveIndicador = "cancelacion" | "queja" | "demora";

export interface Indicador {
  readonly clave: ClaveIndicador;
  /** Fraccion 0-1, o `null` sin denominador. */
  readonly valor: number | null;
  readonly numerador: number;
  readonly denominador: number;
  /** Mismo indicador en el periodo anterior de igual duracion; `null` sin denominador alli. */
  readonly anterior: number | null;
  /** Meta en puntos porcentuales; `null` = sin meta. */
  readonly meta: number | null;
  /** Mas bajo es mejor en los tres: cumple si valor <= meta. `null` sin dato o sin meta. */
  readonly cumpleMeta: boolean | null;
}

export interface ResultadoIndicadores {
  readonly indicadores: readonly Indicador[];
  readonly canceladosSinProducto: number;
  readonly pedidos: number;
  readonly pedidosAnterior: number;
  readonly preparacion: { readonly minutos: number | null; readonly anterior: number | null; readonly muestras: number };
  readonly productos: { readonly disponibles: number; readonly agotados: number; readonly agotadosHoy: number };
}

const fraccion = (n: number, d: number): number | null => (d > 0 ? n / d : null);

function indicador(clave: ClaveIndicador, n: number, d: number, nAnt: number, dAnt: number, meta: number | null): Indicador {
  const valor = fraccion(n, d);
  return {
    clave,
    valor,
    numerador: n,
    denominador: d,
    anterior: fraccion(nAnt, dAnt),
    meta,
    cumpleMeta: valor === null || meta === null ? null : valor * 100 <= meta + 1e-9,
  };
}

export function calcularIndicadores(actual: ConteosOperacion, anterior: ConteosOperacion, metas: MetasOperacion | null): ResultadoIndicadores {
  return {
    indicadores: [
      indicador("cancelacion", actual.cancelados, actual.pedidos, anterior.cancelados, anterior.pedidos, metas?.metaCancelacionPct ?? null),
      indicador("queja", actual.entregadosConQueja, actual.entregados, anterior.entregadosConQueja, anterior.entregados, metas?.metaQuejaPct ?? null),
      indicador("demora", actual.entregadosTarde, actual.entregadosConPromesa, anterior.entregadosTarde, anterior.entregadosConPromesa, metas?.metaDemoraPct ?? null),
    ],
    canceladosSinProducto: actual.canceladosSinProducto,
    pedidos: actual.pedidos,
    pedidosAnterior: anterior.pedidos,
    preparacion: {
      minutos: actual.preparacionMuestras > 0 ? actual.preparacionMinPromedio : null,
      anterior: anterior.preparacionMuestras > 0 ? anterior.preparacionMinPromedio : null,
      muestras: actual.preparacionMuestras,
    },
    productos: { disponibles: actual.productosDisponibles, agotados: actual.productosAgotados, agotadosHoy: actual.productosAgotadosHoy },
  };
}

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const DIA_MS = 86_400_000;

function aMs(fecha: string): number {
  return Date.UTC(Number(fecha.slice(0, 4)), Number(fecha.slice(5, 7)) - 1, Number(fecha.slice(8, 10)));
}
const aFecha = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Fecha YYYY-MM-DD real (rechaza 2026-02-30). */
export function esFechaValida(fecha: string): boolean {
  return FECHA_RE.test(fecha) && aFecha(aMs(fecha)) === fecha;
}

/** Valida un periodo: fechas reales, `desde <= hasta` y a lo mas REPORTES_OPS_DIAS_MAX dias. Devuelve el motivo o `null`. */
export function errorDePeriodo(desde: string, hasta: string): string | null {
  if (!esFechaValida(desde) || !esFechaValida(hasta)) return "desde y hasta deben ser fechas YYYY-MM-DD.";
  const dias = (aMs(hasta) - aMs(desde)) / DIA_MS + 1;
  if (dias < 1) return "desde no puede ser posterior a hasta.";
  if (dias > REPORTES_OPS_DIAS_MAX) return `El periodo no puede pasar de ${REPORTES_OPS_DIAS_MAX} días.`;
  return null;
}

/** Periodo inmediato anterior de la misma duracion. */
export function periodoAnterior(desde: string, hasta: string): { readonly desde: string; readonly hasta: string } {
  const dias = (aMs(hasta) - aMs(desde)) / DIA_MS + 1;
  return { desde: aFecha(aMs(desde) - dias * DIA_MS), hasta: aFecha(aMs(desde) - DIA_MS) };
}

/** Restar dias a una fecha YYYY-MM-DD. */
export function restarDias(fecha: string, dias: number): string {
  return aFecha(aMs(fecha) - dias * DIA_MS);
}

const CAMPOS_METAS = ["metaCancelacionPct", "metaQuejaPct", "metaDemoraPct"] as const;

/** Valida el cuerpo de las metas: exactamente las tres claves, cada una null o numero 0-100 con a lo mas un decimal. Lanza Error con el motivo. */
export function validarMetasOperacion(raw: unknown): MetasOperacion {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Se esperaba { metaCancelacionPct, metaQuejaPct, metaDemoraPct }.");
  const cuerpo = raw as Record<string, unknown>;
  const extra = Object.keys(cuerpo).find((k) => !(CAMPOS_METAS as readonly string[]).includes(k));
  if (extra) throw new Error(`Campo no admitido: ${extra}.`);
  const salida: Record<string, number | null> = {};
  for (const campo of CAMPOS_METAS) {
    if (!(campo in cuerpo)) throw new Error(`Falta ${campo} (usa null para quitar la meta).`);
    const v = cuerpo[campo];
    if (v === null) {
      salida[campo] = null;
      continue;
    }
    if (typeof v !== "number" || !Number.isFinite(v) || v < META_OPS_MIN || v > META_OPS_MAX || Math.abs(Math.round(v * 10) - v * 10) > 1e-9) {
      throw new Error(`${campo} debe ser un porcentaje entre ${META_OPS_MIN} y ${META_OPS_MAX} con a lo más un decimal, o null.`);
    }
    salida[campo] = v;
  }
  return salida as unknown as MetasOperacion;
}
