// Las acciones secundarias de un pedido (imprimir, historial, incidencia, cancelar...) viven en el menú «Más» de su fila.
import { act } from "react";

const tecla = (el: Element, key: string) => act(() => void el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
const opciones = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]')];

/** Abre el menú «Más» de las filas (o de la fila `id`) hasta dar con la opción; `undefined` si ninguna la ofrece. */
export function opcionDeFila(texto: string, id?: string): HTMLButtonElement | undefined {
  const filas = document.body.querySelectorAll(id ? `[data-testid="pedido-${id}"]` : '[data-testid^="pedido-"]');
  for (const fila of filas) {
    const mas = fila.querySelector('[aria-haspopup="menu"]');
    if (!mas) continue;
    if (mas.getAttribute("aria-expanded") !== "true") tecla(mas, "Enter");
    const hallada = opciones().find((o) => o.textContent?.includes(texto));
    if (hallada) return hallada as HTMLButtonElement;
    const menu = document.body.querySelector('[role="menu"]');
    if (menu) tecla(menu, "Escape");
  }
  return undefined;
}
