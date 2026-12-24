// El motor en memoria solo reconoce unas pocas consultas y lanza un Error generico en las demas, algo que ninguna base real hace. Aqui esas consultas fallan
// como en una base sin la migracion (SQLSTATE 42883): los barridos degradan a `disponible: false`, que es el estado sano a comprobar.
import type { TenancyEngine } from "@atiende/core-tenancy";

export function conBaseSinMigrar<D extends { engine: TenancyEngine }>(deps: D): D {
  const engine: TenancyEngine = {
    withAppSession: (claims, fn) =>
      deps.engine.withAppSession(claims, (s) =>
        fn({
          exec: (sql) => s.exec(sql),
          query: async <T>(sql: string, params?: unknown[]) => {
            try {
              return await s.query<T>(sql, params);
            } catch (err) {
              if (err instanceof Error && !("code" in err)) throw Object.assign(new Error("function restaurantes.pendiente() does not exist"), { code: "42883" });
              throw err;
            }
          },
        }),
      ),
  };
  return { ...deps, engine };
}
