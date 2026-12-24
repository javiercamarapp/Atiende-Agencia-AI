import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { construirAssertions } from "../../../scripts/verify-restaurantes-demo-operacion/construir-assertions.ts";
import { parseArgs } from "../src/seed/demo-cuenta/args.ts";
import { compactarSql } from "../src/seed/demo-cuenta/compactar-sql.ts";
import { HILOS, PERSONAL } from "../src/seed/demo-cuenta/operacion-datos.ts";
import { renderOperacionArchivoSql, renderOperacionLimpiezaSql } from "../src/seed/demo-cuenta/operacion-sql.ts";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("operacion ficticia de la demo", () => {
  const sql = renderOperacionArchivoSql();

  it("es compacta, de una sola transaccion y determinista", () => {
    expect(Buffer.byteLength(sql, "utf8")).toBeLessThan(80_000);
    expect(sql.match(/^begin;$/gm)).toHaveLength(1);
    expect(sql.match(/^commit;$/gm)).toHaveLength(1);
    expect(renderOperacionArchivoSql()).toBe(sql);
  });

  it("solo nombra a la organizacion demo y nunca escribe en colas de envio, consentimientos ni la bitacora", () => {
    expect([...new Set(sql.match(/demo-(?:cadena|restaurantes)|los-taquitos[\w-]*/g))]).toEqual(["demo-cadena"]);
    expect(sql).not.toMatch(/insert into (?:restaurantes\.)?(?:messaging_outbox|marketing_consentimiento|audit_log|data_rights|whatsapp_channel_config)/);
    expect(sql).not.toMatch(/disable trigger|session_replication_role|truncate/i);
    expect(sql).not.toMatch(/nextval|setval/);
  });

  it("no trae telefonos escritos ni correos fuera de .example", () => {
    expect(sql).not.toMatch(/'\+?\d{10,}'/);
    for (const correo of sql.match(/[\w.-]+@[\w.-]+/g) ?? []) expect(correo).toMatch(/\.example$/);
  });

  it("dos hilos esperan a una persona y el personal es ficticio y sin rol de administrador", () => {
    expect(HILOS.filter((h) => h.estado === "pendiente")).toHaveLength(2);
    for (const p of PERSONAL) {
      expect(p[1]).toContain("(demo)");
      expect(["staff", "repartidor"]).toContain(p[2]);
    }
  });

  it("conservar los pedidos ajenos es explicito", () => {
    expect(sql).toContain("not false then raise exception");
    expect(renderOperacionArchivoSql({ conservarAjenos: true })).toContain("not true then raise exception");
  });

  it("la limpieza no toca el menu, las sucursales ni la organizacion", () => {
    expect(renderOperacionLimpiezaSql()).not.toMatch(/delete from (?:core\.(?:organization|property|staff_user)|restaurantes\.(?:products|branch_\w+|categories|promotions))\b(?! s where)/);
  });

  it("assertions.sql del verify esta sincronizado con la siembra", () => {
    const archivo = readFileSync(path.join(RAIZ, "scripts/verify-restaurantes-demo-operacion/assertions.sql"), "utf8");
    expect(archivo === construirAssertions(), "corra: npx vite-node scripts/verify-restaurantes-demo-operacion/generar-assertions.ts").toBe(true);
  });
});

describe("compactarSql", () => {
  it("quita comentarios y espacios sin tocar los literales", () => {
    expect(compactarSql("select  a , b -- nota 'x'\n  from esq.t where c = 'a  --  b, c' and d = $1;", "esq")).toBe("select a,b from t where c='a  --  b, c' and d=$1;");
    expect(compactarSql("select 'esq.t', x.esq.y, 'O''Neil ;  ';\n\n select 1 - 2;", "esq")).toBe("select 'esq.t',x.esq.y,'O''Neil ;  ';\nselect 1 - 2;");
  });
});

describe("argumentos de la operacion", () => {
  it("emite sin conexion y rechaza combinaciones", () => {
    expect(parseArgs(["--", "--emit-sql-operacion=a.sql", "--conservar-pedidos-ajenos"])).toMatchObject({ emitSqlOperacion: "a.sql", conservarPedidosAjenos: true, apply: false });
    expect(parseArgs(["--emit-sql-operacion-limpiar=b.sql"]).emitSqlOperacionLimpiar).toBe("b.sql");
    for (const malo of [["--emit-sql-operacion=a.sql", "--apply"], ["--emit-sql-operacion="], ["--conservar-pedidos-ajenos"], ["--emit-sql-operacion=a.sql", "--emit-sql=b.sql"]]) expect(() => parseArgs(malo)).toThrow();
  });
});
