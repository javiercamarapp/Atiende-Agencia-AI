// Catalogo de items del POS (GET getItemsCatalog) y emparejamiento con el catalogo de Atiende.
//
// OJO: la documentacion de OrderHub NO describe la forma de la respuesta de getItemsCatalog. `parsearCatalogoPos` es deliberadamente
// tolerante (arreglo en la raiz o envuelto, nombres de campo en ingles o español) y, si no reconoce nada, lo dice con las llaves
// de la raiz en vez de inventar. Hay que confirmarlo con la primera respuesta real.
export interface ItemCatalogoOrderHub {
  readonly id: number;
  readonly nombre: string;
  readonly tipo: "producto" | "adicional";
}

export type ResultadoCatalogoPos =
  | { readonly ok: true; readonly items: readonly ItemCatalogoOrderHub[] }
  | { readonly ok: false; readonly motivo: "formato_desconocido"; readonly llaves: readonly string[] };

const LLAVES_ID = ["id", "itemId", "item_id", "productId", "product_id", "serverId", "server_id"];
const LLAVES_NOMBRE = ["name", "nombre", "description", "descripcion", "itemName", "item_name", "productName"];
const LLAVES_LISTA_PRODUCTOS = ["items", "products", "productos", "catalog", "catalogo", "data", "result", "results"];
const LLAVES_LISTA_ADICIONALES = ["additionals", "adicionales", "extras", "modifiers", "modificadores"];
const ITEMS_MAX = 20_000;

function esObjeto(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function esAdicional(o: Record<string, unknown>): boolean {
  const tipo = String(o.type ?? o.tipo ?? o.itemType ?? "").toLowerCase();
  if (tipo.includes("adic") || tipo.includes("addit") || tipo.includes("extra") || tipo.includes("modif")) return true;
  return o.isAdditional === true || o.esAdicional === true || o.additional === true || o.is_additional === true;
}

function itemDe(v: unknown, tipoForzado: "adicional" | null): ItemCatalogoOrderHub | null {
  if (!esObjeto(v)) return null;
  const crudoId = LLAVES_ID.map((k) => v[k]).find((x) => x !== undefined && x !== null);
  const id = typeof crudoId === "number" ? crudoId : typeof crudoId === "string" && /^\d{1,15}$/.test(crudoId.trim()) ? Number(crudoId.trim()) : Number.NaN;
  const crudoNombre = LLAVES_NOMBRE.map((k) => v[k]).find((x) => typeof x === "string" && x.trim() !== "");
  if (!Number.isInteger(id) || id <= 0 || typeof crudoNombre !== "string") return null;
  return { id, nombre: crudoNombre.trim().slice(0, 200), tipo: tipoForzado ?? (esAdicional(v) ? "adicional" : "producto") };
}

function listasDe(raiz: unknown, profundidad = 0): { readonly lista: readonly unknown[]; readonly adicional: boolean }[] {
  if (Array.isArray(raiz)) return [{ lista: raiz, adicional: false }];
  if (!esObjeto(raiz) || profundidad > 2) return [];
  const out: { lista: readonly unknown[]; adicional: boolean }[] = [];
  for (const k of LLAVES_LISTA_ADICIONALES) if (Array.isArray(raiz[k])) out.push({ lista: raiz[k] as unknown[], adicional: true });
  for (const k of LLAVES_LISTA_PRODUCTOS) {
    const v = raiz[k];
    if (Array.isArray(v)) out.push({ lista: v, adicional: false });
    else if (esObjeto(v)) out.push(...listasDe(v, profundidad + 1));
  }
  // Productos primero, adicionales despues: orden estable para quien revisa.
  return out.sort((a, b) => Number(a.adicional) - Number(b.adicional));
}

export function parsearCatalogoPos(json: unknown): ResultadoCatalogoPos {
  const vistos = new Set<number>();
  const items: ItemCatalogoOrderHub[] = [];
  for (const { lista, adicional } of listasDe(json)) {
    for (const crudo of lista.slice(0, ITEMS_MAX)) {
      const item = itemDe(crudo, adicional ? "adicional" : null);
      if (!item || vistos.has(item.id)) continue;
      vistos.add(item.id);
      items.push(item);
    }
  }
  if (items.length === 0) return { ok: false, motivo: "formato_desconocido", llaves: esObjeto(json) ? Object.keys(json).sort().slice(0, 30) : [] };
  return { ok: true, items };
}

export function normalizarNombreCatalogo(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export interface ResultadoEmparejarCatalogo {
  readonly emparejados: readonly { readonly productId: string; readonly posItemId: number; readonly posNombre: string }[];
  /** Productos de Atiende sin pareja unica: quedan para revision manual. */
  readonly porRevisar: readonly string[];
  /** Productos del POS que nadie reclamo (para ofrecerlos en la revision manual). */
  readonly posSinPareja: readonly ItemCatalogoOrderHub[];
}

/**
 * Empareja por nombre EXACTO tras normalizar (sin acentos, mayusculas ni puntuacion). Si el nombre se repite en cualquiera de los
 * dos lados es ambiguo y no se empareja. Un producto nunca se empareja con un adicional. Es una sugerencia: lo dudoso queda `por_revisar`.
 */
export function emparejarCatalogoPos(productos: readonly { readonly id: string; readonly name: string }[], itemsPos: readonly ItemCatalogoOrderHub[]): ResultadoEmparejarCatalogo {
  const pos = new Map<string, ItemCatalogoOrderHub[]>();
  for (const item of itemsPos) {
    if (item.tipo !== "producto") continue;
    const k = normalizarNombreCatalogo(item.nombre);
    pos.set(k, [...(pos.get(k) ?? []), item]);
  }
  const veces = new Map<string, number>();
  for (const p of productos) veces.set(normalizarNombreCatalogo(p.name), (veces.get(normalizarNombreCatalogo(p.name)) ?? 0) + 1);

  const emparejados: { productId: string; posItemId: number; posNombre: string }[] = [];
  const porRevisar: string[] = [];
  const usados = new Set<number>();
  for (const p of productos) {
    const k = normalizarNombreCatalogo(p.name);
    const candidatos = pos.get(k);
    if (k !== "" && veces.get(k) === 1 && candidatos && candidatos.length === 1) {
      emparejados.push({ productId: p.id, posItemId: candidatos[0]!.id, posNombre: candidatos[0]!.nombre });
      usados.add(candidatos[0]!.id);
    } else {
      porRevisar.push(p.id);
    }
  }
  return { emparejados, porRevisar, posSinPareja: itemsPos.filter((i) => i.tipo === "producto" && !usados.has(i.id)) };
}
