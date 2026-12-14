import { describe, it, expect } from 'vitest';
import {
  calcularPerSeat,
  SEAT_RESTAURANTES,
  type SeatVerticalConfig,
} from '../src/index.ts';

// Configs de ejemplo (solo de prueba): una con seats incluidos y otra con piso
// contractual, para ejercer el motor genérico sin depender de una vertical.
const CONFIG_CON_INCLUIDOS: SeatVerticalConfig = { vertical: 'ejemplo-incluidos', seatLabel: 'unidad', precioPorSeatMxn: 89, seatsIncluidos: 5, minimoFacturable: 0 };
const CONFIG_CON_MINIMO: SeatVerticalConfig = { vertical: 'ejemplo-minimo', seatLabel: 'unidad', precioPorSeatMxn: 599, seatsIncluidos: 0, minimoFacturable: 1 };

describe('calcularPerSeat — motor genérico por config', () => {
  it('con seats incluidos: cobra solo los que exceden los incluidos en el plan', () => {
    // 5 incluidos, $89 por seat adicional.
    const r0 = calcularPerSeat(CONFIG_CON_INCLUIDOS, 3); // por debajo del incluido
    expect(r0.seatsFacturables).toBe(0);
    expect(r0.totalMxn).toBe(0);

    const r1 = calcularPerSeat(CONFIG_CON_INCLUIDOS, 12); // 12 - 5 incluidas = 7 facturables
    expect(r1.seatsFacturables).toBe(7);
    expect(r1.totalMxn).toBe(7 * 89);
    expect(r1.vertical).toBe('ejemplo-incluidos');
  });

  it('con piso contractual: cobra al menos el mínimo de 1', () => {
    // Sin seats incluidos, mínimo facturable 1, $599 por seat.
    const r0 = calcularPerSeat(CONFIG_CON_MINIMO, 0); // el mínimo contractual aplica igual
    expect(r0.seatsFacturables).toBe(1);
    expect(r0.totalMxn).toBe(599);

    const r1 = calcularPerSeat(CONFIG_CON_MINIMO, 4);
    expect(r1.seatsFacturables).toBe(4);
    expect(r1.totalMxn).toBe(4 * 599);
    expect(r1.vertical).toBe('ejemplo-minimo');
  });

  it('restaurantes: cobra por agente de voz activo con 1 incluido', () => {
    const r0 = calcularPerSeat(SEAT_RESTAURANTES, 1);
    expect(r0.seatsFacturables).toBe(0);

    const r1 = calcularPerSeat(SEAT_RESTAURANTES, 3);
    expect(r1.seatsFacturables).toBe(2);
    expect(r1.totalMxn).toBe(2 * 799);
  });

  it('las tres configs calculan de forma consistente para el mismo número crudo de seats', () => {
    // El punto de "generalizable": el MISMO calculador, sin ifs por vertical,
    // produce resultados coherentes con cada config.
    const verticales: SeatVerticalConfig[] = [CONFIG_CON_INCLUIDOS, CONFIG_CON_MINIMO, SEAT_RESTAURANTES];
    for (const v of verticales) {
      const r = calcularPerSeat(v, 10);
      expect(r.seatsActivos).toBe(10);
      expect(r.totalMxn).toBeCloseTo(r.seatsFacturables * v.precioPorSeatMxn, 2);
      expect(r.totalMxn).toBeGreaterThanOrEqual(0);
    }
  });

  it('rechaza un conteo de seats negativo o no finito (bug de conteo, no caso de negocio)', () => {
    expect(() => calcularPerSeat(CONFIG_CON_INCLUIDOS, -1)).toThrow();
    expect(() => calcularPerSeat(CONFIG_CON_INCLUIDOS, NaN)).toThrow();
  });
});
