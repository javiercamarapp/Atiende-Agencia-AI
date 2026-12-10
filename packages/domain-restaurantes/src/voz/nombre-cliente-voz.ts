// El nombre que llega por voz puede traer la aclaracion de ortografia («Chan, con ene al final») o basura del reconocimiento («Itel 23», «Bueno», «Mis clientes»): E2E r6
// guardo todo eso en el pedido. Funcion pura: devuelve el nombre limpio, o null si no es un nombre (la llamada lo vuelve a pedir; al crear queda «Cliente»).

/** Aclaraciones que el cliente dicta junto al nombre: todo lo que sigue no es nombre. */
const ACLARACION = /[,;(]?\s*(?<![\p{L}])(?:(?:con|sin)\s+(?:[\p{L}]{1,8}\s+al\s+(?:final|principio|inicio)|acento)|se escribe)(?![\p{L}]).*$/iu;
const NO_ES_NOMBRE = new Set(["bueno", "si", "no", "hola", "gracias", "ok", "mis", "mi", "clientes", "favor", "por"]);

export function limpiarNombreVoz(nombre: string): string | null {
  const limpio = nombre.slice(0, 200).replace(ACLARACION, "").replace(/\s+/g, " ").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.]+$/gu, "");
  if (limpio === "" || /\p{N}/u.test(limpio)) return null;
  const palabras = limpio.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z]+/).filter((p) => p !== "");
  return palabras.length === 0 || palabras.every((p) => NO_ES_NOMBRE.has(p)) ? null : limpio;
}
