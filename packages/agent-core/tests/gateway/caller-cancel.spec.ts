import { describe, expect, it } from 'vitest';
import { LlmGateway } from '../../src/gateway/gateway.js';
import { CircuitBreaker, InMemoryCircuitBreakerStore } from '../../src/gateway/circuit-breaker.js';
import { InMemoryBudgetLedgerStore } from '../../src/gateway/budget.js';
import { FakeLlmProvider } from '../../src/gateway/providers/fake-provider.js';
import { esCancelacionDelLlamador, LlmCallCancelledError } from '../../src/gateway/errors.js';

// PM-R21: el hedging aborta la pata que pierde la carrera. Esa cancelacion NO es una falla del proveedor: no debe sumar al circuit breaker (5 fallas en 60 s lo abren
// 30 s y sacan al modelo de la escalera). Un tope de tiempo del llamador (abort sin motivo propio) SI sigue contando, como antes.
const colgado = new FakeLlmProvider({
  id: 'lento',
  model: 'a/lento',
  script: (req) =>
    new Promise((_resolve, reject) => {
      const abortar = () => reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }));
      if (req.signal?.aborted) abortar();
      else req.signal?.addEventListener('abort', abortar);
    }),
});

function build() {
  const store = new InMemoryCircuitBreakerStore();
  const breaker = new CircuitBreaker(store);
  const gateway = new LlmGateway({ breaker, budgetStore: new InMemoryBudgetLedgerStore(), budgetLimits: { maxRunUsd: 100, maxTenantDailyUsd: 100 }, costEstimator: () => 0.001 });
  gateway.registerLadder('r:rol', [colgado]);
  return { gateway, breaker };
}

const llamar = (gateway: LlmGateway, signal: AbortSignal) =>
  gateway.complete({ tenantId: 'org-A', runId: 'r', lane: 'interactive', role: 'r:rol', request: { system: 's', messages: [{ role: 'user', content: 'hola' }], signal } });

describe('LlmGateway — cancelacion deliberada del llamador', () => {
  it('esCancelacionDelLlamador solo reconoce el motivo LlmCallCancelledError', () => {
    const a = new AbortController();
    expect(esCancelacionDelLlamador(a.signal)).toBe(false);
    a.abort();
    expect(esCancelacionDelLlamador(a.signal)).toBe(false);
    const b = new AbortController();
    b.abort(new LlmCallCancelledError());
    expect(esCancelacionDelLlamador(b.signal)).toBe(true);
    expect(esCancelacionDelLlamador(undefined)).toBe(false);
  });

  it('diez cancelaciones del llamador NO abren el circuit breaker del proveedor', async () => {
    const { gateway, breaker } = build();
    for (let i = 0; i < 10; i++) {
      const c = new AbortController();
      const p = llamar(gateway, c.signal);
      c.abort(new LlmCallCancelledError());
      await expect(p).rejects.toThrow();
    }
    expect(await breaker.getBreakerState('lento')).toBe('closed');
  });

  it('cinco topes de tiempo del llamador (abort sin motivo) siguen abriendo el breaker: el modelo que no contesta se saca de la escalera', async () => {
    const { gateway, breaker } = build();
    for (let i = 0; i < 5; i++) {
      const c = new AbortController();
      const p = llamar(gateway, c.signal);
      c.abort();
      await expect(p).rejects.toThrow();
    }
    expect(await breaker.getBreakerState('lento')).toBe('open');
  });
});

describe('LlmGateway — costo de la pata cancelada', () => {
  async function liquidacion(motivo: 'cancelada' | 'tope'): Promise<number[]> {
    const base = new InMemoryBudgetLedgerStore();
    const liquidados: number[] = [];
    const budgetStore = { reserve: base.reserve.bind(base), settle: async (t: string, id: string, usd: number) => { liquidados.push(usd); return base.settle(t, id, usd); } };
    const gateway = new LlmGateway({ breaker: new CircuitBreaker(new InMemoryCircuitBreakerStore()), budgetStore, budgetLimits: { maxRunUsd: 100, maxTenantDailyUsd: 100 }, costEstimator: () => 0.5 });
    gateway.registerLadder('r:rol', [colgado]);
    const c = new AbortController();
    const p = llamar(gateway, c.signal);
    if (motivo === 'cancelada') c.abort(new LlmCallCancelledError());
    else c.abort();
    await expect(p).rejects.toThrow();
    return liquidados;
  }

  it('una pata cancelada por el llamador se liquida al estimado (el hedge cuenta como gasto), no a 0', async () => {
    expect(await liquidacion('cancelada')).toEqual([0.5]);
  });

  it('un tope de tiempo tambien se liquida al estimado: la peticion ya habia salido', async () => {
    expect(await liquidacion('tope')).toEqual([0.5]);
  });

  it('un rechazo del proveedor o una red caida liberan la reserva a 0', async () => {
    const correr = async (falla: Error): Promise<number[]> => {
      const base = new InMemoryBudgetLedgerStore();
      const liquidados: number[] = [];
      const budgetStore = { reserve: base.reserve.bind(base), settle: async (t: string, id: string, usd: number) => { liquidados.push(usd); return base.settle(t, id, usd); } };
      const gateway = new LlmGateway({ breaker: new CircuitBreaker(new InMemoryCircuitBreakerStore()), budgetStore, budgetLimits: { maxRunUsd: 100, maxTenantDailyUsd: 100 }, costEstimator: () => 0.5 });
      gateway.registerLadder('r:rol', [new FakeLlmProvider({ id: 'x', script: () => { throw falla; } })]);
      await expect(llamar(gateway, new AbortController().signal)).rejects.toThrow();
      return liquidados;
    };
    expect(await correr(Object.assign(new Error('mal'), { status: 422 }))).toEqual([0]);
    expect(await correr(new Error('ECONNREFUSED'))).toEqual([0]);
  });
});

describe('LlmGateway — el circuito es de todas las cuentas', () => {
  const conFalla = (falla: Error) => {
    const breaker = new CircuitBreaker(new InMemoryCircuitBreakerStore());
    const gateway = new LlmGateway({ breaker, budgetStore: new InMemoryBudgetLedgerStore(), budgetLimits: { maxRunUsd: 100, maxTenantDailyUsd: 100 }, costEstimator: () => 0.001 });
    gateway.registerLadder('r:rol', [new FakeLlmProvider({ id: 'lento', script: () => { throw falla; } })]);
    return { gateway, breaker };
  };
  const conArchivo = (gateway: LlmGateway) =>
    gateway.complete({ tenantId: 'org-A', runId: 'r', lane: 'interactive', role: 'r:rol', request: { system: 's', messages: [{ role: 'user', content: 'lee', archivos: [{ kind: 'pdf', mimeType: 'application/pdf', data: 'x', filename: 'a.pdf' }] }] } });

  it('rechazos por el contenido y archivos que agotan el tiempo no lo abren', async () => {
    for (const [falla, correr] of [
      [Object.assign(new Error('contenido'), { status: 400 }), (g: LlmGateway) => llamar(g, new AbortController().signal)],
      [Object.assign(new Error('tarde'), { name: 'TimeoutError' }), conArchivo],
    ] as const) {
      const { gateway, breaker } = conFalla(falla);
      for (let i = 0; i < 10; i++) await expect(correr(gateway)).rejects.toThrow();
      expect(await breaker.getBreakerState('lento')).toBe('closed');
    }
  });

  it('un modelo caido (5xx) si lo abre', async () => {
    const { gateway, breaker } = conFalla(Object.assign(new Error('caido'), { status: 503 }));
    for (let i = 0; i < 5; i++) await expect(llamar(gateway, new AbortController().signal)).rejects.toThrow();
    expect(await breaker.getBreakerState('lento')).toBe('open');
  });
});
