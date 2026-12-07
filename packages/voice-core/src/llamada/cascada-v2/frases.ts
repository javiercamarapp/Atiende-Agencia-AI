// Segmentador de frases para sintetizar POR FRASE: recibe los trozos de texto que el LLM va escribiendo y devuelve cada oracion en cuanto
// queda cerrada, para mandarla al TTS sin esperar a que el modelo termine. Puro y sin reloj.
//
// Reglas: una oracion termina en `.`, `!`, `?`, `…` o salto de linea SEGUIDOS de un espacio/fin de linea (asi "12.50" o "3.5" no se parten); no se parte
// tras abreviaturas comunes ("Sr.", "Dra.", "No."); una frase demasiado corta (< `minCaracteres`) se une con la siguiente para no mandar "Sí." sola; y una
// frase demasiado larga (> `maxCaracteres`) sin puntuacion se parte en la ultima coma o espacio.

export interface OpcionesSegmentador {
  readonly minCaracteres: number;
  readonly maxCaracteres: number;
}

export interface SegmentadorFrases {
  /** Agrega un trozo de texto y devuelve las frases que quedaron completas (en orden). */
  agregar(delta: string): string[];
  /** Fin del texto: devuelve lo que quede (sin puntuacion final), o `null`. */
  vaciar(): string | null;
}

const ABREVIATURAS = new Set(["sr", "sra", "srta", "dr", "dra", "lic", "ing", "arq", "no", "núm", "num", "av", "col", "tel", "esq", "art", "vs", "cp", "c.p", "mtro", "mtra"]);
const TERMINADORES = new Set([".", "!", "?", "…", "\n"]);
const CIERRES = new Set(["\"", "'", "»", ")", "”", "’", "?", "!", "."]);

/** Texto listo para la voz: sin marcas de markdown ni emojis (el TTS los leeria o los atoraria). */
export function limpiarParaVoz(texto: string): string {
  if (typeof texto !== "string") return "";
  return texto
    .replace(/\p{Extended_Pictographic}/gu, " ")
    .replace(/[*#`~>|]/g, " ")
    .replace(/(^|\s)_+|_+(\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
}

const HORA_PALABRAS = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"];
const HORA_DECENAS = ["", "", "", "treinta", "cuarenta", "cincuenta"];
const numeroDeHora = (n: number): string => (n < 30 ? HORA_PALABRAS[n]! : n % 10 === 0 ? HORA_DECENAS[Math.floor(n / 10)]! : `${HORA_DECENAS[Math.floor(n / 10)]} y ${HORA_PALABRAS[n % 10]}`);

/**
 * Horas de reloj de un texto que va al TTS («2:01 pm», «8:30 p. m.», «14:45», «2:01») dichas en palabras («dos cero uno de la tarde»). Con cifras cada motor de voz decide
 * como leerlas («a las 2.1 minuto» en la medicion E2E r5). Solo toca H:MM validas (0-23 : 00-59); importes y cantidades quedan igual. Pura.
 */
export function horasParaVoz(texto: string): string {
  return texto.replace(/(?<![\d:.,])(\d{1,2}):(\d{2})(?![\d:])(\s*(?:a\.?\s?m\.?|p\.?\s?m\.?)(?![\p{L}]))?/giu, (todo, hh: string, mm: string, sufijo: string | undefined) => {
    let h = Number(hh);
    const m = Number(mm);
    if (h > 23 || m > 59) return todo;
    const marca = sufijo ? sufijo.replace(/[^apAP]/g, "").toLowerCase() : "";
    let pm: boolean | null = marca === "p" ? true : marca === "a" ? false : null;
    if (h > 12) {
      h -= 12;
      pm = true;
    } else if (h === 0) {
      h = 12;
      pm = false;
    }
    const hora = h === 1 ? "una" : numeroDeHora(h);
    const minutos = m === 0 ? "" : m === 15 ? " y cuarto" : m === 30 ? " y media" : m < 10 ? ` cero ${numeroDeHora(m)}` : ` ${numeroDeHora(m)}`;
    const parte = pm === null ? "" : pm ? (h === 12 || h < 7 ? " de la tarde" : " de la noche") : h === 12 ? " de la noche" : " de la mañana";
    // «pm.»: el punto es el de la oracion y se conserva; en «p. m.» / «p.m.» es de la abreviatura.
    const cierre = sufijo && /\.\s*$/.test(sufijo) && !/[ap]\s*\./i.test(sufijo) ? "." : "";
    return `${hora}${minutos}${parte}${cierre}`;
  });
}

function esAbreviatura(antes: string): boolean {
  const m = /([\p{L}.]+)$/u.exec(antes);
  if (!m) return false;
  const palabra = (m[1] ?? "").toLowerCase();
  return palabra.length === 1 || ABREVIATURAS.has(palabra);
}

export function crearSegmentadorFrases(opciones: OpcionesSegmentador): SegmentadorFrases {
  const min = Math.max(1, Math.floor(opciones.minCaracteres));
  const max = Math.max(min + 1, Math.floor(opciones.maxCaracteres));
  let buf = "";

  /** Indice (exclusivo) del primer limite de oracion confirmado en `buf` que deja una frase de al menos `min` caracteres, o -1. */
  const buscarLimite = (): number => {
    for (let i = 0; i < buf.length; i++) {
      const c = buf[i] as string;
      if (!TERMINADORES.has(c)) continue;
      // Agrupa terminadores y cierres consecutivos ("?!", "...", `."`).
      let fin = i + 1;
      while (fin < buf.length && (TERMINADORES.has(buf[fin] as string) || CIERRES.has(buf[fin] as string)) && buf[fin] !== "\n") fin++;
      // Sin caracter siguiente no se puede saber si la oracion cerro ("12." + "50"): se espera mas texto.
      if (fin >= buf.length && c !== "\n") return -1;
      const siguiente = buf[fin] ?? " ";
      if (c !== "\n" && !/\s/.test(siguiente)) {
        i = fin - 1;
        continue;
      }
      if (c === "." && esAbreviatura(buf.slice(0, i))) {
        i = fin - 1;
        continue;
      }
      if (buf.slice(0, fin).trim().length < min) {
        i = fin - 1;
        continue;
      }
      return fin;
    }
    return -1;
  };

  const cortarLargo = (): number => {
    if (buf.length <= max) return -1;
    const tramo = buf.slice(0, max);
    const coma = Math.max(tramo.lastIndexOf(", "), tramo.lastIndexOf("; "), tramo.lastIndexOf(": "));
    if (coma >= min) return coma + 1;
    const espacio = tramo.lastIndexOf(" ");
    return espacio >= min ? espacio : max;
  };

  return {
    agregar(delta: string): string[] {
      if (typeof delta !== "string" || delta === "") return [];
      buf += delta;
      const frases: string[] = [];
      for (;;) {
        let corte = buscarLimite();
        if (corte < 0) corte = cortarLargo();
        if (corte < 0) break;
        const frase = limpiarParaVoz(buf.slice(0, corte));
        buf = buf.slice(corte);
        if (frase !== "") frases.push(frase);
      }
      return frases;
    },
    vaciar(): string | null {
      const resto = limpiarParaVoz(buf);
      buf = "";
      return resto === "" ? null : resto;
    },
  };
}
