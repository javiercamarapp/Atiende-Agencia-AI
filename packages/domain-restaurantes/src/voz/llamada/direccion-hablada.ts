// Ronda 95 (llamada V04 con Gemini Live): la direccion se guardaba como la transcribe la voz («calle sesenta y tres, número cuatrocientos doce, por cuarenta y cinco y
// cuarenta y siete»). La sucursal y el repartidor leen «calle 63, número 412, por 45 y 47». Se convierte en el servidor de voz, no se le pide al modelo.

const UNIDADES: Readonly<Record<string, number>> = {
  uno: 1, un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15,
  dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24,
  veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
};
const DECENAS: Readonly<Record<string, number>> = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };
const CENTENAS: Readonly<Record<string, number>> = {
  cien: 100, ciento: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300, cuatrocientos: 400, cuatrocientas: 400, quinientos: 500, quinientas: 500,
  seiscientos: 600, seiscientas: 600, setecientos: 700, setecientas: 700, ochocientos: 800, ochocientas: 800, novecientos: 900, novecientas: 900,
};
const SOLO_ARTICULO = new Set(["un", "una", "uno"]);

const clave = (palabra: string): string => palabra.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const esNumero = (k: string): boolean => k in UNIDADES || k in DECENAS || k in CENTENAS || k === "mil";

/**
 * Pura: cambia los numeros dichos en palabras por cifras («sesenta y tres» → 63, «cuatrocientos doce» → 412, «mil doscientos» → 1200). Un «un/una/uno» suelto se queda
 * («a una cuadra»). Una «y» entre dos decenas separa dos numeros («por cuarenta y cinco y cuarenta y siete» → «por 45 y 47»). El resto del texto no se toca.
 */
export function direccionConCifras(texto: string): string {
  const partes = texto.split(/(\s+)/);
  const salida: string[] = [];
  let i = 0;
  while (i < partes.length) {
    const k = clave(partes[i]!.replace(/[.,;:]+$/, ""));
    if (!esNumero(k)) {
      salida.push(partes[i]!);
      i += 1;
      continue;
    }
    let total = 0;
    let actual = 0;
    let usadas = 0;
    let fin = i;
    let puntuacion = "";
    let j = i;
    while (j < partes.length) {
      const cruda = partes[j]!;
      const p = clave(cruda.replace(/[.,;:]+$/, ""));
      const resto = actual % 100;
      if (p in CENTENAS && actual === 0) actual += CENTENAS[p]!;
      else if (p in DECENAS && resto === 0) actual += DECENAS[p]!;
      else if (p in UNIDADES && (resto === 0 || (resto % 10 === 0 && resto >= 30 && UNIDADES[p]! < 10 && clave(partes[j - 2] ?? "") === "y"))) actual += UNIDADES[p]!;
      else if (p === "mil" && actual < 1000) {
        total += (actual || 1) * 1000;
        actual = 0;
      } else if (p === "y" && resto >= 30 && resto % 10 === 0 && UNIDADES[clave((partes[j + 2] ?? "").replace(/[.,;:]+$/, ""))] !== undefined && UNIDADES[clave((partes[j + 2] ?? "").replace(/[.,;:]+$/, ""))]! < 10) {
        j += 2;
        continue;
      } else break;
      usadas += 1;
      fin = j;
      puntuacion = cruda.match(/[.,;:]+$/)?.[0] ?? "";
      if (puntuacion) break;
      j += 2;
    }
    if (usadas === 1 && SOLO_ARTICULO.has(k)) {
      salida.push(partes[i]!);
      i += 1;
      continue;
    }
    salida.push(String(total + actual) + puntuacion);
    i = fin + 1;
  }
  return salida.join("");
}

/** Args de `cotizar_pedido`/`crear_pedido` con `customer_address` en cifras; cualquier otra tool o sin direccion, los mismos args. */
export function conDireccionEnCifras(nombre: string, args: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  if ((nombre !== "cotizar_pedido" && nombre !== "crear_pedido") || typeof args.customer_address !== "string") return args;
  const direccion = direccionConCifras(args.customer_address);
  return direccion === args.customer_address ? args : { ...args, customer_address: direccion };
}
