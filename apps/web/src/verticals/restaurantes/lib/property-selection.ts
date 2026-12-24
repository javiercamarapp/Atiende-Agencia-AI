// Persistencia de la sucursal activa del panel, con una llave por organización para que dos organizaciones abiertas en el mismo
// navegador no se pisen. Cuál queda activa lo decide `resolveActivePropertyId` (../dashboard-client.ts).
import type { SessionStorageLike } from "../../../lib/auth-client.ts";

const KEY_PREFIX = "atiende.restaurantes.selectedProperty.";

function keyFor(orgSlug: string): string {
  return `${KEY_PREFIX}${orgSlug}`;
}

/** Lee la sucursal activa persistida para esta organización. `null` si nunca se
 * guardó una para este `orgSlug`, o si el storage no está disponible / falla al leer
 * (Safari en modo privado puede bloquear `localStorage` por completo). Nunca lanza —
 * un fallo de lectura de storage no debe tumbar el panel, solo se pierde la
 * persistencia entre refrescos/navegaciones (ver `persistPropertyId` abajo). */
export function readPersistedPropertyId(storage: SessionStorageLike, orgSlug: string): string | null {
  try {
    return storage.getItem(keyFor(orgSlug));
  } catch {
    return null;
  }
}

/** Persiste la sucursal activa para esta organización. Best-effort a propósito: si
 * el storage falla al escribir (cuota excedida, modo privado, bloqueado por política
 * del navegador/organización), la selección sigue viva en el `useState` de
 * RestaurantesShell.tsx durante la sesión actual del tab — solo no sobrevive a
 * navegar a otra ruta ni a un refresh de página. Nunca lanza, para que un fallo de
 * storage nunca tumbe el selector. */
export function persistPropertyId(storage: SessionStorageLike, orgSlug: string, propertyId: string): void {
  try {
    storage.setItem(keyFor(orgSlug), propertyId);
  } catch {
    // best-effort — ver comentario de cabecera de la función.
  }
}
