// Vista minima de PII (personal de mostrador y repartidor): lo que se enmascara en pantalla tampoco puede deducirse por la busqueda ni leerse en
// las notas. Funciones puras; la regla de QUIEN ve la vista minima vive en apps/api (pii-minimo.ts).
import { maskPhone } from "./phone.ts";

/** Estados en los que el personal ya no necesita el telefono completo del pedido. */
export const ESTADOS_PEDIDO_TERMINADO = ["entregado", "completado", "cancelado", "no_recogido"] as const;

/** Lo que un texto puede comparar contra un telefono enmascarado: los ultimos 4 digitos (los que ya se ven) o el numero completo. Si no, `null`. */
export function digitosBusquedaMinima(busqueda: string): string | null {
  if (!/^[\d+\s().-]+$/.test(busqueda.trim())) return null;
  const digitos = busqueda.replace(/\D/g, "");
  if (digitos.length === 4) return digitos;
  return digitos.length >= 10 && digitos.length <= 13 ? digitos.slice(-10) : null;
}

/** ¿El renglon coincide con la busqueda sin revelar digitos que la vista minima oculta? */
export function coincideBusquedaMinima(busqueda: string, fila: { readonly nombre: string | null; readonly telefono: string }): boolean {
  if ((fila.nombre ?? "").toLowerCase().includes(busqueda.trim().toLowerCase())) return true;
  const digitos = digitosBusquedaMinima(busqueda);
  return digitos !== null && fila.telefono.replace(/\D/g, "").endsWith(digitos);
}

const URL_RE = /https?:\/\/\S+/gi;
// 10 digitos (con lada de pais opcional), juntos o en grupos separados por un espacio, punto o guion. Nunca pegado a otro digito.
const TELEFONO_RE = /(?<![\d.,-])(?:\+?52[\s.-]?(?:1[\s.-]?)?)?\d(?:[\s.-]?\d){9}(?!\d|[.,]\d)/g;

/** Enmascara los telefonos escritos en un texto libre (p. ej. «Teléfono alterno» en las notas). Los enlaces de mapa quedan intactos. */
export function enmascararTelefonosEnTexto<T extends string | null | undefined>(texto: T): T {
  if (!texto) return texto;
  let salida = "";
  let desde = 0;
  for (const m of texto.matchAll(URL_RE)) {
    salida += texto.slice(desde, m.index).replace(TELEFONO_RE, (t) => maskPhone(t)) + m[0];
    desde = m.index + m[0].length;
  }
  return (salida + texto.slice(desde).replace(TELEFONO_RE, (t) => maskPhone(t))) as T;
}

/** Telefono alterno que dejo el cliente (linea que escribe el servidor en las notas), o `null`. */
export function telefonoAlternoDeNotas(notas: string | null | undefined): string | null {
  return /Tel[eé]fono alterno:\s*(\d{10})\b/i.exec(notas ?? "")?.[1] ?? null;
}
