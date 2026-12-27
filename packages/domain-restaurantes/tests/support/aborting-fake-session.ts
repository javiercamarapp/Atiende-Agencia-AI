// AbortAwareFakeSession — doble de prueba GENÉRICO que reproduce la semántica REAL de
// una transacción de Postgres, a diferencia del doble ad-hoc que ya existía en
// `postgres-core-repository-org-admin-fallback.spec.ts` (fakeSession — despacha por
// regex pero NUNCA queda "abortado": una consulta posterior a un error que ese doble
// simulaba siempre respondía con normalidad, algo que Postgres real NUNCA hace). Esa
// es la causa raíz por la que el bug de esta ronda (r3) pasó sin que ningún test lo
// viera: `isUndefinedFunctionError`/los catch de 23514 se probaban contra una sesión
// que jamás reproducía 25P02 ni el `COMMIT` que devuelve el tag `ROLLBACK`.
//
// Duplicado a propósito en `packages/db` y `packages/domain-restaurantes`: cada paquete es dueño de sus propios dobles de
// prueba, sin una dependencia cruzada solo para esto.
//
// Regla real de Postgres que este doble modela (verificada en `scripts/verify-
// fallback-savepoint/pg-scenarios.sql` contra Postgres real, no solo aquí):
//   - Una consulta (`query`) dentro de una transacción que lanza un error dentro de
//     UN bloque de transacción deja esa transacción "abortada".
//   - Mientras está abortada, CUALQUIER `query()` posterior lanza SQLSTATE 25P02
//     ("current transaction is aborted, commands ignored until end of transaction
//     block") -- SIN excepción, incluida una consulta de "camino de respaldo" que un
//     `try/catch` simple (sin SAVEPOINT) intentaría correr.
//   - `ROLLBACK TO SAVEPOINT <nombre>` es la ÚNICA forma de salir del estado
//     abortado sin terminar toda la transacción -- después de eso, el estado vuelve
//     a "en curso" y las consultas normales funcionan de nuevo. Un `ROLLBACK` liso
//     (fin de la transacción completa) también lo limpia, pero eso no es lo que este
//     doble ejercita (la transacción completa la maneja `withAppSession`, fuera del
//     alcance de un test de repositorio).
//   - `SAVEPOINT`/`RELEASE SAVEPOINT` (fuera del estado abortado) son no-ops desde
//     el punto de vista de este doble -- solo importan para la secuencia de llamadas
//     que un test quiera verificar (`calls`).
import type { TenantDbSession } from "@atiende/core-tenancy";

export interface FakeSessionHandler {
  /** Sub-cadena/regex reconocible del SQL -- el primer handler cuyo `match` acierta
   *  gana (mismo criterio que el `fakeSession` de postgres-core-repository-org-admin-
   *  fallback.spec.ts). */
  readonly match: RegExp;
  /** Devuelve las filas (para `query`) o `undefined` (para `exec`) en caso de éxito,
   *  o una instancia de `Error` para simular que la consulta falla -- ese error deja
   *  la sesión "abortada" para toda consulta posterior, igual que Postgres real. */
  readonly respond: (params?: readonly unknown[]) => unknown;
}

function transactionAbortedError(): Error & { code: string } {
  const err = new Error("current transaction is aborted, commands ignored until end of transaction block") as Error & { code: string };
  err.code = "25P02";
  return err;
}

export class AbortAwareFakeSession implements TenantDbSession {
  private aborted = false;
  readonly calls: string[] = [];

  constructor(private readonly handlers: readonly FakeSessionHandler[]) {}

  /** Simula el error que dispararía un `SAVEPOINT` FUERA de un bloque de transacción
   *  (SQLSTATE 25P01) -- solo para el puñado de tests que ejercitan explícitamente
   *  `runWithSavepointFallback` sin transacción abierta. */
  noActiveTransaction = false;

  async query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> {
    this.calls.push(this.firstLine(sql));
    if (this.aborted) throw transactionAbortedError();
    return { rows: (await this.dispatch(sql, params)) as T[] };
  }

  async exec(sql: string): Promise<void> {
    const normalized = sql.trim().toLowerCase();
    this.calls.push(normalized);

    if (normalized.startsWith("rollback to savepoint")) {
      this.aborted = false;
      return;
    }
    if (normalized === "rollback" || normalized === "rollback;") {
      this.aborted = false;
      return;
    }
    if (this.aborted) throw transactionAbortedError();
    if (normalized.startsWith("savepoint")) {
      if (this.noActiveTransaction) {
        const err = new Error('SAVEPOINT can only be used in transaction blocks') as Error & { code: string };
        err.code = "25P01";
        throw err;
      }
      return;
    }
    if (normalized.startsWith("release savepoint")) return;
    await this.dispatch(sql);
  }

  private firstLine(sql: string): string {
    return sql.trim().toLowerCase().split("\n")[0]!;
  }

  private async dispatch(sql: string, params?: readonly unknown[]): Promise<unknown[]> {
    for (const h of this.handlers) {
      if (h.match.test(sql)) {
        const result = h.respond(params);
        if (result instanceof Error) {
          this.aborted = true;
          throw result;
        }
        return (result as unknown[] | undefined) ?? [];
      }
    }
    // Migracion 071 (lecturas de sistema): si el test no registro una regla para las funciones `restaurantes.sistema_*`, la base simulada es una SIN esa
    // migracion (42883, funcion inexistente) y el repositorio cae a la lectura directa de siempre (dentro de su SAVEPOINT).
    if (/restaurantes\.sistema_\w+\(/.test(sql)) {
      const err = new Error("function restaurantes.sistema_* does not exist") as Error & { code: string };
      err.code = "42883";
      this.aborted = true;
      throw err;
    }
    throw new Error(`AbortAwareFakeSession: ninguna regla coincide con la consulta -> ${sql}`);
  }
}

/** El hilo de UNA conversacion como lo guarda Postgres: lo que se agrega se vuelve a leer. Mas el arrendamiento, que siempre sigue vigente. */
export function reglasDeHilo(): FakeSessionHandler[] {
  const hilo: unknown[] = [];
  const agregar = (json: unknown) => {
    const nuevo = JSON.parse(String(json)) as unknown;
    hilo.push(...(Array.isArray(nuevo) ? nuevo : [nuevo]));
    return [...hilo];
  };
  return [
    { match: /select restaurantes\.renovar_turno_whatsapp/, respond: () => [{ vigente: true }] },
    { match: /select restaurantes\.append_whatsapp_user_message_once/, respond: (p) => [{ append_whatsapp_user_message_once: agregar(p?.[3]) }] },
    { match: /select restaurantes\.whatsapp_append_turn/, respond: (p) => [{ whatsapp_append_turn: agregar(p?.[2]) }] },
  ];
}
