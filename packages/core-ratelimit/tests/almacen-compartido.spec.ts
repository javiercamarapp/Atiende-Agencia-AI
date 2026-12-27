// Sin Redis, los topes de entrada se comparten entre instancias por el almacen que registre el servidor; si falla, sigue la memoria de siempre.
import { afterEach, describe, expect, it } from 'vitest';
import { DistributedRateLimiter, LoginLockout, usarAlmacenCompartido } from '../src/index.ts';
import type { AlmacenCompartido } from '../src/index.ts';

function almacenDePrueba() {
  const filas = new Map<string, { n: number; desde: number; ultimo: number }>();
  const almacen: AlmacenCompartido = {
    async contar(llave, ventanaMs, { sumar, renovar }) {
      const ahora = Date.now();
      const f = filas.get(llave);
      const viva = f && (renovar ? f.ultimo : f.desde) > ahora - ventanaMs ? f : null;
      if (!sumar) return { n: viva?.n ?? 0, msDesdeUltimo: viva ? ahora - viva.ultimo : 0 };
      const nueva = { n: (viva?.n ?? 0) + 1, desde: viva?.desde ?? ahora, ultimo: ahora };
      filas.set(llave, nueva);
      return { n: nueva.n, msDesdeUltimo: 0 };
    },
    async borrar(llave) {
      filas.delete(llave);
    },
  };
  return { almacen, filas };
}
const sinRedis = { redisUrl: '', redisToken: '' };
afterEach(() => usarAlmacenCompartido(null));

describe('sin Redis y con almacen compartido', () => {
  it('dos instancias suman al mismo tope de entrada; las demas categorias no lo consultan', async () => {
    const { almacen, filas } = almacenDePrueba();
    usarAlmacenCompartido(almacen);
    const [a, b] = [new DistributedRateLimiter(sinRedis), new DistributedRateLimiter(sinRedis)];
    const pedir = async (i: DistributedRateLimiter) => (await i.check('k', 3, 60_000, { category: 'auth:login' })).allowed;
    expect([await pedir(a), await pedir(b), await pedir(a), await pedir(b)]).toEqual([true, true, true, false]);
    await a.check('x', 3, 60_000, { category: 'agent:gateway' });
    expect(filas.size).toBe(1);
  });

  it('el tope de un servicio de pago tambien es uno para todas las instancias', async () => {
    usarAlmacenCompartido(almacenDePrueba().almacen);
    const pedir = async () => (await new DistributedRateLimiter(sinRedis).check('mapas', 2, 86_400_000, { category: 'mapas:rutas' })).allowed;
    expect([await pedir(), await pedir(), await pedir()]).toEqual([true, true, false]);
  });

  it('el bloqueo por fallos lo ven todas las instancias y entrar bien lo levanta', async () => {
    usarAlmacenCompartido(almacenDePrueba().almacen);
    const [a, b] = [new LoginLockout({ ...sinRedis, threshold: 3 }), new LoginLockout({ ...sinRedis, threshold: 3 })];
    await a.recordFailure('cuenta');
    await b.recordFailure('cuenta');
    expect((await a.status('cuenta')).locked).toBe(false);
    await a.recordFailure('cuenta');
    expect((await b.status('cuenta')).locked).toBe(true);
    await a.recordSuccess('cuenta');
    expect((await b.status('cuenta')).locked).toBe(false);
  });

  it('si el almacen no responde, cada instancia sigue con su memoria', async () => {
    usarAlmacenCompartido({ contar: async () => null, borrar: async () => undefined });
    const a = new DistributedRateLimiter(sinRedis);
    for (let i = 0; i < 2; i++) expect((await a.check('k', 2, 60_000, { category: 'auth:login' })).allowed).toBe(true);
    expect((await a.check('k', 2, 60_000, { category: 'auth:login' })).allowed).toBe(false);
  });
});

describe('memoria llena', () => {
  it('llenar el mapa con llaves nuevas no levanta un bloqueo ni reabre un tope', async () => {
    const tope = new DistributedRateLimiter(sinRedis);
    await tope.check('victima', 1, 60_000, { category: 'auth:login' });
    for (let i = 0; i < 5200; i++) await tope.check(`r${i}`, 5, 60_000, { category: 'auth:login' });
    expect((await tope.check('victima', 1, 60_000, { category: 'auth:login' })).allowed).toBe(false);
    const conUmbral = new LoginLockout({ ...sinRedis, threshold: 5 });
    for (let i = 0; i < 5; i++) await conUmbral.recordFailure('victima');
    for (let i = 0; i < 5200; i++) await conUmbral.recordFailure(`r${i}`);
    expect((await conUmbral.status('victima')).locked).toBe(true);
  });
});
