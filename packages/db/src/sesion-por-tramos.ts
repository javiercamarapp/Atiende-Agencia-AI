// Sesion de base POR TRAMOS: la misma interfaz `TenantDbSession`, pero la transaccion (y la conexion del pool que ocupa) se puede SOLTAR a la mitad
// del trabajo y se vuelve a abrir sola en la siguiente consulta.
//
// Para que: el pool admite pocas sesiones a la vez por proceso y las comparten TODAS las cuentas. Una ruta que consulta, espera varios segundos a un modelo y
// vuelve a consultar no debe ocupar una conexion mientras espera: unas cuantas en paralelo dejarian sin turno a las demas cuentas.
//
// Aislamiento: cada tramo es un `engine.withAppSession(claims, ...)` completo con los MISMOS claims, asi que el rol, `auth.uid()` y la RLS se aplican de
// nuevo en cada uno; nunca se reutiliza una conexion entre tramos ni entre usuarios.
//
// Lo que cambia y hay que saber antes de usarla: lo escrito ANTES de `soltar()` queda CONFIRMADO aunque despues algo falle. Sirve para lecturas y bitacoras; no
// para un trabajo que dependa de revertirse entero.
//
// Admision del motor: TODOS los tramos se abren en el nivel de anidamiento de quien creo la sesion (no en el del trabajo), asi que un tramo reabierto ocupa el
// mismo tipo de cupo que el primero y una sesion hija nunca compite por el cupo que retiene su madre.
import { AsyncLocalStorage } from "node:async_hooks";
import type { TenancyEngine, TenantDbSession } from "@atiende/core-tenancy";

export interface SesionPorTramos {
  readonly db: TenantDbSession;
  /** Confirma el tramo abierto y devuelve la conexion. Sin tramo abierto, o con un savepoint a la mitad, no hace nada. Lanza si la confirmacion falla. */
  soltar(): Promise<void>;
}

interface Tramo {
  readonly sesion: TenantDbSession;
  readonly savepoints: Set<string>;
  /** Termina el tramo: sin error confirma, con error revierte. Resuelve (o lanza) cuando la conexion ya se devolvio. */
  cerrar(error?: Error): Promise<void>;
}

class DescarteDeTramo extends Error {}

const SAVEPOINT_RE = /^\s*(savepoint|release\s+savepoint|rollback\s+to\s+savepoint)\s+([a-z0-9_"]+)/i;
const soltarPorSesion = new WeakMap<TenantDbSession, () => Promise<void>>();
const tomadaPorSesion = new WeakMap<TenantDbSession, () => boolean>();

export interface OpcionesPorTramos {
  /** Corre al REABRIR (tras un `soltar`), dentro del tramo nuevo y antes de su primera consulta: comprueba que el trabajo aun puede seguir. Si lanza, el tramo se
   *  revierte, la sesion queda cerrada con ese error (ninguna consulta ni `soltar` posterior pasa) y `conSesionPorTramos` termina con el, aunque `fn` lo trague. */
  readonly alReabrir?: (sesion: TenantDbSession) => Promise<void>;
}

/** Suelta la conexion de `db` si es una sesion por tramos; con cualquier otra sesion no hace nada. */
export async function soltarSesion(db: TenantDbSession): Promise<void> {
  await soltarPorSesion.get(db)?.();
}

/** Como `soltarSesion`, para quien va a hablar con un servicio externo: `true` solo si la conexion quedo suelta de verdad. `false` con una sesion que no es por tramos o con un savepoint a la mitad. */
export async function soltarSesionDelTodo(db: TenantDbSession): Promise<boolean> {
  await soltarSesion(db);
  return tomadaPorSesion.get(db)?.() === false;
}

/** Corre `fn` con una sesion por tramos: confirma lo pendiente al terminar y revierte el tramo abierto si `fn` lanza. Al salir, la sesion ya no acepta consultas. */
export async function conSesionPorTramos<T>(engine: TenancyEngine, claims: { userId: string | null }, fn: (s: SesionPorTramos) => Promise<T>, opciones: OpcionesPorTramos = {}): Promise<T> {
  let actual: Promise<Tramo> | null = null;
  let terminada = false;
  let rota: { readonly error: unknown } | null = null;
  const enNivelDeOrigen = AsyncLocalStorage.snapshot();

  /** `alAbrir` corre DENTRO del contexto de la sesion: asi el trabajo conserva su nivel de anidamiento para el motor. */
  const abrir = (alAbrir?: () => void): Promise<Tramo> =>
    new Promise<Tramo>((entregar, fallar) => {
      let terminar!: (error?: Error) => void;
      const cierre = new Promise<void>((ok, mal) => {
        terminar = (error) => (error ? mal(error) : ok());
      });
      cierre.catch(() => undefined);
      const fin = enNivelDeOrigen(() => engine.withAppSession(claims, async (sesion) => {
        entregar({
          sesion,
          savepoints: new Set(),
          cerrar: async (error) => {
            terminar(error);
            await fin.catch((e: unknown) => {
              if (!(e instanceof DescarteDeTramo)) throw e;
            });
          },
        });
        // Un motor puede llamar aqui de forma sincrona: el trabajo arranca cuando `actual` ya apunta a este tramo.
        await Promise.resolve();
        alAbrir?.();
        await cierre;
      }));
      fin.catch(fallar);
    });

  const reabrir = async (): Promise<Tramo> => {
    const t = await abrir();
    try {
      await opciones.alReabrir?.(t.sesion);
      return t;
    } catch (error) {
      rota = { error };
      await t.cerrar(new DescarteDeTramo("tramo descartado")).catch(() => undefined);
      throw error;
    }
  };

  const tramo = async (): Promise<Tramo> => {
    if (terminada) throw new Error("sesion por tramos: la sesion ya termino");
    if (rota) throw rota.error;
    actual ??= reabrir();
    const esta = actual;
    try {
      return await esta;
    } catch (e) {
      if (actual === esta) actual = null;
      throw e;
    }
  };

  /** Un trabajo abandonado (por tiempo) puede seguir con el savepoint de un tramo que ya se solto: se rechaza aqui, sin abortar el tramo de otro. */
  const vigilarSavepoint = (t: Tramo, sql: string): void => {
    const m = SAVEPOINT_RE.exec(sql);
    if (!m) return;
    const nombre = m[2]!;
    if (/^savepoint/i.test(m[1]!)) t.savepoints.add(nombre);
    else if (!t.savepoints.has(nombre)) throw new Error("sesion por tramos: el savepoint es de un tramo ya cerrado");
    else if (/^release/i.test(m[1]!)) t.savepoints.delete(nombre);
  };

  const db: TenantDbSession = {
    async query<R>(sql: string, params?: unknown[]) {
      const t = await tramo();
      vigilarSavepoint(t, sql);
      return t.sesion.query<R>(sql, params);
    },
    async exec(sql: string) {
      const t = await tramo();
      vigilarSavepoint(t, sql);
      await t.sesion.exec(sql);
    },
  };

  const cerrarActual = async (error?: Error): Promise<void> => {
    const abierto = actual;
    actual = null;
    if (!abierto) return;
    const t = await abierto.catch(() => null);
    await t?.cerrar(error);
  };
  const soltar = async (): Promise<void> => {
    if (rota) throw rota.error;
    const t = await actual?.catch(() => null);
    // Con un savepoint abierto hay otro trabajo a la mitad en este tramo: no se le quita la transaccion.
    if (!t || t.savepoints.size > 0) return;
    await cerrarActual();
  };
  soltarPorSesion.set(db, soltar);
  tomadaPorSesion.set(db, () => actual !== null);

  return new Promise<T>((ok, mal) => {
    const correr = async (): Promise<void> => {
      try {
        const r = await fn({ db, soltar });
        terminada = true;
        if (rota) throw (rota as { readonly error: unknown }).error;
        await cerrarActual();
        ok(r);
      } catch (e) {
        terminada = true;
        await cerrarActual(new DescarteDeTramo("tramo descartado")).catch(() => undefined);
        mal(e);
      }
    };
    actual = abrir(() => void correr());
    actual.catch(mal);
  });
}

/** Motor que entrega sesiones por tramos: para montar `dbSession(motorPorTramos(engine))` en las rutas que esperan a un modelo. */
export function motorPorTramos(engine: TenancyEngine): TenancyEngine {
  return { withAppSession: (claims, fn) => conSesionPorTramos(engine, claims, ({ db }) => fn(db)) };
}
