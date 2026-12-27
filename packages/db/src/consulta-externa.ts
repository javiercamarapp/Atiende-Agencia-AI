// Consultas a un servicio externo (mapas, un clasificador) que se necesitan A LA MITAD de una unidad atomica de base (una herramienta del agente, una peticion).
//
// El problema: la unidad tiene la transaccion abierta y no se puede confirmar a medias para soltar la conexion; esperar al servicio con ella abierta deja sin
// conexiones a las demas cuentas.
//
// La salida: la unidad se corre como si la respuesta ya estuviera. Si falta, se REVIERTE entera (no escribio nada), se devuelve la conexion, se hace la consulta y
// se vuelve a correr con la respuesta en la mano. Sigue siendo atomica: solo se confirma la corrida que no tuvo que esperar a nadie.
//
// Reglas de uso: `unidad` debe ser revertible (un SAVEPOINT o una transaccion completa) y llamar a `comprobar()` como ultimo paso, dentro de lo que se revierte: asi una
// consulta pendiente cuyo aviso se trago un `catch` intermedio tampoco se confirma.
import { AsyncLocalStorage } from "node:async_hooks";
import type { TenancyEngine, TenantDbSession } from "@atiende/core-tenancy";

/** Una unidad pide a lo mas unas pocas consultas distintas (una ruta, un clasificador); pasado el tope lo que falte se queda con su valor de respaldo. */
const MAX_CORRIDAS = 5;

/** Senal interna: falta una respuesta externa y la unidad se tiene que revertir. Ningun codigo de negocio la maneja. */
export class ConsultaExternaPendienteError extends Error {
  constructor() {
    super("consulta externa pendiente: la unidad se revierte y se repite con la respuesta");
    this.name = "ConsultaExternaPendienteError";
  }
}

interface Alcance {
  readonly respuestas: Map<string, unknown>;
  pendientes: Map<string, () => Promise<unknown>>;
  agotado: boolean;
}

const alcance = new AsyncLocalStorage<Alcance | null>();

/**
 * Pide `correr()` (idempotente; `clave` identifica la pregunta completa). Dentro de `conConsultasExternas` la respuesta sale de lo ya consultado, o la unidad se revierte
 * para ir por ella. Fuera de ahi se consulta en el momento. `respaldo` es lo que se usa si la unidad ya agoto sus corridas.
 */
export async function consultaExterna<T>(clave: string, correr: () => Promise<T>, respaldo: T): Promise<T> {
  const a = alcance.getStore();
  if (!a) return correr();
  if (a.respuestas.has(clave)) return a.respuestas.get(clave) as T;
  if (a.agotado) return respaldo;
  a.pendientes.set(clave, correr);
  throw new ConsultaExternaPendienteError();
}

/** `antesDeEsperar` devuelve la conexion que la unidad revertida todavia tenga (p. ej. `soltarSesion(db)` si la unidad es un SAVEPOINT). */
export async function conConsultasExternas<T>(unidad: (comprobar: () => void) => Promise<T>, antesDeEsperar?: () => Promise<void>): Promise<T> {
  if (alcance.getStore()) return unidad(() => undefined); // anidada: la unidad de afuera es la que se revierte
  const a: Alcance = { respuestas: new Map(), pendientes: new Map(), agotado: false };
  const comprobar = (): void => {
    if (a.pendientes.size > 0) throw new ConsultaExternaPendienteError();
  };
  for (let corrida = 1; ; corrida += 1) {
    a.agotado = corrida >= MAX_CORRIDAS;
    try {
      return await alcance.run(a, () => unidad(comprobar));
    } catch (error) {
      if (a.pendientes.size === 0) throw error;
    }
    const pendientes = a.pendientes;
    a.pendientes = new Map();
    await antesDeEsperar?.();
    await Promise.all([...pendientes].map(async ([clave, correr]) => a.respuestas.set(clave, await correr())));
  }
}

/** `withAppSession` para una peticion completa que puede necesitar un servicio externo a la mitad: la unidad que se revierte y se repite es la transaccion entera. */
export function sesionConConsultasExternas<T>(engine: TenancyEngine, claims: { userId: string | null }, fn: (db: TenantDbSession) => Promise<T>, antesDeEsperar?: () => Promise<void>): Promise<T> {
  return conConsultasExternas(
    (comprobar) =>
      engine.withAppSession(claims, async (db) => {
        const r = await fn(db);
        comprobar();
        return r;
      }),
    antesDeEsperar,
  );
}
