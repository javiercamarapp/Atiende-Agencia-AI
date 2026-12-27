// Las consultas del dominio solo nombran tablas que alguna migracion crea. Un nombre mal escrito no lo ve TypeScript ni el doble en memoria, y contra la
// base real cae en «no disponible aún» (42P01) como si faltara una migracion.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const paquete = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const archivos = (dir: string, ext: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? archivos(join(dir, n), ext) : n.endsWith(ext) ? [join(dir, n)] : []));

describe("tablas del esquema restaurantes", () => {
  it("cada `from` o `join` del código nombra algo que las migraciones crean", () => {
    const sql = archivos(join(paquete, "migrations"), ".sql").map((f) => readFileSync(f, "utf8").toLowerCase()).join("\n");
    const creadas = new Set([...sql.matchAll(/create (?:or replace )?(?:unlogged )?(?:table|view|materialized view|function)\s+(?:if not exists\s+)?restaurantes\.([a-z0-9_]+)/g)].map((m) => m[1]!));
    expect(creadas.size).toBeGreaterThan(40);
    const faltan = archivos(join(paquete, "src"), ".ts").flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/\b(?:from|join|into|update)\s+restaurantes\.([a-z0-9_]+)/g)].filter((m) => !creadas.has(m[1]!)).map((m) => `${f.slice(paquete.length + 1)}: ${m[1]}`),
    );
    expect(faltan).toEqual([]);
  });
});
