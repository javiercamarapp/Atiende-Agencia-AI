// Baja la pantalla que la persona está por abrir: al pasar el puntero o el foco por un enlace del panel, o al tocarlo, y la de la propia URL
// al arrancar con sesión guardada (en paralelo con el marco, en vez de después de él). Solo código: ningún dato se pide por adelantado.
import type { Precargable } from "./carga-perezosa.tsx";

/** Pantallas del panel por lo que sigue a `/restaurantes/:cuenta` (`""` = Inicio). Un valor puede traer varias piezas. */
export type TablaPantallas = Readonly<Record<string, readonly Precargable[]>>;

const PANEL = /^\/restaurantes\/([^/]+)(\/.*)?$/;

/** Piezas de una ruta: la entrada más específica que la contiene. */
export function piezasDeRuta(tabla: TablaPantallas, pathname: string): readonly Precargable[] {
  const m = PANEL.exec(pathname);
  if (!m) return [];
  let resto = m[2] ?? "";
  while (resto.endsWith("/")) resto = resto.slice(0, -1);
  if (resto === "") return Object.hasOwn(tabla, "") ? tabla[""]! : [];
  while (resto !== "") {
    if (Object.hasOwn(tabla, resto)) return tabla[resto]!;
    resto = resto.slice(0, resto.lastIndexOf("/"));
  }
  return [];
}

/** Con ahorro de datos o una red muy lenta no se adelanta nada: esos bytes compiten con lo que se está viendo. */
function redAjustada(nav: Navigator): boolean {
  const c = (nav as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return c?.saveData === true || c?.effectiveType === "slow-2g" || c?.effectiveType === "2g";
}

/** En el teléfono no hay puntero que avise: los destinos de la barra de abajo se bajan con la pantalla ya quieta. */
export const ESPERA_BARRA_MS = 4_000;

/** Un solo juego de oyentes para todos los enlaces. Devuelve la función que los quita. */
export function instalarPrecargaDePantallas(tabla: TablaPantallas, opciones: { readonly haySesion: () => boolean }, destino: Window = window): () => void {
  const precargar = (pathname: string) => {
    for (const p of piezasDeRuta(tabla, pathname)) p.precargar();
  };
  const alApuntar = (evento: Event) => {
    const enlace = evento.target instanceof Element ? evento.target.closest("a[href]") : null;
    if (!(enlace instanceof HTMLAnchorElement) || enlace.origin !== destino.location.origin || enlace.target === "_blank" || redAjustada(destino.navigator)) return;
    precargar(enlace.pathname);
  };
  const eventos = ["pointerover", "focusin", "pointerdown"] as const;
  for (const e of eventos) destino.document.addEventListener(e, alApuntar, { passive: true });
  let reloj: number | undefined;
  if (opciones.haySesion()) {
    precargar(destino.location.pathname);
    if (destino.matchMedia?.("(pointer: coarse)").matches && !redAjustada(destino.navigator))
      reloj = destino.setTimeout(() => {
        for (const a of destino.document.querySelectorAll<HTMLAnchorElement>("nav.sk-dock a[href]")) precargar(a.pathname);
      }, ESPERA_BARRA_MS);
  }
  return () => {
    destino.clearTimeout(reloj);
    for (const e of eventos) destino.document.removeEventListener(e, alApuntar);
  };
}
