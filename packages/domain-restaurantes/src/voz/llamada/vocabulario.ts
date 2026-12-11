// Vocabulario del menu para el STT de la llamada (keyterms de Deepgram): nombres de los productos DISPONIBLES de la sucursal marcada y sus apodos
// (`search_keywords`: gringas, mestizas, alambre...). Sin datos personales: solo catalogo. Orden DETERMINISTA: populares primero, luego `displayOrder` (si el producto lo trae), luego
// nombre. El tope (`max`, config-plataforma `deepgram.keytermsMax` = 50) se llena MEZCLANDO por producto su nombre y su primer apodo, para que los apodos entren aunque haya mas de 50
// productos; despues los nombres que falten y al final el resto de apodos. `SearchableProduct` hoy no trae popularidad ni orden: sin ellos manda el nombre.
import type { SearchableProduct } from "../../repository.ts";

export const VOCABULARIO_VOZ_MAX = 50;

type ProductoVocab = Pick<SearchableProduct, "name" | "searchKeywords"> & { readonly categoryName?: string | null; readonly isPopular?: boolean; readonly displayOrder?: number };

// Sin regex con backtracking: se acota la longitud y los parentesis se quitan recorriendo la cadena una sola vez (lineal).
const LARGO_ENTRADA_MAX = 200;
function limpiar(t: string): string {
  let fuera = "";
  let prof = 0;
  for (const ch of t.slice(0, LARGO_ENTRADA_MAX)) {
    if (ch === "(") prof += 1;
    else if (ch === ")") {
      if (prof > 0) prof -= 1;
      else fuera += ch;
    } else if (prof === 0) fuera += ch;
    else continue;
  }
  return fuera.split(/\s/).filter((x) => x !== "").join(" ");
}

/** Apellidos mayas frecuentes en Yucatan (3 letras o mas: el STT no admite menos): pista para el nombre del cliente. APAGADOS por omision (`VOZ_STT_APELLIDOS_REGION=1`):
 * varios coinciden con los nombres que usa el cliente simulado de la medicion, que asi saldria mejor de lo que saldria un nombre cualquiera. */
export const APELLIDOS_YUCATAN_STT: readonly string[] = Object.freeze(["Pech", "Chan", "Canché", "Dzul", "Poot", "Canul", "Cauich", "Couoh", "Dzib", "Balam", "Tun", "Euán"]);

// Menu que no cabe: mas del doble de nombres base que terminos. Ahi los nombres completos solo alcanzan para las primeras letras (E2E r6: PM mandaba de «Agua» a «Cebollas»
// y el STT oia «brindis» por «gringas»), asi que los terminos pasan a ser PALABRAS distintivas.
const PALABRAS_VACIAS = new Set(["para", "con", "sin", "del", "los", "las", "orden", "especial", "especiales", "normal", "sencilla", "tradicional", "natural", "alcohol"]);
const LARGO_PALABRA_MIN = 4;
const nombreBase = (nombre: string): string => limpiar(nombre).split("—")[0]!.trim();
const palabrasDistintivas = (base: string): string[] => base.split(" ").filter((w) => w.length >= LARGO_PALABRA_MIN && !PALABRAS_VACIAS.has(w.toLowerCase()));

/** Una palabra por clave (singular): «Taco» y «Tacos» son el mismo termino. */
const clave = (w: string): string => w.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/(?:es|s)$/, "");

/** Rondas: (1) el TIPO de platillo (primera palabra del nombre: gringa, mestiza, nachos...) que comparten 3 o mas; (2) lo que mas se repite en el resto del nombre
 * (las carnes: bistec, pastor...); (3) una palabra por cada platillo que aun no tenga ninguna (horchata, papadzules...), primero los de nombre de una sola palabra. */
function palabrasDelMenu(productos: readonly ProductoVocab[], max: number): string[] {
  const bases = [...new Set(productos.map((p) => nombreBase(p.name)))].filter((b) => b !== "");
  const contar = (de: (palabras: string[]) => string[], minimo: number): string[] => {
    const cuenta = new Map<string, { palabra: string; n: number }>();
    for (const b of bases) {
      for (const w of new Set(de(palabrasDistintivas(b)))) {
        const c = cuenta.get(clave(w));
        if (c) c.n += 1;
        else cuenta.set(clave(w), { palabra: w, n: 1 });
      }
    }
    return [...cuenta.values()].filter((c) => c.n >= minimo).sort((a, b) => b.n - a.n || a.palabra.localeCompare(b.palabra, "es")).map((c) => c.palabra);
  };
  const elegidas = new Map<string, string>();
  const agregar = (w: string): void => {
    if (elegidas.size < max && !elegidas.has(clave(w))) elegidas.set(clave(w), w);
  };
  // Un tipo de platillo cuenta si sus variantes se combinan como las de otros (quesadilla de rajas, gringa de pastor); «Tequila X», «Whisky Y» son marcas y van al final.
  const todas = bases.map(palabrasDistintivas).filter((p) => p.length > 0);
  const compartida = (w: string, tipo: string): boolean => todas.some((p) => clave(p[0]!) !== tipo && p.slice(1).some((x) => clave(x) === clave(w)));
  const esTipo = (w: string): boolean => {
    const con = todas.filter((p) => clave(p[0]!) === clave(w) && p.length > 1);
    return con.filter((p) => p.slice(1).some((x) => compartida(x, clave(w)))).length * 2 >= con.length;
  };
  for (const w of contar((p) => p.slice(0, 1), 3)) if (esTipo(w)) agregar(w);
  // Una palabra que SIEMPRE va junto a otra ya elegida no aporta pista («cerdo» va con «chuleta», «pollo» con «pechuga»).
  const siempreConOtra = (w: string): boolean => {
    const con = bases.map(palabrasDistintivas).filter((p) => p.some((x) => clave(x) === clave(w)));
    return [...elegidas.keys()].some((otra) => otra !== clave(w) && con.every((p) => p.some((x) => clave(x) === otra)));
  };
  const carnes = (minimo: number): void => {
    for (const w of contar((p) => p.slice(1), minimo)) if (!siempreConOtra(w)) agregar(w);
  };
  carnes(5);
  const cubierto = (b: string): boolean => palabrasDistintivas(b).some((w) => elegidas.has(clave(w)));
  // Primero las categorias chicas (aguas frescas, comida regional: lo propio de la casa) y al final las listas largas de bebidas; dentro, el nombre mas corto.
  const categoria = new Map<string, string>(productos.map((p) => [nombreBase(p.name), p.categoryName ?? ""]));
  const tamano = new Map<string, number>();
  for (const b of bases) tamano.set(categoria.get(b)!, (tamano.get(categoria.get(b)!) ?? 0) + 1);
  const orden = [...bases].sort((a, b) => tamano.get(categoria.get(a)!)! - tamano.get(categoria.get(b)!)! || a.split(" ").length - b.split(" ").length || a.localeCompare(b, "es"));
  const platillo = (b: string): void => {
    const w = palabrasDistintivas(b)[0];
    if (w !== undefined && !cubierto(b)) agregar(w);
  };
  // Una categoria sin ninguna pista (aguas frescas, comida regional, postres) antes que las carnes menos repetidas.
  const conPista = new Set(bases.filter(cubierto).map((b) => categoria.get(b)!));
  for (const b of orden) {
    if (conPista.has(categoria.get(b)!)) continue;
    platillo(b);
    conPista.add(categoria.get(b)!);
  }
  carnes(3);
  for (const b of orden) platillo(b);
  return [...elegidas.values()];
}

export function vocabularioMenuVoz(productos: readonly ProductoVocab[], max: number = VOCABULARIO_VOZ_MAX, opciones: { readonly apellidos?: boolean } = {}): string[] {
  if (new Set(productos.map((p) => nombreBase(p.name))).size > max * 2) {
    const conApellidos = opciones.apellidos ?? ["1", "true", "si", "on"].includes((process.env.VOZ_STT_APELLIDOS_REGION ?? "").trim().toLowerCase());
    const apellidos = conApellidos ? APELLIDOS_YUCATAN_STT.slice(0, max) : [];
    return [...palabrasDelMenu(productos, max - apellidos.length), ...apellidos];
  }
  const orden = [...productos].sort(
    (a, b) => Number(b.isPopular ?? false) - Number(a.isPopular ?? false) || (a.displayOrder ?? 0) - (b.displayOrder ?? 0) || a.name.localeCompare(b.name, "es"),
  );
  const vistos = new Map<string, string>();
  const agregar = (t: string): void => {
    const l = limpiar(t);
    if (l.length >= 3 && l.length <= 60 && vistos.size < max && !vistos.has(l.toLowerCase())) vistos.set(l.toLowerCase(), l);
  };
  for (const p of orden) {
    agregar(p.name);
    if (p.searchKeywords?.[0] !== undefined) agregar(p.searchKeywords[0]);
  }
  for (const p of orden) agregar(p.name);
  for (const p of orden) for (const k of p.searchKeywords ?? []) agregar(k);
  return [...vistos.values()];
}
