// El motor en memoria no conoce `core.organization`; aqui responde el nombre para probar el encabezado de los documentos.
import type { AppDeps } from "../../src/deps.ts";

export function conNombreDeOrganizacion(deps: AppDeps, nombre: string): AppDeps {
  const engine: AppDeps["engine"] = {
    withAppSession: (claims, fn) =>
      deps.engine.withAppSession(claims, (s) =>
        fn({
          exec: (sql) => s.exec(sql),
          query: async <R>(sql: string, params?: unknown[]) => (sql.includes("from core.organization") ? { rows: [{ name: nombre }] as unknown as R[] } : s.query<R>(sql, params)),
        }),
      ),
  };
  return { ...deps, engine };
}
