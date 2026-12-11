// El nombre deletreado se arma EN CODIGO a partir de lo que oyo el STT («cu, u, i, erre, o, zeta»): el modelo no junta bien las letras y la llamada se perdia en
// correcciones. Funciones puras, sin red; no conocen ningun nombre.

/** Nombre de cada letra (sin acentos; la «ñ» se conserva). Las letras sueltas («Q U I») se reconocen aparte. */
const LETRAS: Readonly<Record<string, string>> = Object.freeze({
  be: "b", ce: "c", che: "ch", de: "d", efe: "f", ge: "g", hache: "h", jota: "j", ka: "k", ele: "l", elle: "ll", eme: "m", ene: "n", eñe: "ñ", pe: "p", cu: "q", erre: "r", ere: "r",
  ese: "s", te: "t", uve: "v", ve: "v", equis: "x", ye: "y", zeta: "z", ceta: "z", seta: "z",
});
/** Letras de dos palabras («i griega», «doble u»...). */
const COMPUESTAS: Readonly<Record<string, string>> = Object.freeze({
  "i griega": "y", "i latina": "i", "doble u": "w", "doble ve": "w", "doble uve": "w", "uve doble": "w", "ve doble": "w", "doble ele": "ll", "doble erre": "rr",
});
/** «be grande», «ve chica»: el apellido de la letra no es otra letra. */
const APELLIDOS_DE_LETRA = new Set(["grande", "larga", "alta", "chica", "corta", "baja"]);
/** Nombres que tambien son palabras corrientes: no bastan para decir que alguien esta deletreando. */
const DEBILES = new Set(["de", "te", "ve", "che", "ye", "ere"]);
/** Letras minimas de un deletreo, y de ellas cuantas deben ser inequivocas («hache», «zeta», una consonante suelta). */
const LETRAS_MIN = 3;
const INEQUIVOCAS_MIN = 2;

const sinAcentos = (t: string): string => t.toLowerCase().split("ñ").map((p) => p.normalize("NFD").replace(/[\u0300-\u036f]/g, "")).join("ñ");
const enTitulo = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

interface Letra {
  readonly valor: string;
  readonly inequivoca: boolean;
  /** Cuantas fichas consume. */
  readonly fichas: number;
}

function letraEn(fichas: readonly string[], i: number): Letra | null {
  const a = fichas[i]!;
  const b = fichas[i + 1];
  if (b !== undefined) {
    const compuesta = COMPUESTAS[`${a} ${b}`];
    if (compuesta !== undefined) return { valor: compuesta, inequivoca: true, fichas: 2 };
  }
  const nombre = LETRAS[a];
  if (nombre !== undefined) return { valor: nombre, inequivoca: !DEBILES.has(a), fichas: 1 };
  if (a.length === 1 && /[a-zñ]/.test(a)) return { valor: a, inequivoca: !/[aeiouy]/.test(a), fichas: 1 };
  return null;
}

/** Palabras deletreadas en `texto`, en orden; [] si no hay un deletreo. `pedido` = el agente pidio deletrear: basta un grupo con una letra inequivoca. */
export function extraerDeletreo(texto: string, pedido = false): string[] {
  const fichas = sinAcentos(texto.slice(0, 600)).match(/[a-zñ]+|[;:]/g) ?? [];
  const grupos: { palabra: string; firmes: number }[] = [];
  let letras = "";
  let cuantas = 0;
  let firmes = 0;
  const cerrar = (): void => {
    // «C H A N, ce hache a ene»: la misma palabra dicha dos veces de corrido.
    const mitad = letras.slice(0, letras.length / 2);
    const palabra = mitad.length >= LETRAS_MIN && mitad + mitad === letras ? mitad : letras;
    if (cuantas >= LETRAS_MIN && firmes >= 1) grupos.push({ palabra: enTitulo(palabra), firmes });
    letras = "";
    cuantas = 0;
    firmes = 0;
  };
  for (let i = 0; i < fichas.length; i += 1) {
    const ficha = fichas[i]!;
    const sigue = fichas[i + 1];
    // «be de burro», «de de dedo»: la palabra de ejemplo empieza con la misma letra y no es otra letra.
    if (ficha === "de" && cuantas > 0 && sigue !== undefined && sigue.length > 2 && LETRAS[sigue] === undefined && sigue.startsWith(letras.slice(-1))) {
      i += 1;
      continue;
    }
    if (cuantas > 0 && APELLIDOS_DE_LETRA.has(ficha)) continue;
    // «a y ene»: la «y» entre letras es conjuncion.
    if (ficha === "y" && cuantas > 0 && sigue !== undefined && letraEn(fichas, i + 1) !== null) continue;
    const letra = letraEn(fichas, i);
    if (letra === null) {
      cerrar();
      continue;
    }
    letras += letra.valor;
    cuantas += 1;
    if (letra.inequivoca) firmes += 1;
    i += letra.fichas - 1;
  }
  cerrar();
  // Un grupo claro hace creibles a los demas del mismo turno («a, ene, a» junto a un apellido deletreado).
  return pedido || grupos.some((g) => g.firmes >= INEQUIVOCAS_MIN) ? grupos.map((g) => g.palabra) : [];
}

const llano = (t: string): string => sinAcentos(t).replace(/[^a-zñ]/g, "");

export function distanciaDeEdicion(a: string, b: string): number {
  const fila = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let previo = fila[0]!;
    fila[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const arriba = fila[j]!;
      fila[j] = Math.min(arriba + 1, fila[j - 1]! + 1, previo + (a[i - 1] === b[j - 1] ? 0 : 1));
      previo = arriba;
    }
  }
  return fila[b.length]!;
}

/** Parte un deletreo corrido en tantas palabras como tiene el nombre (solo dos), por el corte que mejor las explica. */
function partir(junto: string, [a, b]: readonly [string, string]): string[] | null {
  let mejor: { d: number; corte: number } | null = null;
  for (let corte = 2; corte <= junto.length - 2; corte += 1) {
    const d = distanciaDeEdicion(junto.slice(0, corte), llano(a)) + distanciaDeEdicion(junto.slice(corte), llano(b));
    if (mejor === null || d < mejor.d) mejor = { d, corte };
  }
  if (mejor === null || mejor.d > (llano(a).length + llano(b).length) * 0.3) return null;
  return [enTitulo(junto.slice(0, mejor.corte)), enTitulo(junto.slice(mejor.corte))];
}

const conservandoAcento = (nueva: string, anterior: string): string => (llano(nueva) === llano(anterior) ? anterior : nueva);

/** Nombre resultante de aplicar lo deletreado sobre el nombre que traia el modelo. */
export function aplicarDeletreo(nombre: string | null, deletreo: readonly string[]): string {
  const actuales = (nombre ?? "").split(/\s+/).filter((p) => p !== "");
  if (deletreo.length === 0) return actuales.join(" ");
  if (deletreo.length >= 2 && deletreo.length >= actuales.length) return deletreo.map((p, i) => conservandoAcento(p, actuales[i] ?? "")).join(" ");
  const salida = [...actuales];
  for (const palabra of deletreo) {
    const p = llano(palabra);
    if (salida.length === 0) {
      salida.push(palabra);
      continue;
    }
    if (salida.length === 2 && deletreo.length === 1 && p.length >= llano(salida[0]!).length + llano(salida[1]!).length - 2) {
      const dos = partir(p, [salida[0]!, salida[1]!]);
      if (dos !== null) return dos.map((x, i) => conservandoAcento(x, actuales[i]!)).join(" ");
    }
    const parecidos = salida.map((x) => distanciaDeEdicion(llano(x), p) / Math.max(llano(x).length, p.length));
    let i = parecidos.indexOf(Math.min(...parecidos));
    if (parecidos[i]! > 0.65) {
      if (salida.length === 1) {
        salida.push(palabra);
        continue;
      }
      i = salida.length - 1;
    }
    salida[i] = conservandoAcento(palabra, salida[i]!);
  }
  return salida.join(" ");
}

/** El nombre del modelo es el del historial del telefono con otra ortografia (o solo el nombre de pila). */
function esElMismo(nombre: string, historial: string): boolean {
  const n = nombre.split(/\s+/).map(llano).filter((p) => p !== "");
  const h = historial.split(/\s+/).map(llano).filter((p) => p !== "");
  if (n.length === 0 || n[0] !== h[0]) return false;
  if (n.length === 1) return true;
  return n.length === h.length && n.every((p, i) => distanciaDeEdicion(p, h[i]!) <= (p.length <= 3 ? 0 : p.length <= 5 ? 1 : 2));
}

/** El agente acaba de preguntar por el nombre, o el cliente dice que esta corrigiendo o deletreando. */
const PREGUNTA_NOMBRE = /nombre|apellido|deletr/i;
const CLIENTE_HABLA_DE_SU_NOMBRE = /nombre|apellido|deletr|se escribe|al final|al principio|con acento|me llamo|\bsoy\b|\bno,? es\b/i;
const CORRECCION = /sigue (?:mal|incorrecto)|incorrecto|\bno,? (?:es|soy|mi)\b|al final|al principio|se escribe|con acento/i;

export interface MemoriaNombreVoz {
  /** Se llama con cada turno del cliente (y lo ultimo que dijo el agente). Devuelve la nota para el modelo, o null. */
  anotar(textoCliente: string, ultimoDelAgente: string | null): string | null;
  /** Nombre del cliente segun el historial de este telefono (`buscar_cliente`). */
  historial(nombre: string): void;
  /** `customer_name` que debe viajar al servidor. */
  corregir(nombre: string): string;
  /** Veces que el cliente corrigio su nombre en la llamada. */
  correcciones(): number;
}

export function crearMemoriaNombreVoz(): MemoriaNombreVoz {
  let deletreo: string[] = [];
  let seguido = false;
  let delHistorial: string | null = null;
  let ultimoNombre: string | null = null;
  let correcciones = 0;
  const corregir = (nombre: string): string => {
    if (deletreo.length > 0) return aplicarDeletreo(nombre, deletreo);
    return delHistorial !== null && esElMismo(nombre, delHistorial) ? delHistorial : nombre;
  };
  return {
    anotar(textoCliente, ultimoDelAgente) {
      const preguntado = ultimoDelAgente !== null && PREGUNTA_NOMBRE.test(ultimoDelAgente);
      if (preguntado && CORRECCION.test(textoCliente)) correcciones += 1;
      const nuevo = preguntado || CLIENTE_HABLA_DE_SU_NOMBRE.test(textoCliente) || CORRECCION.test(textoCliente) ? extraerDeletreo(textoCliente, ultimoDelAgente !== null && /deletr/i.test(ultimoDelAgente)) : [];
      if (nuevo.length === 0) {
        seguido = false;
        return null;
      }
      // El STT puede cerrar el turno a medio deletreo: dos turnos seguidos de UNA palabra cada uno que no se parecen son las dos mitades.
      if (seguido && deletreo.length === 1 && nuevo.length === 1 && distanciaDeEdicion(llano(deletreo[0]!), llano(nuevo[0]!)) / Math.max(deletreo[0]!.length, nuevo[0]!.length) > 0.65) {
        deletreo = [enTitulo(llano(deletreo[0]!) + llano(nuevo[0]!))];
      } else deletreo = nuevo;
      seguido = true;
      const nombre = ultimoNombre === null ? deletreo.join(" ") : aplicarDeletreo(ultimoNombre, deletreo);
      return `(Nota del sistema, no la lea: el cliente deletreó «${deletreo.join(" ")}». El nombre del pedido es «${nombre}»: úselo exactamente así en customer_name; si ya había cotizado, vuelva a cotizar y lea el resumen.)`;
    },
    historial(nombre) {
      delHistorial = nombre.trim() === "" ? null : nombre.trim();
    },
    corregir(nombre) {
      ultimoNombre = corregir(nombre);
      return ultimoNombre;
    },
    correcciones: () => correcciones,
  };
}
