// Título de la pestaña del navegador según la pantalla y la organización que se está viendo.
import { useEffect } from "react";

const BRAND = "Atiende";

/** `globalThis` (nunca el identificador `document`) a propósito — mismo motivo
 * exacto documentado en `apps/web/src/lib/authed-fetch.ts::notifySessionExpired`:
 * este archivo es un `.ts` plano incluido también por el `tsconfig.json` RAÍZ del
 * monorepo (el include recursivo bajo `apps/*` hacia archivos `.ts`,
 * `"lib": ["ES2023"]`, SIN `"DOM"` — a diferencia de `apps/web/tsconfig.json`, que
 * sí trae DOM para los `.tsx`), así que el nombre `document` no existe ahí. En un
 * navegador real `globalThis.document` es el documento real; en el entorno "node"
 * de vitest (ver vitest.config.ts) no existe y el hook simplemente no hace nada —
 * nunca truena, mismo criterio best-effort que el resto de este patrón. */
function browserDocument(): { title: string } | null {
  const target = globalThis as { document?: { title: string } };
  return target.document ?? null;
}

/**
 * Fija el título de la pestaña mientras el componente que la llama está montado y
 * lo restaura al desmontar (nunca dos Shells de vertical distintos "pelean" por el
 * título si alguna vez se llegan a montar juntos, p.ej. en tests).
 *
 * @param verticalLabel Nombre de la vertical tal como debe verse en la pestaña
 *   (p.ej. "Restaurantes") — nunca la marca interna del proyecto, ver
 *   la regla del repo de nunca usar esa marca en ningún string visible.
 * @param orgSlug Slug de la organización activa, si ya se conoce (p.ej. dentro de
 *   un *Shell ya logueado) — se omite en pantallas sin sesión, como Login.
 */
export function useDocumentTitle(verticalLabel: string, orgSlug?: string | null): void {
  useEffect(() => {
    const doc = browserDocument();
    if (!doc) return;
    const previous = doc.title;
    doc.title = orgSlug ? `${BRAND} — ${verticalLabel} · ${orgSlug}` : `${BRAND} — ${verticalLabel}`;
    return () => {
      doc.title = previous;
    };
  }, [verticalLabel, orgSlug]);
}
