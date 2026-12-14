// Cerebro v2: la tortilla que el CLIENTE ya dijo para un platillo («la quesadilla de maíz», «los de pastor con harina y la orden de bistec con maíz»). Funciones puras.
// El modelo a veces omite el campo `tortilla` del renglón (o la escribe en una nota) y el rechazo de la cotización lo llevaba a preguntarle otra vez al cliente lo que ya
// había contestado. El servidor solo completa lo que el cliente dijo de forma inequívoca para ESE renglón; ante cualquier duda no completa nada y la cotización pregunta.
import { sinAcentos, singularizar } from "../product-search.ts";
import type { TortillaChoice } from "../types.ts";

const TORTILLAS: readonly (readonly [TortillaChoice, RegExp])[] = [
  ["maiz", /\bmaiz\b/],
  ["harina", /\bharinas?\b/],
  ["mixta", /\bmixt[ao]s?\b/],
];
const NIEGA = /\b(?:no|ni|sin|tampoco|nunca)\b/;
const NO_IDENTIFICA = new Set(["orden", "ordenes", "individual", "tortilla", "tortillas", "para", "normal", "extra"]);

/** La única tortilla que nombra el texto (ya sin acentos y en minúsculas); `undefined` si no nombra ninguna, nombra dos o la niega. */
export function tortillaUnicaDelTexto(texto: string): TortillaChoice | undefined {
  const t = sinAcentos(texto);
  const dichas = TORTILLAS.filter(([, re]) => re.test(t)).map(([nombre]) => nombre);
  return dichas.length === 1 && !NIEGA.test(t) ? dichas[0] : undefined;
}

/** Palabras que identifican un platillo en boca del cliente: «Tacos de Bistec de Res (orden de 3)» -> taco, bistec. */
function clavesDe(nombreProducto: string): Set<string> {
  const base = sinAcentos(nombreProducto).replace(/\([^)]*\)/g, " ").replace(/\s[—-]\s.*$/, " ");
  return new Set(base.split(/[^a-zñ]+/).filter((w) => w.length >= 4 && !NO_IDENTIFICA.has(w)).map(singularizar));
}

/**
 * Tortilla que el cliente dijo para `producto`, leyendo sus mensajes del más reciente al más viejo. Una frase cuenta solo si nombra este renglón y ningún otro del carrito
 * lo nombra igual o mejor («los tacos de maíz» con dos renglones de tacos no decide nada). La frase más reciente que habla de este renglón manda: si esa es dudosa
 * (dos tortillas, una negación), no se usa una más vieja.
 */
export function tortillaDichaPorElCliente(producto: string, carrito: readonly string[], mensajesDelCliente: readonly string[]): TortillaChoice | undefined {
  const mias = clavesDe(producto);
  if (mias.size === 0) return undefined;
  const otros = carrito.filter((n) => n !== producto).map(clavesDe);
  const aciertos = (claves: Set<string>, palabras: Set<string>) => [...claves].filter((c) => palabras.has(c)).length;
  for (let i = mensajesDelCliente.length - 1; i >= 0; i--) {
    const frases = sinAcentos(String(mensajesDelCliente[i] ?? "")).split(/[.,;\n!?]|\s+y\s+|\s+pero\s+/);
    for (let j = frases.length - 1; j >= 0; j--) {
      const frase = frases[j]!;
      if (!TORTILLAS.some(([, re]) => re.test(frase))) continue;
      const palabras = new Set(frase.split(/[^a-zñ]+/).filter(Boolean).map(singularizar));
      const mios = aciertos(mias, palabras);
      if (mios === 0 || otros.some((o) => aciertos(o, palabras) >= mios)) continue;
      return tortillaUnicaDelTexto(frase);
    }
  }
  return undefined;
}
