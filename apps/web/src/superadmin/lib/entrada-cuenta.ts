// Entradas como la cuenta (sesiones de solo lectura): aviso al banner de que se abrió o cerró una, para que no espere a su siguiente sondeo, y
// nombre de cada cuenta a partir de su identificador.
import { useEffect, useState } from "react";
import { fetchJson } from "./fetch-json.ts";

export const EVENTO_ENTRADA_CUENTA = "atiende:entrada-cuenta";

export function anunciarEntradaCuenta(): void {
  window.dispatchEvent(new CustomEvent(EVENTO_ENTRADA_CUENTA));
}

/** Nombre por identificador de cuenta. Mientras no llega (o si falla) el mapa va vacío: quien lo usa muestra su respaldo. */
export function useNombresCuentas(apiBaseUrl: string, token: string, activo: boolean): ReadonlyMap<string, string> {
  const [nombres, setNombres] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (!activo) return undefined;
    let vivo = true;
    fetchJson<{ organizations?: readonly { readonly id: string; readonly name: string }[] }>(apiBaseUrl, token, "/superadmin/organizations")
      .then((r) => {
        if (vivo) setNombres(new Map((r.organizations ?? []).map((o) => [o.id, o.name])));
      })
      .catch(() => {
        // Solo se pierde el nombre legible.
      });
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, activo]);
  return nombres;
}
