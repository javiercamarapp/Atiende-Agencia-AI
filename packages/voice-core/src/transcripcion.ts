// Redaccion de la transcripcion ANTES de persistir (el agente nunca cobra: la tarjeta se paga al
// entregar, pero un cliente puede dictar su numero). Mismo criterio que WhatsApp: PAN y CVV.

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

export function redactarTranscripcion(texto: string): string {
  return texto
    .replace(PAN_RE, (m) => (pasaLuhn(m.replace(/[ -]/g, "")) ? MARCA_TARJETA : m))
    .replace(CVV_RE, (_m, etiqueta: string, sep: string) => `${etiqueta}${sep}${MARCA_CVV}`);
}

/**
 * Lo mismo sobre fragmentos SEGUIDOS de una misma persona: el reconocedor corta una frase dictada en varios mensajes y un numero que cruza de uno a otro no se ve en
 * ninguno por separado. Devuelve los fragmentos en el mismo orden; solo cambian los digitos que juntos forman una tarjeta o un codigo de seguridad.
 */
export function redactarFragmentos(fragmentos: readonly string[]): string[] {
  const unido = fragmentos.join(" ");
  const tramos: { desde: number; hasta: number; marca: string }[] = [];
  for (const m of unido.matchAll(PAN_RE)) if (pasaLuhn(m[0].replace(/[ -]/g, ""))) tramos.push({ desde: m.index, hasta: m.index + m[0].length, marca: MARCA_TARJETA });
  for (const m of unido.matchAll(CVV_RE)) tramos.push({ desde: m.index + m[0].length - m[3]!.length, hasta: m.index + m[0].length, marca: MARCA_CVV });
  if (tramos.length === 0) return [...fragmentos];
  let inicio = 0;
  return fragmentos.map((f) => {
    const base = inicio;
    inicio += f.length + 1;
    let salida = "";
    let i = 0;
    for (const t of tramos.sort((a, b) => a.desde - b.desde)) {
      const desde = Math.max(t.desde - base, i);
      const hasta = Math.min(t.hasta - base, f.length);
      if (hasta <= desde) continue;
      salida += f.slice(i, desde) + t.marca;
      i = hasta;
    }
    return salida + f.slice(i);
  });
}
