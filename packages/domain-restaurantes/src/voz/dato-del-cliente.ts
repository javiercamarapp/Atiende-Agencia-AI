// Confirmacion de identidad en una llamada: el telefono que reporta la linea es una DECLARACION mientras la red no lo certifique, asi que la ficha (nombre, direcciones,
// historial, estado del pedido) no se abre hasta que la persona diga algo que solo sabria quien ya es cliente. Aqui se compara; los intentos los limita la ruta.
import { lookupCustomer } from "../customers.ts";
import type { RestaurantesRepository } from "../repository.ts";

/** Intentos de confirmar un dato: por llamada y por telefono al dia (aunque se cuelgue y se vuelva a marcar). */
export const INTENTOS_DATO_POR_LLAMADA = 3;
export const INTENTOS_DATO_POR_TELEFONO_AL_DIA = 8;
export const MAX_DATO_CHARS = 80;

const MIN_CIFRAS_PEDIDO = 3;
/** Palabras que acompanan al dato o que valen para casi cualquier direccion: solas no prueban nada. */
const GENERICAS: ReadonlySet<string> = new Set(
  ("mi la el los las de del en es y a por con sin una un esta fue era termina terminan terminacion ultimos ultimas digitos numero numeros pedido orden folio vivo colonia col fraccionamiento fracc " +
    "privada priv residencial unidad habitacional calle avenida av entre esquina casa edificio depto departamento interior manzana lote centro norte sur oriente poniente merida yucatan mexico cp codigo postal").split(" "),
);

const palabras = (t: string): string[] => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** El nombre de la colonia (o del fraccionamiento) tal como lo dijo, seguido y completo dentro de una direccion guardada. */
function esDeLaDireccion(dato: readonly string[], direccion: string): boolean {
  const d = palabras(direccion);
  return d.some((_, i) => dato.every((w, k) => d[i + k] === w));
}

/** `true` si `dato` es el numero de uno de sus ultimos pedidos (completo o sus ultimas cifras, minimo tres) o la colonia de una direccion guardada. Nunca dice cual. */
export async function confirmaDatoDelCliente(repo: RestaurantesRepository, organizationId: string, telefono: string, dato: string): Promise<boolean> {
  if (dato.length > MAX_DATO_CHARS) return false;
  const todas = palabras(dato);
  const utiles = todas.filter((w) => !GENERICAS.has(w));
  const cifras = utiles.length > 0 && utiles.every((w) => /^\d+$/.test(w)) ? utiles.join("") : null;
  let colonia = [...todas];
  while (colonia.length > 0 && GENERICAS.has(colonia[0]!)) colonia = colonia.slice(1);
  while (colonia.length > 0 && GENERICAS.has(colonia.at(-1)!)) colonia = colonia.slice(0, -1);
  const comoColonia = cifras === null && colonia.some((w) => /^\p{L}{4,}$/u.test(w) && !GENERICAS.has(w));

  const cliente = await lookupCustomer(repo, organizationId, telefono);
  if (cliente.isNew) return false;
  if (cifras !== null) {
    if (cifras.length < MIN_CIFRAS_PEDIDO) return false;
    return (cliente.pedidosAnteriores ?? []).some((p) => p.numero !== null && p.numero !== undefined && String(p.numero).length >= MIN_CIFRAS_PEDIDO && String(p.numero).endsWith(cifras));
  }
  return comoColonia && cliente.addresses.some((a) => esDeLaDireccion(colonia, a.address));
}
