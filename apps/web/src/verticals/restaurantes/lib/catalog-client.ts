// Lógica de datos de Productos/Categorías (Fase 5) — CRUD real sobre
// apps/api/src/routes/verticals/restaurantes/admin-catalog.ts.
import { fetchJson, sendJson } from "./admin-client.ts";
import { urlDeFoto } from "./fotos-platillo.ts";

export interface Category {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly displayOrder: number;
}

export interface BranchProductState {
  readonly propertyId: string;
  readonly productId: string;
  readonly price: number;
  readonly isAvailable: boolean;
  /** Autopiloto «agotado solo por hoy»: día (YYYY-MM-DD) en que vuelve a la venta solo. `null`/ausente = sin reposición programada. */
  readonly agotadoHasta?: string | null;
}

export interface Product {
  readonly id: string;
  readonly categoryId: string | null;
  readonly categoryName: string | null;
  readonly name: string;
  readonly description: string | null;
  readonly price: number;
  readonly imageUrl: string | null;
  readonly isPopular: boolean;
  readonly isAvailable: boolean;
  readonly displayOrder: number;
  readonly searchKeywords: readonly string[];
  /** El renglón exige elegir tortilla / lleva alcohol (misma regla que el agente). Ausentes con un servidor anterior. */
  readonly eligeTortilla?: boolean;
  readonly conAlcohol?: boolean;
  readonly branch: BranchProductState | null;
}

export async function fetchCategories(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string): Promise<readonly Category[]> {
  const body = await fetchJson<{ categories: readonly Category[] }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/categories`, token);
  return body.categories;
}

export async function createCategory(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, input: { name: string; slug: string }): Promise<Category> {
  const body = await sendJson<{ category: Category }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/categories`, token, "POST", input);
  return body.category;
}

export async function updateCategory(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  token: string,
  propertyId: string,
  categoryId: string,
  patch: { name?: string; slug?: string; displayOrder?: number },
): Promise<Category> {
  const body = await sendJson<{ category: Category }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/categories/${categoryId}`, token, "PATCH", patch);
  return body.category;
}

export async function fetchProducts(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string): Promise<readonly Product[]> {
  const body = await fetchJson<{ products: readonly Product[] }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/products`, token);
  return body.products.map((p) => ({ ...p, imageUrl: urlDeFoto(apiBaseUrl, p.imageUrl) }));
}

export interface NewProductInput {
  readonly name: string;
  readonly price: number;
  readonly categoryId?: string | null;
  readonly description?: string | null;
  readonly searchKeywords?: readonly string[];
}

export async function createProduct(fetchImpl: typeof fetch, apiBaseUrl: string, token: string, propertyId: string, input: NewProductInput): Promise<Product> {
  const body = await sendJson<{ product: Product }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/products`, token, "POST", input);
  return body.product;
}

export async function updateProduct(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  token: string,
  propertyId: string,
  productId: string,
  patch: { name?: string; price?: number; categoryId?: string | null; description?: string | null; isPopular?: boolean; searchKeywords?: readonly string[] },
): Promise<Product> {
  const body = await sendJson<{ product: Product }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/products/${productId}`, token, "PATCH", patch);
  return body.product;
}

export async function setBranchAvailability(
  fetchImpl: typeof fetch,
  apiBaseUrl: string,
  token: string,
  propertyId: string,
  productId: string,
  patch: { price?: number; isAvailable?: boolean },
): Promise<BranchProductState> {
  const body = await sendJson<{ branch: BranchProductState }>(fetchImpl, `${apiBaseUrl}/v1/restaurantes/${propertyId}/admin/products/${productId}/branch-availability`, token, "PATCH", patch);
  return body.branch;
}

/** «Postres Ricos!» -> «postres-ricos» (el formato que exige el servidor); vacio si el nombre no tiene letras ni numeros. */
export function slugDeNombre(nombre: string): string {
  return nombre
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 100)
    .replace(/^-+|-+$/g, "");
}
