// Fotos reales del catálogo por id de producto, para los renglones de pedidos (`items[].id` es el id del producto). Una lectura por sucursal y visita,
// compartida entre pantallas: los pedidos se consultan cada pocos segundos y no deben arrastrar las fotos. Nunca se busca por nombre.
import { useEffect, useState } from "react";
import { fetchFotosCatalogo } from "./fotos-platillo.ts";

type Fotos = Readonly<Record<string, string>>;
const VIGENCIA_MS = 5 * 60_000;
const leidas = new Map<string, { readonly en: number; readonly fotos: Promise<Fotos> }>();
const VACIO: Fotos = {};

/** Sin foto, con error o con un servidor anterior: `{}` (el renglón lleva su ícono). */
export function useFotosCatalogo(apiBaseUrl: string, token: string, propertyId: string): Fotos {
  const clave = `${apiBaseUrl}|${propertyId}`;
  const [estado, setEstado] = useState<{ readonly clave: string; readonly fotos: Fotos }>({ clave, fotos: VACIO });
  useEffect(() => {
    let vivo = true;
    let lectura = leidas.get(clave);
    if (!lectura || Date.now() - lectura.en > VIGENCIA_MS) {
      lectura = { en: Date.now(), fotos: fetchFotosCatalogo(fetch, apiBaseUrl, token, propertyId).then((r) => r.fotos) };
      leidas.set(clave, lectura);
    }
    void lectura.fotos.then((fotos) => vivo && setEstado({ clave, fotos }));
    return () => {
      vivo = false;
    };
    // El token rota sin que cambien las fotos.
  }, [clave]);
  return estado.clave === clave ? estado.fotos : VACIO;
}
