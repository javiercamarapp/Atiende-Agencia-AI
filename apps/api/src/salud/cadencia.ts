// Deriva la cadencia esperada (minutos) de cada cron desde `vercel.json`
// (raíz del repo) -- NUNCA hardcodeada a mano en un segundo sitio: agregar
// un cron nuevo a `vercel.json` es lo único que hace falta para que
// `/superadmin/salud` sepa su cadencia esperada (hasta que corra una vez,
// aparece como `sin_latido`, ver `./motor.ts::juzgarLatido`).
//
// `vercel.json` se importa como módulo JSON (`resolveJsonModule`, ver
// `packages/config/tsconfig.base.json`) -- esbuild (`scripts/build-vercel-
// function.mjs`) lo inlinea como objeto literal en el bundle de producción
// en BUILD time, así que en runtime (la función serverless real) no hay
// ninguna lectura de archivo -- import estático común y corriente, resuelto
// por el bundler igual que cualquier otro import del árbol.
import vercelConfig from "../../../../vercel.json" with { type: "json" };

interface VercelCronEntry {
  readonly path: string;
  readonly schedule: string;
}

interface VercelConfigShape {
  readonly crons?: readonly VercelCronEntry[];
}

type CampoCron = "wildcard" | "unsupported" | { readonly step: number } | { readonly fixed: number };

function parseCampo(campo: string, max: number): CampoCron {
  if (campo === "*") return "wildcard";
  const step = /^\*\/(\d+)$/.exec(campo);
  if (step) {
    const valor = Number(step[1]);
    return valor > 0 ? { step: valor } : "unsupported";
  }
  const fijo = Number(campo);
  if (Number.isInteger(fijo) && fijo >= 0 && fijo <= max) return { fixed: fijo };
  // Listas ("1,2,3") y rangos ("1-5") -- fuera del alcance soportado hoy (los
  // 17 crons reales de vercel.json son todos "M H * * *", un minuto y una
  // hora fijos). Deliberadamente NUNCA se trata como comodín (`*`): una
  // lista/rango es una restricción real, no "cualquier valor", así que
  // confundirla con comodín podría INFLAR la cadencia derivada (p. ej. "5-7"
  // no es "cada hora"). `"unsupported"` fuerza el `return 0` de abajo --
  // cadencia no determinable, nunca un número inventado.
  return "unsupported";
}

function esFijo(campo: CampoCron): campo is { readonly fixed: number } {
  return typeof campo === "object" && "fixed" in campo;
}
function esStep(campo: CampoCron): campo is { readonly step: number } {
  return typeof campo === "object" && "step" in campo;
}

/**
 * Minutos esperados entre corridas de una expresión cron de 5 campos
 * (`minuto hora día-mes mes día-semana`, sintaxis estándar de Vercel Cron).
 * `0` = cadencia NO determinable con las reglas de abajo -- el cron nunca se
 * declara `vencido` en ese caso (ver `./motor.ts::juzgarLatido`), nunca se
 * inventa un número.
 *
 * Cobertura deliberada: diarios/horarios/cada N con día-mes/mes/día-semana
 * en `*`; minuto/hora pueden ser fijo, comodín, o un step (asterisco seguido
 * de barra y N, p. ej. cada 15 minutos). Además, semanal (día-semana fijo) y
 * mensual (día-mes fijo) SOLO con minuto y hora fijos (D-27/D-28).
 */
export function minutosEsperadosDeCron(expresion: string): number {
  const partes = expresion.trim().split(/\s+/);
  if (partes.length !== 5) return 0;
  const [minuto, hora, diaMes, mes, diaSemana] = partes as [string, string, string, string, string];
  if (mes !== "*") return 0;

  const minutoP = parseCampo(minuto, 59);
  const horaP = parseCampo(hora, 23);

  // Semanal ("M H * * D", D = dia de la semana 0-7) y mensual ("M H D * *"): solo con minuto y hora FIJOS. Mensual cuenta
  // 31 dias (el hueco MAXIMO entre dos corridas), para que un cron mensual sano nunca se marque vencido por un mes corto.
  if (esFijo(horaP) && esFijo(minutoP)) {
    const semanal = diaMes === "*" && parseCampo(diaSemana, 7) !== "wildcard" && esFijo(parseCampo(diaSemana, 7));
    if (semanal) return 7 * 24 * 60;
    const mensual = diaSemana === "*" && esFijo(parseCampo(diaMes, 31)) && (parseCampo(diaMes, 31) as { fixed: number }).fixed >= 1;
    if (mensual) return 31 * 24 * 60;
  }
  if (diaMes !== "*" || diaSemana !== "*") return 0;

  if (esFijo(horaP) && esFijo(minutoP)) return 24 * 60; // diario a una hora:minuto fijos
  if (horaP === "wildcard" && esFijo(minutoP)) return 60; // cada hora, en un minuto fijo
  if (esStep(horaP) && esFijo(minutoP)) return horaP.step * 60; // cada N horas
  if (horaP === "wildcard" && esStep(minutoP)) return minutoP.step; // cada N minutos
  if (esFijo(horaP) && esStep(minutoP)) return minutoP.step; // dentro de una hora fija, cada N minutos (caso raro, cubierto por completitud)
  return 0;
}

/** Mapa `path -> minutos esperados`, derivado de `vercel.json::crons`. Llave
 *  = el `path` EXACTO (mismo valor que `cronName` en `core.cron_heartbeat`,
 *  ver `./with-heartbeat.ts`). */
export function cadenciaMinutosPorRuta(): Readonly<Record<string, number>> {
  const crons = (vercelConfig as VercelConfigShape).crons ?? [];
  const mapa: Record<string, number> = {};
  for (const cron of crons) mapa[cron.path] = minutosEsperadosDeCron(cron.schedule);
  return mapa;
}

/** Lista de paths de cron declarados en `vercel.json` -- usada por el
 *  resumen de `/superadmin/salud` para saber cuántos crons DEBERÍAN existir
 *  (incluidos los que todavía no registraron ni un latido). */
export function rutasDeCronDeclaradas(): readonly string[] {
  const crons = (vercelConfig as VercelConfigShape).crons ?? [];
  return crons.map((c) => c.path);
}

/** Expresion cron por ruta, tal como la declara `vercel.json`. */
export function expresionPorRuta(): Readonly<Record<string, string>> {
  return Object.fromEntries(((vercelConfig as VercelConfigShape).crons ?? []).map((c) => [c.path, c.schedule]));
}

const MINUTO_MS = 60_000;
/** Un poco mas de un mes: cubre el cron mas espaciado que se sabe leer (mensual). */
const BUSQUEDA_MAX_MIN = 32 * 24 * 60;

function coincide(campo: CampoCron, valor: number): boolean {
  if (campo === "wildcard") return true;
  if (campo === "unsupported") return false;
  return "step" in campo ? valor % campo.step === 0 : campo.fixed === valor;
}

/**
 * Hora (UTC) a la que el cron tocaba o toca: la primera ESTRICTAMENTE posterior a `desde` (`siguiente`) o la ultima en o antes de `desde` (`previa`).
 * `null` si la expresion no se sabe leer (listas, rangos, meses) o no cae dentro de un mes: la pantalla no dibuja una hora inventada.
 */
export function horaDeCron(expresion: string, desde: Date, sentido: "siguiente" | "previa"): Date | null {
  if (minutosEsperadosDeCron(expresion) === 0 || Number.isNaN(desde.getTime())) return null;
  const [minuto, hora, diaMes, , diaSemana] = expresion.trim().split(/\s+/) as [string, string, string, string, string];
  const campos = { minuto: parseCampo(minuto, 59), hora: parseCampo(hora, 23), diaMes: parseCampo(diaMes, 31), diaSemana: parseCampo(diaSemana, 7) };
  const base = Math.floor(desde.getTime() / MINUTO_MS);
  const paso = sentido === "siguiente" ? 1 : -1;
  for (let i = sentido === "siguiente" ? 1 : 0; i <= BUSQUEDA_MAX_MIN; i++) {
    const d = new Date((base + i * paso) * MINUTO_MS);
    if (!coincide(campos.minuto, d.getUTCMinutes()) || !coincide(campos.hora, d.getUTCHours()) || !coincide(campos.diaMes, d.getUTCDate())) continue;
    // 0 y 7 son domingo en la sintaxis cron.
    if (coincide(campos.diaSemana, d.getUTCDay()) || (d.getUTCDay() === 0 && coincide(campos.diaSemana, 7))) return d;
  }
  return null;
}
