// Fixtures del costo de envío por distancia (migración 115; contrato = apps/web/src/verticals/restaurantes/lib/envio-client.ts). Datos ficticios.
// Estado en memoria del proceso del mock: guardar la tarifa o prender la lluvia cambia lo que leen las peticiones siguientes, como la API real.
// El tabulador se calcula aquí con la misma regla que `tabuladorEnvio` (km entero hacia arriba, de 4 a 10 km) para no cargar el dominio en el mock.
import type { Ruta } from "../tipos.ts";

const P = "/v1/restaurantes/:id";
const EQUIPO = ["owner", "admin", "staff"] as const;
const GESTION = ["owner", "admin"] as const;

interface Tarifa { base: number; kmIncluidos: number; precioKmAdicional: number; recargoLluvia: number | null; kmMaximo: number | null }
const tarifas = new Map<string, Tarifa | null>();
const lluvia = { lloviendo: false, cambiadaAt: null as string | null };

function tabulador(t: Tarifa | null) {
  if (!t) return [];
  const filas = [];
  for (let km = 4; km <= 10; km++) {
    const fuera = t.kmMaximo !== null && km > t.kmMaximo;
    const monto = fuera ? null : t.base + Math.max(0, Math.ceil(km - t.kmIncluidos)) * t.precioKmAdicional;
    filas.push({ km, monto, montoConLluvia: monto === null || t.recargoLluvia === null ? null : monto + t.recargoLluvia });
  }
  return filas;
}

const algunaTarifa = (): Tarifa | null => [...tarifas.values()].find((t) => t !== null) ?? null;

export const rutasRestaurantesEnvio: readonly Ruta[] = [
  {
    metodo: "GET",
    patron: `${P}/admin/config/sucursales/:branchId/envio`,
    roles: GESTION,
    manejador: (p) => {
      const t = tarifas.get(String(p.params["branchId"])) ?? null;
      return { disponible: true, tarifa: t, tabulador: tabulador(t) };
    },
  },
  {
    metodo: "PUT",
    patron: `${P}/admin/config/sucursales/:branchId/envio`,
    roles: GESTION,
    manejador: (p) => {
      const t = ((p.cuerpo ?? {}) as { tarifa?: Tarifa | null }).tarifa ?? null;
      tarifas.set(String(p.params["branchId"]), t);
      return { disponible: true, tarifa: t, tabulador: tabulador(t) };
    },
  },
  {
    metodo: "GET",
    patron: `${P}/operacion/lluvia`,
    roles: EQUIPO,
    manejador: () => ({ disponible: true, lloviendo: lluvia.lloviendo, cambiadaAt: lluvia.cambiadaAt, recargoLluvia: algunaTarifa()?.recargoLluvia ?? null, conTarifa: algunaTarifa() !== null }),
  },
  {
    metodo: "PUT",
    patron: `${P}/operacion/lluvia`,
    roles: EQUIPO,
    manejador: (p) => {
      lluvia.lloviendo = ((p.cuerpo ?? {}) as { lloviendo?: unknown }).lloviendo === true;
      lluvia.cambiadaAt = new Date().toISOString();
      return { disponible: true, lloviendo: lluvia.lloviendo, cambiadaAt: lluvia.cambiadaAt, recargoLluvia: algunaTarifa()?.recargoLluvia ?? null, conTarifa: algunaTarifa() !== null };
    },
  },
];
