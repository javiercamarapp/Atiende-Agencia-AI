// Escenarios de regresion de la RONDA 95 de los agentes de PM (ver `escenarios-r95.json`): cada falla vista en las corridas con LLM real, atada a la prueba determinista
// (candado del servidor, espejo del arnes o evaluador) que la cubre en CI y a los casos reales donde aparecio. Los pendientes de decision llevan la pregunta para el negocio.
import { readFileSync } from "node:fs";

export interface EscenarioR95 {
  readonly id: string;
  /** Identificador de la falla (`QA-PM-R95-<intencion>`). */
  readonly defecto: string;
  readonly canal: "chat" | "llamada" | "ambos";
  readonly sucursal: string;
  readonly intencion: string;
  readonly turnos_cliente: readonly string[];
  readonly comportamiento_esperado: string;
  readonly que_no_debe_hacer: string;
  /** Prueba determinista que lo cubre en CI (ruta relativa al repo). */
  readonly cubierto_por: string;
  /** Casos de las corridas reales (casos.json de WhatsApp o guiones de voz) donde se vio la falla. */
  readonly casos_reales: readonly string[];
  readonly dudas: readonly string[];
  readonly estado: "activo" | "pendiente_decision";
}

export interface SuiteEscenariosR95 {
  readonly suite: string;
  readonly version: string;
  readonly nota: string;
  readonly escenarios: readonly EscenarioR95[];
}

let cache: SuiteEscenariosR95 | null = null;
export function cargarEscenariosR95(): SuiteEscenariosR95 {
  cache ??= JSON.parse(readFileSync(new URL("escenarios-r95.json", import.meta.url), "utf8")) as SuiteEscenariosR95;
  return cache;
}
