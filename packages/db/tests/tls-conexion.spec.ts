// Certificado del servidor de Postgres: Supabase se comprueba de fabrica, nada de la URL lo apaga, y el resto se comporta como se documenta.
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

import { anfitrionDeConexion, esAnfitrionSupabase, resolverTls, SUPABASE_ROOT_CAS } from "../src/index.ts";

const POOLER = "postgresql://postgres.ref:cl%2Fave@aws-0-us-east-1.pooler.supabase.com:6543/postgres";
const ConnectionParameters = createRequire(import.meta.url)("pg/lib/connection-parameters.js") as new (c: unknown) => { ssl: unknown; host: string; password: string };
const pems = SUPABASE_ROOT_CAS.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g)!;


describe("raices de Supabase", () => {
  it("son las publicadas, autofirmadas, vigentes y las mismas del respaldo", () => {
    const x = pems.map((p) => new X509Certificate(p));
    expect(x.map((c) => c.fingerprint256)).toEqual([
      "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA",
      "5F:9B:77:95:1A:7A:A1:30:3F:9B:58:EE:A9:BF:A8:9E:35:8C:FD:C1:5F:97:86:FF:10:D4:93:0A:72:2C:9A:E2",
    ]);
    for (const c of x) expect(c.ca && c.verify(c.publicKey)).toBe(true);
    expect(readFileSync(new URL("../../../scripts/respaldo/supabase-ca.crt", import.meta.url), "utf8").trim()).toBe(pems.join("\n"));
  });

  it("queda al menos un año de vigencia en alguna: si esto falla, toca renovarlas (docs/runbooks/CERTIFICADO-DE-LA-BASE.md)", () => {
    const ultima = Math.max(...pems.map((p) => Date.parse(new X509Certificate(p).validTo)));
    expect(ultima - Date.now()).toBeGreaterThan(365 * 86_400_000);
  });
});

describe("a que anfitrion se aplica", () => {
  it("solo a dominios de Supabase, no a uno que se le parezca", () => {
    for (const h of ["db.abc.supabase.co", "aws-0-us-east-1.pooler.supabase.com", "DB.ABC.SUPABASE.CO", "db.abc.supabase.co."]) expect(esAnfitrionSupabase(h), h).toBe(true);
    for (const h of ["supabase.com.ejemplo.net", "misupabase.com", "localhost", "", undefined]) expect(esAnfitrionSupabase(h), String(h)).toBe(false);
  });

  it("se lee el anfitrion al que de verdad va el driver", () => {
    for (const c of [POOLER, "postgres://u:a@b?c@db.x.supabase.co/p", "postgres://u@localhost/db?host=db.x.supabase.co", "postgres://db.x.supabase.co:5432/p", "postgres://u@[::1]:5432/p", "postgres://x"]) {
      if (!c.includes("a@b?c")) expect(anfitrionDeConexion(c)).toBe(new ConnectionParameters({ connectionString: c }).host);
    }
    expect(anfitrionDeConexion("postgres://u:a@b?c@db.x.supabase.co/p")).toBe("db.x.supabase.co");
  });
});

describe("resolverTls", () => {
  it("Supabase: se comprueba aunque la URL traiga parametros que en el driver lo apagarian", () => {
    for (const q of ["", "?sslmode=no-verify", "?sslmode=disable", "?ssl=false", "?uselibpqcompat=true&sslmode=require", "?sslrootcert=/no/existe"]) {
      const r = resolverTls({ connectionString: POOLER + q });
      const efectivo = new ConnectionParameters({ connectionString: r.connectionString, ssl: r.ssl });
      expect(efectivo.ssl, q).toEqual({ ca: SUPABASE_ROOT_CAS, rejectUnauthorized: true });
      expect(efectivo.password).toBe("cl/ave");
    }
  });

  it("conserva los demas parametros de la URL", () => {
    expect(resolverTls({ connectionString: `${POOLER}?application_name=api&sslmode=require&options=x` }).connectionString).toBe(`${POOLER}?application_name=api&options=x`);
  });

  it("el certificado propio sustituye a los de fabrica, y uno mal pegado no abre", () => {
    expect(resolverTls({ connectionString: POOLER, sslCa: pems[0]! }).ssl).toEqual({ ca: pems[0], rejectUnauthorized: true });
    expect(() => resolverTls({ connectionString: POOLER, sslCa: "no-es-pem" })).toThrow(/PEM/);
  });

  it("otro anfitrion: cifrado sin comprobar y la URL como vino", () => {
    const otro = "postgresql://u:p@localhost:5432/db?sslmode=disable";
    expect(resolverTls({ connectionString: otro })).toEqual({ connectionString: otro, ssl: { rejectUnauthorized: false } });
  });

  it("el interruptor de emergencia sigue cifrando: la URL no puede apagar el TLS", () => {
    expect(resolverTls({ connectionString: `${POOLER}?sslmode=disable`, sinVerificar: true })).toEqual({ connectionString: POOLER, ssl: { rejectUnauthorized: false } });
  });

});
