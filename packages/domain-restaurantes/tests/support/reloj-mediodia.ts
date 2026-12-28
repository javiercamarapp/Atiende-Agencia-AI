// Fija el reloj a las 12:00 de hoy en Mérida (UTC-6, sin horario de verano). Las pruebas que cotizan o registran un pedido «para hoy» con la hora real
// fallaban cerca de la medianoche, porque la sucursal ya no toma pedidos. Conserva el día real; solo se finge `Date`, los temporizadores siguen igual.
import { afterAll, beforeAll, vi } from "vitest";

const DIA_MS = 24 * 3600_000;
const MERIDA_MS = 6 * 3600_000;

export function usarRelojDeMediodia(): void {
  beforeAll(() => {
    const inicioDelDia = Math.floor((Date.now() - MERIDA_MS) / DIA_MS) * DIA_MS + MERIDA_MS;
    vi.useFakeTimers({ toFake: ["Date"], now: inicioDelDia + DIA_MS / 2 });
  });
  afterAll(() => {
    vi.useRealTimers();
  });
}
