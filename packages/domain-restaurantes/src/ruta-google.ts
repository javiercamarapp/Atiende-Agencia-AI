// Km de la ruta por calles con Google Routes API (computeRoutes). Se piden las rutas alternas sin casetas y se cobra la de MENOS KM (la mas barata para el cliente).
//
// Costo: categoria Essentials (auto, sin trafico; 10,000 consultas gratis al mes y despues US$5 por cada 1,000, dic-2026). Pedir trafico o moto la encarece.
// Privacidad: a Google solo van dos puntos (sucursal y destino); nunca nombre, telefono ni direccion escrita.
// Terminos de Google: el resultado no se guarda ni se pinta en el mapa del panel (no es de Google); solo se usa para calcular el cargo (ver `envio-pedido.ts`).
// Falla cerrada: sin respuesta util en `timeoutMs` devuelve `null` y el envio se cobra con la estimacion.
export interface Punto {
  readonly lat: number;
  readonly lng: number;
}

/** Km de la ruta mas corta entre dos puntos, o `null` si no se pudo medir. Nunca lanza. */
export type MedirRutaKm = (origen: Punto, destino: Punto) => Promise<number | null>;

const URL_RUTAS = "https://routes.googleapis.com/directions/v2:computeRoutes";
const TIMEOUT_MS = 2_500;

const punto = (p: Punto) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });

export function crearMedidorRutaGoogle(o: {
  readonly apiKey: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  /** Aviso operativo sin coordenadas ni llave (solo el motivo). */
  readonly alFallar?: (motivo: string) => void;
}): MedirRutaKm {
  const pedir = o.fetchImpl ?? fetch;
  return async (origen, destino) => {
    try {
      const r = await pedir(URL_RUTAS, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Goog-Api-Key": o.apiKey, "X-Goog-FieldMask": "routes.distanceMeters" },
        body: JSON.stringify({
          origin: punto(origen),
          destination: punto(destino),
          travelMode: "DRIVE",
          routingPreference: "TRAFFIC_UNAWARE",
          computeAlternativeRoutes: true,
          routeModifiers: { avoidTolls: true },
        }),
        signal: AbortSignal.timeout(o.timeoutMs ?? TIMEOUT_MS),
      });
      if (!r.ok) {
        o.alFallar?.(`http_${r.status}`);
        return null;
      }
      const cuerpo = (await r.json()) as { routes?: readonly { distanceMeters?: unknown }[] };
      const metros = (cuerpo.routes ?? []).map((x) => x.distanceMeters).filter((m): m is number => typeof m === "number" && Number.isFinite(m) && m > 0);
      if (metros.length === 0) {
        o.alFallar?.("sin_ruta");
        return null;
      }
      return Math.min(...metros) / 1000;
    } catch (e) {
      o.alFallar?.(e instanceof Error && e.name === "TimeoutError" ? "timeout" : "red");
      return null;
    }
  };
}
