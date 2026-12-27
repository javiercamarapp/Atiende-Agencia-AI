// Redaccion de la transcripcion ANTES de persistir o de mandarla al modelo (el agente nunca cobra: la tarjeta se paga al entregar, pero un cliente puede dictar su
// numero). Mismo criterio que WhatsApp (PAN y CVV) mas lo propio de la voz: el reconocedor corta lo dictado en varios mensajes, el agente interrumpe, el cliente mete
// muletillas entre grupos y a veces las cifras llegan escritas con letra. Por eso se revisa TODO lo que ha dicho una persona, no cada mensaje por separado.

function pasaLuhn(digitos: string): boolean {
  let suma = 0;
  let doble = false;
  for (let i = digitos.length - 1; i >= 0; i--) {
    let d = digitos.charCodeAt(i) - 48;
    if (doble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    suma += d;
    doble = !doble;
  }
  return suma % 10 === 0;
}

// 13 a 19 digitos, posiblemente separados por espacios o guiones.
const PAN_RE = /\b\d(?:[ -]?\d){12,18}\b/g;
// "cvv 123", "cvc: 1234", "codigo de seguridad 123".
const CVV_RE = /\b(cvv2?|cvc2?|c[oó]digo de seguridad)\b(\D{0,12})(\d{3,4})\b/gi;
const MARCA_TARJETA = "[TARJETA REDACTADA]";
const MARCA_CVV = "[REDACTADO]";
/** Lo dictado hasta ahora ya parece una tarjeta a la que le falta el ultimo grupo: no se guarda ni se manda al modelo mientras no se sepa como termina. */
export const MARCA_NUMERO_INCOMPLETO = "[NÚMERO INCOMPLETO]";

const UNIDADES: Readonly<Record<string, number>> = { cero: 0, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9 };
const HASTA_VEINTINUEVE: Readonly<Record<string, number>> = {
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
  veinte: 20, veintiuno: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
};
const DECENAS: Readonly<Record<string, number>> = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };
const PALABRA_O_CIFRA_RE = /[\p{L}\p{N}]+/gu;
/** Palabras que alguien dice ENTRE los grupos de un mismo numero; cualquier otra (un platillo, una calle) corta el numero. */
const MULETILLAS: ReadonlySet<string> = new Set(
  ("y e eh em este esta mmm mm m ah a o ok okey okay si aja bueno luego despues sigue siguen siguiente entonces termina terminacion en el la los las son es ahi le va van otra vez punto guion espacio " +
    "coma numero numeros tarjeta de mi por favor espere espereme esperame tantito permitame momento un digo perdon ya otro otros ultimos primeros finalmente final").split(" "),
);
/** Entre grupos de cuatro cifras se admite cualquier texto corto ("¿me escucha?"): cuatro grupos de cuatro no son una direccion ni una cantidad. */
const MAX_ENTRE_GRUPOS = 80;
const MAX_CIFRAS = 19;
const CODIGO_RE = /\b(?:cvv2?|cvc2?|c[oó]digo de (?:seguridad|atr[aá]s|(?:la |mi )?tarjeta)|n[uú]meros? de atr[aá]s|d[ií]gitos de atr[aá]s)(?![\p{L}\p{N}])/giu;
const CONTEXTO_TARJETA_RE = /tarjeta|visa|master|amex|american express|carnet|d[eé]bito|cr[eé]dito/i;

const sinAcentos = (t: string): string => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

interface Cifras {
  readonly desde: number;
  readonly hasta: number;
  readonly digitos: string;
}

/** Grupos de cifras de un texto, escritos con numero o con letra ("cuarenta y uno" = 41), con su posicion. */
function gruposDeCifras(texto: string): Cifras[] {
  const piezas = [...texto.matchAll(PALABRA_O_CIFRA_RE)].map((m) => ({ desde: m.index, hasta: m.index + m[0].length, t: /^\d+$/.test(m[0]) ? m[0] : sinAcentos(m[0]) }));
  const out: Cifras[] = [];
  for (let i = 0; i < piezas.length; i++) {
    const p = piezas[i]!;
    if (/^\d+$/.test(p.t)) out.push({ desde: p.desde, hasta: p.hasta, digitos: p.t });
    else if (Object.hasOwn(UNIDADES, p.t)) out.push({ desde: p.desde, hasta: p.hasta, digitos: String(UNIDADES[p.t]) });
    else if (Object.hasOwn(HASTA_VEINTINUEVE, p.t)) out.push({ desde: p.desde, hasta: p.hasta, digitos: String(HASTA_VEINTINUEVE[p.t]) });
    else if (Object.hasOwn(DECENAS, p.t)) {
      const unidad = piezas[i + 1]?.t === "y" ? piezas[i + 2] : undefined;
      if (unidad && Object.hasOwn(UNIDADES, unidad.t) && unidad.t !== "cero") {
        out.push({ desde: p.desde, hasta: unidad.hasta, digitos: String(DECENAS[p.t]! + UNIDADES[unidad.t]!) });
        i += 2;
      } else out.push({ desde: p.desde, hasta: p.hasta, digitos: String(DECENAS[p.t]) });
    }
  }
  return out;
}

type Union = "junto" | "muletilla" | "texto" | "corte";

function unionEntre(texto: string, a: number, b: number): Union {
  if (b - a > MAX_ENTRE_GRUPOS) return "corte";
  const medio = texto.slice(a, b);
  if (/^[\s.,:;-]*$/.test(medio)) return "junto";
  const palabras = sinAcentos(medio).match(/[\p{L}\p{N}]+/gu) ?? [];
  return palabras.every((w) => MULETILLAS.has(w)) ? "muletilla" : "texto";
}

/** Prefijo y largo de una tarjeta real (Visa, Mastercard, American Express, Carnet, Maestro...). Los telefonos y las cantidades casi nunca los cumplen a la vez que Luhn. */
const inicioDeTarjeta = (d: string): boolean => /^(?:[3-6]|2[2-8])/.test(d);
const esTarjeta = (d: string): boolean => inicioDeTarjeta(d) && (d[0] === "3" ? d.length >= 14 && d.length <= 16 : d.length === 16 || (/^[46]/.test(d) && (d.length === 19 || d.length === 13))) && pasaLuhn(d);

interface Tramo {
  readonly desde: number;
  readonly hasta: number;
  readonly marca: string;
}

const TRAS_TARJETA_RE = /atr[aá]s|reverso|c[oó]digo|seguridad|vence|vencimiento|expira|cvv|cvc/i;

/** El codigo que suele decirse enseguida de la tarjeta (con la fecha de vencimiento quiza en medio): tantas cifras como `largo`. */
function codigoTras(texto: string, g: readonly Cifras[], uniones: readonly Union[], fin: number, largo: number): Tramo | null {
  let previo = fin;
  while (previo + 1 < g.length && g[previo + 1]!.desde - g[fin]!.hasta <= 2 * MAX_ENTRE_GRUPOS) {
    const inicio = previo + 1;
    if (uniones[previo] === "corte" || (uniones[previo] === "texto" && !TRAS_TARJETA_RE.test(texto.slice(g[previo]!.hasta, g[inicio]!.desde)))) return null;
    let k = inicio;
    let digitos = g[k]!.digitos;
    while (k + 1 < g.length && uniones[k] === "junto" && digitos.length < largo) digitos += g[++k]!.digitos;
    if (digitos.length === largo) return { desde: g[inicio]!.desde, hasta: g[k]!.hasta, marca: MARCA_CVV };
    previo = k;
  }
  return null;
}

/** Tarjetas dictadas en grupos: seguidos o con muletillas en medio; o, con cualquier texto corto en medio, si van de cuatro en cuatro. */
function tarjetasEnGrupos(texto: string, g: readonly Cifras[], uniones: readonly Union[]): Tramo[] {
  const out: Tramo[] = [];
  for (let i = 0; i < g.length; i++) {
    if (!inicioDeTarjeta(g[i]!.digitos + (g[i + 1]?.digitos ?? ""))) continue;
    let digitos = "";
    let deCuatro = true;
    let conTexto = false;
    let fin = -1;
    for (let j = i; j < g.length; j++) {
      if (j > i) {
        const u = uniones[j - 1]!;
        if (u === "corte") break;
        if (u === "texto") conTexto = true;
      }
      // Con otro texto en medio, los grupos tienen que ir de cuatro en cuatro (o 4-6-5 de American Express).
      const antes = digitos.length;
      digitos += g[j]!.digitos;
      if (digitos.length > MAX_CIFRAS) break;
      if (j > i && uniones[j - 1] !== "junto" && antes % 4 !== 0 && !(antes === 10 && g[i]!.digitos.length === 4 && digitos.startsWith("3"))) deCuatro = false;
      if (conTexto && !deCuatro) break;
      if (esTarjeta(digitos)) fin = j;
    }
    if (fin >= 0) {
      out.push({ desde: g[i]!.desde, hasta: g[fin]!.hasta, marca: MARCA_TARJETA });
      const codigo = codigoTras(texto, g, uniones, fin, g[i]!.digitos.startsWith("3") ? 4 : 3);
      if (codigo) out.push(codigo);
      i = fin;
    }
  }
  return out;
}

/** Codigo de seguridad nombrado como tal, en el mismo mensaje o en el siguiente, con numero o con letra. */
function codigosNombrados(texto: string, g: readonly Cifras[], uniones: readonly Union[]): Tramo[] {
  const out: Tramo[] = [];
  for (const m of texto.matchAll(CODIGO_RE)) {
    const fin = m.index + m[0].length;
    const i = g.findIndex((x) => x.desde >= fin);
    if (i < 0 || g[i]!.desde - fin > 40) continue;
    let k = i;
    let codigo = g[i]!.digitos;
    while (k + 1 < g.length && uniones[k] === "junto") codigo += g[++k]!.digitos;
    if (codigo.length === 3 || codigo.length === 4) out.push({ desde: g[i]!.desde, hasta: g[k]!.hasta, marca: MARCA_CVV });
  }
  return out;
}

/** El final de lo dicho son doce o mas cifras de una tarjeta a la que le falta el ultimo grupo. Un telefono (10 cifras, o 52 + 10) nunca entra. */
function tarjetaSinTerminar(texto: string, g: readonly Cifras[], uniones: readonly Union[]): Tramo | null {
  const ultimo = g.at(-1);
  if (!ultimo || !["junto", "muletilla"].includes(unionEntre(texto, ultimo.hasta, texto.length))) return null;
  let digitos = "";
  for (let i = g.length - 1; i >= 0; i--) {
    if (i < g.length - 1 && uniones[i] === "corte") return null;
    digitos = g[i]!.digitos + digitos;
    if (digitos.length > 15) return null;
    if (digitos.length < 12 || !inicioDeTarjeta(digitos) || digitos.startsWith("52")) continue;
    const cortes = new Set<number>();
    let n = 0;
    for (let k = i; k < g.length; k++) cortes.add((n += g[k]!.digitos.length));
    const deUnaEnUna = g.slice(i).every((x) => x.digitos.length === 1);
    if (i > 0 && uniones[i - 1] === "junto" && deUnaEnUna) continue;
    const conTexto = uniones.slice(i).includes("texto");
    if ((g.length - i === 1 || (cortes.has(4) && cortes.has(8))) && (!deUnaEnUna || (!conTexto && CONTEXTO_TARJETA_RE.test(texto)))) return { desde: g[i]!.desde, hasta: ultimo.hasta, marca: MARCA_NUMERO_INCOMPLETO };
  }
  return null;
}

/** Lo que sigue a un numero que un repaso anterior ya quito: el grupo que le faltaba, o el codigo de tres cifras que se dice enseguida, tampoco se guarda. */
function restoDeRedactado(texto: string, g: readonly Cifras[], uniones: readonly Union[]): Tramo | null {
  const retenido = texto.lastIndexOf(MARCA_NUMERO_INCOMPLETO);
  const completa = texto.lastIndexOf(MARCA_TARJETA);
  if (retenido < 0 && completa < 0) return null;
  const fin = retenido > completa ? retenido + MARCA_NUMERO_INCOMPLETO.length : completa + MARCA_TARJETA.length;
  const i = g.findIndex((x) => x.desde >= fin);
  if (i < 0) return null;
  const union = unionEntre(texto, fin, g[i]!.desde);
  let k = i;
  let digitos = g[i]!.digitos;
  while (k + 1 < g.length && uniones[k] === "junto") digitos += g[++k]!.digitos;
  const pegado = union === "junto" || union === "muletilla";
  if (retenido > completa) {
    if (!(pegado && digitos.length >= 3 && digitos.length <= 7) && !(union === "texto" && digitos.length === 4)) return null;
    return { desde: g[i]!.desde, hasta: g[k]!.hasta, marca: MARCA_TARJETA };
  }
  return pegado && digitos.length === 3 ? { desde: g[i]!.desde, hasta: g[k]!.hasta, marca: MARCA_CVV } : null;
}

export interface OpcionesRedaccion {
  /** Retiene (con `MARCA_NUMERO_INCOMPLETO`) una tarjeta a medio dictar que queda al final de lo dicho. Para lo que se guarda por turno o se manda al modelo. */
  readonly retenerFinal?: boolean;
}

/**
 * Redacta los mensajes de UNA misma persona, en orden, como un solo texto: un numero que cruza de un mensaje a otro no se ve en ninguno por separado. Devuelve los
 * mensajes en el mismo orden; solo cambian las cifras que juntas forman una tarjeta o un codigo de seguridad.
 */
export function redactarFragmentos(fragmentos: readonly string[], opciones: OpcionesRedaccion = {}): string[] {
  const unido = fragmentos.join(" ");
  const g = gruposDeCifras(unido);
  if (g.length === 0) return [...fragmentos];
  const uniones = g.slice(1).map((x, i) => unionEntre(unido, g[i]!.hasta, x.desde));
  const tramos: Tramo[] = [];
  for (const m of unido.matchAll(PAN_RE)) if (pasaLuhn(m[0].replace(/[ -]/g, ""))) tramos.push({ desde: m.index, hasta: m.index + m[0].length, marca: MARCA_TARJETA });
  for (const m of unido.matchAll(CVV_RE)) tramos.push({ desde: m.index + m[0].length - m[3]!.length, hasta: m.index + m[0].length, marca: MARCA_CVV });
  tramos.push(...tarjetasEnGrupos(unido, g, uniones), ...codigosNombrados(unido, g, uniones));
  const resto = restoDeRedactado(unido, g, uniones);
  if (resto) tramos.push(resto);
  if (opciones.retenerFinal === true) {
    const abierto = tarjetaSinTerminar(unido, g, uniones);
    if (abierto && !tramos.some((t) => t.desde < abierto.hasta && abierto.desde < t.hasta)) tramos.push(abierto);
  }
  if (tramos.length === 0) return [...fragmentos];
  tramos.sort((a, b) => a.desde - b.desde || b.hasta - a.hasta);
  let inicio = 0;
  return fragmentos.map((f) => {
    const base = inicio;
    inicio += f.length + 1;
    let salida = "";
    let i = 0;
    for (const t of tramos) {
      const desde = Math.max(t.desde - base, i);
      const hasta = Math.min(t.hasta - base, f.length);
      if (hasta <= desde) continue;
      salida += f.slice(i, desde) + t.marca;
      i = hasta;
    }
    return salida + f.slice(i);
  });
}

export function redactarTranscripcion(texto: string): string {
  return redactarFragmentos([texto])[0]!;
}

/**
 * Redacta una conversacion completa. Cada persona se revisa por su cuenta y con TODO lo que ha dicho: que la otra hable en medio no parte un numero. Devuelve los
 * textos en el mismo orden de los turnos.
 */
export function redactarConversacion(turnos: readonly { readonly rol: string; readonly texto: string }[], opciones: OpcionesRedaccion & { readonly rolCliente?: string } = {}): string[] {
  const salida = turnos.map((t) => t.texto);
  for (const rol of new Set(turnos.map((t) => t.rol))) {
    const indices = turnos.flatMap((t, i) => (t.rol === rol ? [i] : []));
    const limpios = redactarFragmentos(indices.map((i) => turnos[i]!.texto), rol === (opciones.rolCliente ?? "cliente") ? { retenerFinal: opciones.retenerFinal === true } : {});
    indices.forEach((i, k) => {
      salida[i] = limpios[k]!;
    });
  }
  return salida;
}

/**
 * Indice del primer mensaje de esta persona que todavia podria redactarse si lo siguiente que diga completa un numero (`fragmentos.length` = ninguno). Es la misma
 * cadena de grupos que usa la redaccion, recorrida desde el final.
 */
export function primerFragmentoAbierto(fragmentos: readonly string[]): number {
  const unido = fragmentos.join(" ");
  const g = gruposDeCifras(unido);
  const ultimo = g.at(-1);
  if (!ultimo || unionEntre(unido, ultimo.hasta, unido.length) === "corte") return fragmentos.length;
  let i = g.length - 1;
  let digitos = ultimo.digitos.length;
  while (i > 0 && unionEntre(unido, g[i - 1]!.hasta, g[i]!.desde) !== "corte" && digitos + g[i - 1]!.digitos.length < MAX_CIFRAS) digitos += g[--i]!.digitos.length;
  let inicio = 0;
  for (let k = 0; k < fragmentos.length; k++) {
    inicio += fragmentos[k]!.length + 1;
    if (g[i]!.desde < inicio) return k;
  }
  return fragmentos.length;
}
