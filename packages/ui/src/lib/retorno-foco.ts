// Al cerrar un diálogo, el foco vuelve al botón que lo abrió (WCAG 2.4.3). Radix solo lo devuelve cuando el diálogo se abre con su `Trigger`; los
// del panel se abren con `open`, así que quien lo abrió se anota al abrir y se usa al cerrar.
import { createContext, useCallback, useContext, useState } from "react";

/** Quién abre el diálogo y, si vive en un menú o ventana que se cierra al elegir, el botón de ese menú. Del más cercano al más lejano. */
export function origenDelFoco(doc: Document): readonly HTMLElement[] {
  const lista: HTMLElement[] = [];
  let el = doc.activeElement as HTMLElement | null;
  while (el && el !== doc.body && !lista.includes(el)) {
    lista.push(el);
    const flotante: HTMLElement | null = el.closest("[role='menu'], [data-radix-popper-content-wrapper] > *");
    if (!flotante) break;
    const boton: HTMLElement | null =
      (flotante.id ? doc.querySelector<HTMLElement>(`[aria-controls="${flotante.id}"]`) : null) ?? doc.getElementById(flotante.getAttribute("aria-labelledby") ?? "");
    el = boton;
  }
  return lista;
}

/** Enfoca el primero que siga en la página y se pueda usar. */
export function devolverFoco(origen: readonly HTMLElement[]): boolean {
  for (const el of origen) {
    if (!el.isConnected || el.matches(":disabled")) continue;
    el.focus();
    if (el.ownerDocument.activeElement === el) return true;
  }
  return false;
}

export type AlCerrarFoco = (e: Event) => void;

/** Para la raíz de un diálogo controlado. Se anota al pintar la apertura: después, el menú ya se fue o un `autoFocus` ya movió el foco. */
export function useRetornoFoco(open: boolean | undefined): AlCerrarFoco {
  const abierto = open === true;
  const [visto, setVisto] = useState<{ readonly abierto: boolean; readonly origen: readonly HTMLElement[] }>({ abierto: false, origen: [] });
  let actual = visto;
  if (abierto !== visto.abierto) {
    actual = { abierto, origen: abierto && typeof document !== "undefined" ? origenDelFoco(document) : visto.origen };
    setVisto(actual);
  }
  const { origen } = actual;
  return useCallback(
    (e) => {
      if (!e.defaultPrevented && devolverFoco(origen)) e.preventDefault();
    },
    [origen],
  );
}

/** De la raíz al contenido del diálogo. */
export const RetornoFocoContext = createContext<AlCerrarFoco | null>(null);

/** Para el contenido: respeta el `onCloseAutoFocus` propio y luego devuelve el foco. */
export function useAlCerrarFoco(propio: AlCerrarFoco | undefined): AlCerrarFoco {
  const volver = useContext(RetornoFocoContext);
  return useCallback(
    (e) => {
      propio?.(e);
      volver?.(e);
    },
    [propio, volver],
  );
}
