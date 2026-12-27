// Entrada animada una sola vez por sesión y por clave (la ruta, una escena). Se apaga con el primer toque o tecla, o al cumplirse el tope:
// así filtrar, escribir, volver a la página o el sondeo pintan directo el estado final.
import { useCallback, useEffect, useState } from "react";

const CLAVE_SESION = "atiende.entradas";
const MAX_CLAVES = 200;
/** Lo que llega después de este tiempo (una respuesta lenta, un sondeo) ya no se anima. */
export const ENTRADA_TOPE_MS = 4000;

let vistas: Set<string> | null = null;

function leer(): Set<string> {
  if (vistas) return vistas;
  vistas = new Set();
  try {
    const guardadas: unknown = JSON.parse(window.sessionStorage.getItem(CLAVE_SESION) ?? "[]");
    if (Array.isArray(guardadas)) for (const c of guardadas) if (typeof c === "string") vistas.add(c);
  } catch {
    // Sin almacenamiento la memoria de la pestaña basta.
  }
  return vistas;
}

function registrar(clave: string): void {
  const v = leer();
  if (v.has(clave)) return;
  v.add(clave);
  try {
    window.sessionStorage.setItem(CLAVE_SESION, JSON.stringify([...v].slice(-MAX_CLAVES)));
  } catch {
    // Igual que al leer.
  }
}

/** Solo para pruebas: olvida lo visto. */
export function olvidarEntradas(): void {
  vistas = null;
  try {
    window.sessionStorage.removeItem(CLAVE_SESION);
  } catch {
    // Nada que olvidar.
  }
}

/** `animar` es verdadero solo la primera vez que se ve `clave`. Se registra en un efecto, no en el render: en modo estricto React pinta dos veces. */
export function useEntradaUnica(clave: string): { readonly animar: boolean; readonly terminar: () => void } {
  const [estado, setEstado] = useState(() => ({ clave, animar: !leer().has(clave) }));
  let actual = estado;
  if (estado.clave !== clave) {
    actual = { clave, animar: !leer().has(clave) };
    setEstado(actual);
  }
  const terminar = useCallback(() => setEstado((e) => (e.animar ? { ...e, animar: false } : e)), []);
  const { animar } = actual;
  useEffect(() => {
    registrar(clave);
    if (!animar) return undefined;
    const id = setTimeout(terminar, ENTRADA_TOPE_MS);
    return () => clearTimeout(id);
  }, [clave, animar, terminar]);
  return { animar, terminar };
}
