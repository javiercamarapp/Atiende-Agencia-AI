// Verificacion previa («preflight») del worker de voz: dice, ANTES de tocar Fly, que falta para que el worker pueda contestar con el stack pedido. No abre red, no gasta y
// NUNCA imprime valores: solo nombres de variables, slugs de sucursal y los ultimos 4 digitos de cada numero puente. Es la UNICA fuente de la lista de secretos que sube
// `scripts/voz/desplegar-worker.sh` (el script la llama; no la duplica). El worker en marcha repite lo esencial en `/salud` (`apps/voice-worker/src/config.ts`).
//
//   npm run voz:preflight                                       # stack cascada-v2 (el de PM), variables del entorno
//   npm run voz:preflight -- --sucursales=7                     # exige una fila de VOICE_DNIS_MAP por sucursal
//   npm run voz:preflight -- --archivo-env=/ruta/fuera/del/repo    # lee NOMBRE=valor de un archivo (el entorno gana)
//   npm run voz:preflight -- --stack=gemini                     # el camino anterior (Gemini Live)
//
// Sale con 0 si no falta nada, 1 si falta algo y 2 si los argumentos no son validos.
import { existsSync, openSync, readSync, closeSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { leerBanderas } from "./lib.ts";

export type StackVoz = "cascada-v2" | "gemini";
export const STACKS_VOZ: readonly StackVoz[] = ["cascada-v2", "gemini"];

/** Los 15 pregrabados (`MENSAJE_IDS` de `@atiende/voice-core`; una prueba afirma que las dos listas son la misma). */
export const MENSAJES_PREGRABADOS: readonly string[] = ["saludo_respaldo", "saludo_respaldo_dias", "saludo_respaldo_tardes", "saludo_respaldo_noches", "silencio_reprompt", "silencio_despedida", "pedir_repetir", "handoff", "aviso_duracion", "limite_duracion", "limite_costo", "tope_mensual", "proveedor_caido", "tool_timeout", "despedida"];
/** Los escalones validos (`ESCALERA_VOZ` de `@atiende/voice-core`; misma prueba). */
export const ESCALONES_VOZ: readonly string[] = ["gemini-3.8-live", "cascada-v2", "cascada-openrouter"];
/** Banderas (no son secretos) que el stack cascada-v2 necesita encendidas; si no vienen en el entorno el despliegue las sube con estos valores. */
export const BANDERAS_CASCADA_V2: Readonly<Record<string, string>> = { VOZ_CASCADA_V2_HABILITADA: "1", VOZ_ESCALERA: "cascada-v2,cascada-openrouter", VOZ_CEREBRO_DOS_NIVELES: "1" };

const COMUNES = ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "ATIENDE_API_URL", "INTERNAL_SECRET", "VOICE_DNIS_MAP"] as const;
/** Se suben solo si traen valor. `VOZ_CIERRE_SERVIDOR` es la bandera del PR #854 (el worker que no la conoce la ignora). */
const OPCIONALES_COMUNES = ["VOICE_TOPE_MENSUAL_USD", "VOICE_COSTO_MAX_LLAMADA_USD", "VOZ_RUIDO", "VOZ_CIERRE_SERVIDOR"] as const;
const OPCIONALES_GEMINI = ["OPENROUTER_API_KEY", "GEMINI_BACKEND", "VERTEX_PROJECT", "VERTEX_LOCATION", "VERTEX_SERVICE_ACCOUNT_JSON"] as const;
const ENCENDIDO = ["1", "true", "si", "sí"];
const ENV_NOMBRE_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/i;

type Entorno = Readonly<Record<string, string | undefined>>;
const lleno = (v: string | undefined): v is string => typeof v === "string" && v.trim() !== "";
const encendida = (v: string | undefined): boolean => lleno(v) && ENCENDIDO.includes(v.trim().toLowerCase());

export interface FilaDnis {
  /** Ultimos 4 digitos del numero puente (nunca el numero completo). */
  readonly numero: string;
  readonly branchSlug: string;
  readonly secretoEnv: string;
  readonly modoEntrada: string;
  readonly lineasSucursal: number;
}

export interface OpcionesPreflight {
  readonly stack: StackVoz;
  /** Cuantas sucursales deben tener fila en `VOICE_DNIS_MAP` (PM: 7); null = no se exige una cuenta. */
  readonly sucursalesEsperadas: number | null;
  /** Archivos `<id>.wav` que faltan o no son WAV en la carpeta de pregrabados. */
  readonly pregrabadosFaltantes: readonly string[];
}

export interface ResultadoPreflight {
  readonly stack: StackVoz;
  readonly ok: boolean;
  /** Lo que impide desplegar (solo nombres y descripciones). */
  readonly faltan: readonly string[];
  /** Lo que conviene saber pero no impide desplegar. */
  readonly avisos: readonly string[];
  /** Nombres de los secretos de Fly, en el orden en que se suben. */
  readonly secretos: readonly string[];
  /** Nombre -> valor de cada secreto (del entorno, o el valor por omision de una bandera). Solo sale de aqui hacia `fly secrets import`. */
  readonly valores: ReadonlyMap<string, string>;
  readonly filas: readonly FilaDnis[];
}

/** `NOMBRE=valor` por linea (admite `export `, comentarios `#` y comillas simples o dobles). No interpreta `$VAR` ni secuencias de escape. */
export function leerArchivoEnv(texto: string): Record<string, string> {
  const salida: Record<string, string> = {};
  for (const cruda of texto.split(/\r?\n/)) {
    const linea = cruda.trim();
    if (linea === "" || linea.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(linea);
    if (!m) continue;
    let valor = (m[2] as string).trim();
    const comilla = valor[0];
    if (valor.length >= 2 && (comilla === '"' || comilla === "'") && valor.endsWith(comilla)) valor = valor.slice(1, -1);
    salida[m[1] as string] = valor;
  }
  return salida;
}

/** `<id>.wav` que faltan en `dir`, estan vacios o no empiezan como un WAV (RIFF....WAVE). La revision completa (PCM16 mono, duracion) es `npm run voz:pregrabados -- --verificar`. */
export function pregrabadosFaltantes(dir: string): string[] {
  const faltan: string[] = [];
  for (const id of MENSAJES_PREGRABADOS) {
    const ruta = join(dir, `${id}.wav`);
    let ok = false;
    try {
      if (existsSync(ruta) && statSync(ruta).size >= 12) {
        const cabecera = Buffer.alloc(12);
        const fd = openSync(ruta, "r");
        try {
          readSync(fd, cabecera, 0, 12, 0);
        } finally {
          closeSync(fd);
        }
        ok = cabecera.toString("latin1", 0, 4) === "RIFF" && cabecera.toString("latin1", 8, 12) === "WAVE";
      }
    } catch {
      ok = false;
    }
    if (!ok) faltan.push(`${id}.wav`);
  }
  return faltan;
}

function revisarDnis(env: Entorno, sucursalesEsperadas: number | null, faltan: string[], avisos: string[]): { filas: FilaDnis[]; secretosSucursal: string[] } {
  const filas: FilaDnis[] = [];
  const secretosSucursal: string[] = [];
  if (!lleno(env.VOICE_DNIS_MAP)) return { filas, secretosSucursal };
  let crudo: unknown;
  try {
    crudo = JSON.parse(env.VOICE_DNIS_MAP);
  } catch {
    faltan.push("VOICE_DNIS_MAP: no es JSON valido.");
    return { filas, secretosSucursal };
  }
  if (!crudo || typeof crudo !== "object" || Array.isArray(crudo)) {
    faltan.push("VOICE_DNIS_MAP: debe ser un objeto numero puente -> sucursal.");
    return { filas, secretosSucursal };
  }
  const numerosVistos = new Set<string>();
  const sucursalDeSecreto = new Map<string, string>();
  const sucursales = new Set<string>();
  for (const [numero, valor] of Object.entries(crudo as Record<string, unknown>)) {
    const digitos = numero.replace(/\D/g, "");
    const corto = `...${digitos.slice(-4)}`;
    const donde = `VOICE_DNIS_MAP[${corto}]`;
    if (digitos.length < 10) {
      faltan.push(`${donde}: numero puente invalido (se esperan al menos 10 digitos).`);
      continue;
    }
    if (numerosVistos.has(digitos.slice(-10))) {
      faltan.push(`${donde}: numero puente repetido.`);
      continue;
    }
    numerosVistos.add(digitos.slice(-10));
    const v = (valor ?? {}) as Record<string, unknown>;
    const malos = [
      typeof v.orgSlug === "string" && SLUG_RE.test(v.orgSlug) ? null : "orgSlug",
      typeof v.organizationId === "string" && UUID_RE.test(v.organizationId) ? null : "organizationId",
      typeof v.propertyId === "string" && UUID_RE.test(v.propertyId) ? null : "propertyId",
      typeof v.branchSlug === "string" && SLUG_RE.test(v.branchSlug) ? null : "branchSlug",
      typeof v.secretoEnv === "string" && ENV_NOMBRE_RE.test(v.secretoEnv) ? null : "secretoEnv",
    ].filter((x): x is string => x !== null);
    if (malos.length > 0) {
      faltan.push(`${donde}: falta o es invalido ${malos.join(", ")}.`);
      continue;
    }
    const branchSlug = v.branchSlug as string;
    const secretoEnv = v.secretoEnv as string;
    const sucursal = `${v.propertyId as string}/${branchSlug}`;
    sucursales.add(sucursal);
    const previa = sucursalDeSecreto.get(secretoEnv);
    if (previa !== undefined && previa !== sucursal) faltan.push(`${donde}: ${secretoEnv} ya es el secreto de otra sucursal (cada sucursal lleva su propia variable).`);
    sucursalDeSecreto.set(secretoEnv, sucursal);
    if (!secretosSucursal.includes(secretoEnv)) {
      secretosSucursal.push(secretoEnv);
      if (!lleno(env[secretoEnv])) faltan.push(`${secretoEnv}: sin valor (secreto de la sucursal ${branchSlug}; lo nombra ${donde}).`);
    }
    const modo = v.modoEntrada === undefined ? "total" : v.modoEntrada;
    if (typeof modo !== "string" || !["desborde", "total", "prueba"].includes(modo)) {
      faltan.push(`${donde}: modoEntrada debe ser desborde, total o prueba.`);
      continue;
    }
    const lineas = Array.isArray(v.numerosSucursal) ? (v.numerosSucursal as unknown[]) : v.numerosSucursal === undefined || v.numerosSucursal === null ? [] : null;
    if (lineas === null || lineas.length > 20 || lineas.some((n) => typeof n !== "string" || n.replace(/\D/g, "").length < 10)) {
      faltan.push(`${donde}: numerosSucursal debe ser una lista (hasta 20) de numeros de al menos 10 digitos.`);
      continue;
    }
    // Sin las lineas de la sucursal, un desvio que re-origina la llamada llega con el numero de la SUCURSAL como si fuera el del cliente.
    if (lineas.length === 0) {
      const texto = `${donde}: la sucursal ${branchSlug} no trae numerosSucursal (las lineas que desvian al numero puente).`;
      if (modo === "desborde") faltan.push(texto);
      else avisos.push(`${texto} Es obligatorio antes de pasar a modoEntrada desborde.`);
    }
    if (v.topeMensualUsd !== undefined && v.topeMensualUsd !== null && !(typeof v.topeMensualUsd === "number" && Number.isFinite(v.topeMensualUsd) && v.topeMensualUsd > 0)) faltan.push(`${donde}: topeMensualUsd debe ser un numero mayor que 0.`);
    filas.push({ numero: corto, branchSlug, secretoEnv, modoEntrada: modo, lineasSucursal: lineas.length });
  }
  if (numerosVistos.size === 0 && filas.length === 0) faltan.push("VOICE_DNIS_MAP: no trae ningun numero.");
  if (sucursalesEsperadas !== null && sucursales.size !== sucursalesEsperadas) faltan.push(`VOICE_DNIS_MAP: trae ${sucursales.size} sucursal(es) validas y se esperan ${sucursalesEsperadas} (una fila por sucursal).`);
  return { filas, secretosSucursal };
}

export function revisarPreflight(env: Entorno, opts: OpcionesPreflight): ResultadoPreflight {
  const faltan: string[] = [];
  const avisos: string[] = [];
  const valores = new Map<string, string>();
  const subir = (nombre: string, valor?: string): void => {
    const v = valor ?? env[nombre];
    if (lleno(v) && !valores.has(nombre)) valores.set(nombre, v);
  };

  for (const n of COMUNES) {
    if (lleno(env[n])) subir(n);
    else faltan.push(`${n}: sin valor.`);
  }
  if (lleno(env.ATIENDE_API_URL) && !/^https?:\/\//.test(env.ATIENDE_API_URL.trim())) faltan.push("ATIENDE_API_URL: debe empezar con http:// o https://.");

  if (opts.stack === "cascada-v2") {
    // STT ElevenLabs Scribe -> LLM por OpenRouter (dos niveles, proveedores ZDR) -> TTS ElevenLabs; Deepgram es el respaldo de STT y TTS.
    for (const n of ["OPENROUTER_API_KEY", "ELEVENLABS_API_KEY"]) {
      if (lleno(env[n])) subir(n);
      else faltan.push(`${n}: sin valor (el stack cascada-v2 no abre sin ella).`);
    }
    if (lleno(env.DEEPGRAM_API_KEY)) subir("DEEPGRAM_API_KEY");
    else avisos.push("DEEPGRAM_API_KEY: sin valor. La cascada v2 queda SIN respaldo de STT/TTS: si ElevenLabs falla, la llamada baja al escalon siguiente.");

    // Banderas: sin valor se suben encendidas; con un valor que las apaga, se dice (el escalon se saltaria en silencio).
    if (lleno(env.VOZ_CASCADA_V2_HABILITADA) && !encendida(env.VOZ_CASCADA_V2_HABILITADA)) faltan.push("VOZ_CASCADA_V2_HABILITADA: esta apagada (el escalon cascada-v2 se saltaria). Quitala o ponla en 1.");
    else subir("VOZ_CASCADA_V2_HABILITADA", lleno(env.VOZ_CASCADA_V2_HABILITADA) ? env.VOZ_CASCADA_V2_HABILITADA : BANDERAS_CASCADA_V2.VOZ_CASCADA_V2_HABILITADA);
    if (lleno(env.VOZ_CEREBRO_DOS_NIVELES) && !encendida(env.VOZ_CEREBRO_DOS_NIVELES)) faltan.push("VOZ_CEREBRO_DOS_NIVELES: esta apagada (el cerebro seria el de la plataforma, no el de dos niveles). Quitala o ponla en 1.");
    else subir("VOZ_CEREBRO_DOS_NIVELES", lleno(env.VOZ_CEREBRO_DOS_NIVELES) ? env.VOZ_CEREBRO_DOS_NIVELES : BANDERAS_CASCADA_V2.VOZ_CEREBRO_DOS_NIVELES);
    const escalera = lleno(env.VOZ_ESCALERA) ? env.VOZ_ESCALERA : (BANDERAS_CASCADA_V2.VOZ_ESCALERA as string);
    const escalones = escalera.split(",").map((x) => x.trim()).filter((x) => x !== "");
    if (escalones.length === 0 || escalones.some((x) => !ESCALONES_VOZ.includes(x)) || new Set(escalones).size !== escalones.length) faltan.push(`VOZ_ESCALERA: escalones separados por coma, sin repetir, de entre ${ESCALONES_VOZ.join(", ")}.`);
    else if (escalones[0] !== "cascada-v2") faltan.push("VOZ_ESCALERA: el primer escalon debe ser cascada-v2 para este stack (PM: cascada-v2,cascada-openrouter). Para Gemini Live usa --stack=gemini.");
    else {
      subir("VOZ_ESCALERA", escalera);
      if (escalones.includes("gemini-3.8-live")) {
        if (lleno(env.GEMINI_API_KEY)) subir("GEMINI_API_KEY");
        else faltan.push("GEMINI_API_KEY: sin valor y VOZ_ESCALERA incluye gemini-3.8-live.");
      }
    }
    if (lleno(env.VOZ_LLM_PROVEEDORES_ZDR)) {
      const slugs = env.VOZ_LLM_PROVEEDORES_ZDR.split(",").map((x) => x.trim()).filter((x) => x !== "");
      if (slugs.length === 0 || slugs.some((x) => !/^[a-z0-9][a-z0-9-]*(\/[a-z0-9-]+)?$/.test(x))) faltan.push("VOZ_LLM_PROVEEDORES_ZDR: cada proveedor debe ser un slug de OpenRouter (p. ej. google-vertex).");
      else subir("VOZ_LLM_PROVEEDORES_ZDR");
    } else avisos.push("VOZ_LLM_PROVEEDORES_ZDR: sin valor; se usan los proveedores ZDR de la plataforma (config-plataforma.ts).");
  } else {
    if (lleno(env.GEMINI_API_KEY)) subir("GEMINI_API_KEY");
    else faltan.push("GEMINI_API_KEY: sin valor (stack gemini).");
    for (const n of OPCIONALES_GEMINI) subir(n);
  }

  const { filas, secretosSucursal } = revisarDnis(env, opts.sucursalesEsperadas, faltan, avisos);
  for (const n of secretosSucursal) subir(n);
  for (const n of OPCIONALES_COMUNES) subir(n);

  if (lleno(env.VOZ_RUIDO) && env.VOZ_RUIDO.trim().toLowerCase() !== "ninguno") {
    if (!["krisp", "krisp-telefonia"].includes(env.VOZ_RUIDO.trim().toLowerCase())) faltan.push("VOZ_RUIDO: debe ser ninguno, krisp-telefonia o krisp.");
    else avisos.push("VOZ_RUIDO: la cancelacion de ruido esta ENCENDIDA. La medicion del 8-nov-2026 (scripts/voz-medicion-real-audio/e2e-livekit.ts) dijo no encenderla: usa ninguno.");
  }
  const tope = (env.VOICE_TOPE_MENSUAL_USD ?? "").trim();
  if (tope === "" || tope.toLowerCase() === "sin_tope") avisos.push("VOICE_TOPE_MENSUAL_USD: sin valor = SIN tope mensual de gasto de voz (ninguna llamada se corta por gasto).");
  else if (!(Number.isFinite(Number(tope)) && Number(tope) > 0)) faltan.push("VOICE_TOPE_MENSUAL_USD: debe ser un numero mayor que 0 (o vacio / sin_tope).");

  if (opts.pregrabadosFaltantes.length > 0) faltan.push(`Pregrabados: faltan ${opts.pregrabadosFaltantes.length} de ${MENSAJES_PREGRABADOS.length} en apps/voice-worker/assets/ (sin ellos el worker no contesta; corre npm run voz:pregrabados): ${opts.pregrabadosFaltantes.join(", ")}.`);

  return { stack: opts.stack, ok: faltan.length === 0, faltan, avisos, secretos: [...valores.keys()], valores, filas };
}

/** Reporte para la persona: nombres y pasos, nunca valores. */
export function reportePreflight(r: ResultadoPreflight): string {
  const l: string[] = [`Preflight de voz, stack ${r.stack}: ${r.ok ? "LISTO, no falta nada" : `FALTAN ${r.faltan.length}`} (solo nombres; los valores nunca se imprimen).`];
  if (r.faltan.length > 0) l.push("Falta:", ...r.faltan.map((f) => `  - ${f}`));
  if (r.avisos.length > 0) l.push("Avisos (no impiden desplegar):", ...r.avisos.map((a) => `  - ${a}`));
  if (r.filas.length > 0) l.push(`Sucursales en VOICE_DNIS_MAP (${r.filas.length}):`, ...r.filas.map((f) => `  - ${f.branchSlug}: puente ${f.numero}, secreto en ${f.secretoEnv}, modo ${f.modoEntrada}, ${f.lineasSucursal} linea(s) de la sucursal`));
  if (r.ok) l.push(`Secretos que se cargarian (${r.secretos.length}): ${r.secretos.join(" ")}`);
  return l.join("\n");
}

/** Lineas `NOMBRE="valor"` para la ENTRADA ESTANDAR de `fly secrets import`. Unico lugar por donde salen valores; nunca va a la terminal. */
export function lineasSecretos(r: ResultadoPreflight): string {
  return r.secretos.map((n) => `${n}=${JSON.stringify(r.valores.get(n) ?? "")}\n`).join("");
}

function main(): void {
  let r: ResultadoPreflight;
  let emitir = false;
  try {
    const b = leerBanderas(process.argv.slice(2), { valores: ["stack", "sucursales", "archivo-env", "assets"], interruptores: ["emitir-secretos"] });
    emitir = b.interruptores.has("emitir-secretos");
    // Se llama --archivo-env y no --env-file a proposito: node 22 interpreta `--env-file` aunque venga DESPUES del script y sale con 9 si el archivo no existe.
    const archivo = b.valores.get("archivo-env");
    let env: Record<string, string | undefined> = { ...process.env };
    if (archivo !== undefined) {
      if (!existsSync(archivo)) throw new Error(`--archivo-env: no existe el archivo ${archivo}.`);
      const deArchivo = leerArchivoEnv(readFileSync(archivo, "utf8"));
      // El entorno gana: una variable exportada en la terminal sobreescribe la del archivo.
      env = { ...deArchivo, ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => lleno(v))) };
    }
    const stack = b.valores.get("stack") ?? (lleno(env.VOZ_STACK) ? env.VOZ_STACK.trim() : "cascada-v2");
    if (!(STACKS_VOZ as readonly string[]).includes(stack)) throw new Error(`--stack / VOZ_STACK debe ser ${STACKS_VOZ.join(" o ")}.`);
    const crudoSuc = b.valores.get("sucursales") ?? (lleno(env.VOZ_SUCURSALES_ESPERADAS) ? env.VOZ_SUCURSALES_ESPERADAS.trim() : undefined);
    const sucursales = crudoSuc === undefined ? null : Number(crudoSuc);
    if (sucursales !== null && (!Number.isInteger(sucursales) || sucursales < 1 || sucursales > 500)) throw new Error("--sucursales / VOZ_SUCURSALES_ESPERADAS debe ser un entero entre 1 y 500.");
    const assets = b.valores.get("assets") ?? (lleno(env.VOZ_ASSETS_DIR) ? env.VOZ_ASSETS_DIR.trim() : join(import.meta.dirname, "../../apps/voice-worker/assets"));
    r = revisarPreflight(env, { stack: stack as StackVoz, sucursalesEsperadas: sucursales, pregrabadosFaltantes: pregrabadosFaltantes(assets) });
  } catch (err) {
    console.error(err instanceof Error ? err.message : "Argumentos no validos.");
    process.exit(2);
  }
  if (emitir) {
    // Solo para la tuberia hacia `fly secrets import`: si falta algo no se emite NADA.
    if (!r.ok) process.exit(1);
    process.stdout.write(lineasSecretos(r));
    process.exit(0);
  }
  (r.ok ? console.log : console.error)(reportePreflight(r));
  process.exit(r.ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
