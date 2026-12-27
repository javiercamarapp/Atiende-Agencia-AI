// Agrupa errores repetidos (500 de la API y fallas del navegador) y los manda al despachador de alertas sin inundarlo. Por instancia y por hora:
//   * cada error distinto (clave = ruta + clase) avisa la primera vez y al llegar a 10 y 100 repeticiones, con el conteo en el texto;
//   * a lo mas MAX_CLAVES_POR_HORA errores distintos por origen; los demas se cuentan y se ven en los logs.
// Encima, el despachador aplica su propio tope por (tipo, destino) y la redaccion. Best-effort: nunca lanza.
import type { DespachadorAlertas } from "./tipos.ts";

const HORA_MS = 60 * 60_000;
export const MAX_CLAVES_POR_HORA = 5;
const AVISAR_EN = new Set([1, 10, 100]);

export interface ErrorAgrupable {
  readonly origen: "api" | "navegador";
  /** Ruta sin ids ni consulta (ver `rutaSinIds`). */
  readonly ruta: string;
  /** Clase del error y, si hay, SQLSTATE. Nunca el mensaje crudo de la API. */
  readonly clase: string;
  readonly detalle?: string;
}

export interface AgrupadorErrores {
  registrar(e: ErrorAgrupable): Promise<void>;
}

const SEGMENTO_CON_ID = /^(?:\d+|[0-9a-f]{8}-[0-9a-f-]{27}|(?=.*\d)[A-Za-z0-9_-]{16,}|.{33,})$/i;

/** `/v1/x/3f2a...-uuid/pedidos/12?tel=1` -> `/v1/x/:id/pedidos/:id`: agrupa y quita ids, tokens y la consulta. */
export function rutaSinIds(ruta: string): string {
  const camino = ruta.split(/[?#]/, 1)[0]!.slice(0, 300);
  return camino
    .split("/")
    .map((s) => (s === "" ? s : SEGMENTO_CON_ID.test(s) || !/^[\w.~-]+$/.test(s) ? ":id" : s))
    .join("/");
}

export function crearAgrupadorErrores(alertas: DespachadorAlertas | undefined, ahora: () => number = Date.now): AgrupadorErrores {
  let ventana = -1;
  const conteos = new Map<string, number>();
  const distintos = { api: 0, navegador: 0 };

  return {
    async registrar(e) {
      if (!alertas) return;
      const hora = Math.floor(ahora() / HORA_MS);
      if (hora !== ventana) {
        ventana = hora;
        conteos.clear();
        distintos.api = 0;
        distintos.navegador = 0;
      }
      const clave = `${e.origen}:${e.ruta}:${e.clase}`;
      const previas = conteos.get(clave) ?? 0;
      if (previas === 0) {
        if (distintos[e.origen] >= MAX_CLAVES_POR_HORA) return;
        distintos[e.origen] += 1;
      }
      const n = previas + 1;
      conteos.set(clave, n);
      if (!AVISAR_EN.has(n)) return;
      const api = e.origen === "api";
      const veces = n === 1 ? "Primera vez en esta hora." : `${n} veces en esta hora.`;
      try {
        await alertas.notificar({
          tipo: `${api ? "http_500" : "error_navegador"}:${e.ruta}:${e.clase}`,
          severidad: api ? "alta" : "media",
          titulo: api ? `Error interno en la API: ${e.ruta}` : `Un navegador reportó una falla (sin verificar): ${e.ruta}`,
          detalle: `${e.clase}. ${veces}${e.detalle ? ` ${e.detalle}` : ""}`,
          href: "/superadmin/operacion?tab=salud",
          contexto: { ruta: e.ruta, clase: e.clase, repeticiones: n },
        });
      } catch {
        // best-effort: el despachador no lanza; un doble que si lo haga no debe afectar a quien reporta.
      }
    },
  };
}
