// Genera assertions.sql: siembra base + operacion ficticia (los archivos REALES de --emit-sql y --emit-sql-operacion) y los escenarios del gate.
// El cuerpo de la operacion se guarda en una tabla y se ejecuta con EXECUTE para poder repetirlo dentro de cada escenario sin copiarlo.
//   npx vite-node scripts/verify-restaurantes-demo-operacion/generar-assertions.ts
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEMO_CUENTA } from "../../packages/domain-restaurantes/src/seed/demo-cuenta/definicion.ts";
import { renderDemoCuentaArchivoSql } from "../../packages/domain-restaurantes/src/seed/demo-cuenta/emit-sql.ts";
import { renderOperacionArchivoSql, renderOperacionLimpiezaSql } from "../../packages/domain-restaurantes/src/seed/demo-cuenta/operacion-sql.ts";
import { construirPlanDemoCuenta } from "../../packages/domain-restaurantes/src/seed/demo-cuenta/plan.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Lo que hay entre `begin;` y `commit;` de un archivo emitido. */
export function cuerpo(sql: string): string {
  const m = /^begin;\n([\s\S]*?)\ncommit;$/m.exec(sql);
  if (!m) throw new Error("el SQL emitido debe traer begin; y commit; en lineas propias");
  return m[1]!;
}

export function construirAssertions(): string {
  const plan = construirPlanDemoCuenta(DEMO_CUENTA);
  const guardar = (nombre: string, sql: string): string => {
    if (sql.includes("$cuerpo_op$")) throw new Error("delimitador reservado en el SQL emitido");
    return `insert into public.op_sql values ('${nombre}', $cuerpo_op$${sql}$cuerpo_op$);\n`;
  };
  return readFileSync(path.join(HERE, "escenarios.sql"), "utf8").replace(
    "-- <<SIEMBRA>>\n",
    () =>
      `create table public.op_sql (nombre text primary key, cuerpo text not null);\n${guardar("base", cuerpo(renderDemoCuentaArchivoSql(plan)))}${guardar("operacion", cuerpo(renderOperacionArchivoSql()))}${guardar("limpiar", cuerpo(renderOperacionLimpiezaSql()))}`,
  );
}
