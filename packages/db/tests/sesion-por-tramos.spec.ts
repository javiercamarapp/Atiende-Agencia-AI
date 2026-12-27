// La sesion por tramos suelta la conexion mientras el trabajo espera a un modelo, sin perder el aislamiento por cuenta: cada tramo vuelve a fijar rol y claims.
// Y una sesion terminada no acepta mas consultas, aunque un trabajo abandonado siga vivo. Con un pool doble del driver (sin Postgres).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SUPABASE_ROOT_CAS } from "../src/tls-conexion.ts";

const reg = vi.hoisted(() => ({ activas: 0, sql: [] as string[], params: [] as unknown[][], config: [] as unknown[] }));
vi.mock("pg", () => {
  class C {
    async query(sql: string, params?: unknown[]): Promise<{ rows: unknown[]; command: string }> {
      reg.sql.push(sql);
      if (params) reg.params.push(params);
      return { rows: [], command: /^commit/i.test(sql) ? "COMMIT" : "X" };
    }
    release(): void {
      reg.activas -= 1;
    }
  }
  class P {
    constructor(cfg: unknown) {
      reg.config.push(cfg);
    }
    async connect(): Promise<C> {
      reg.activas += 1;
      return new C();
    }
    on(): void {}
    async end(): Promise<void> {}
  }
  return { default: { Pool: P } };
});

const { openManagedPostgres, SessionClosedError } = await import("../src/managed-postgres-engine.ts");
const { conSesionPorTramos, motorPorTramos, soltarSesion, soltarSesionDelTodo } = await import("../src/sesion-por-tramos.ts");
const { runWithSavepointFallback } = await import("../src/savepoint-fallback.ts");

const claims = { userId: "u-1" };
const cuantas = (re: RegExp) => reg.sql.filter((s) => re.test(s)).length;
beforeEach(() => {
  reg.activas = 0;
  reg.sql.length = 0;
  reg.params.length = 0;
  reg.config.length = 0;
});

describe("conSesionPorTramos", () => {
  it("soltarSesionDelTodo solo dice que si cuando la conexion quedo libre de verdad", async () => {
    const engine = openManagedPostgres({ connectionString: "postgres://x" });
    await conSesionPorTramos(engine, claims, async ({ db }) => {
      await db.query("select 1");
      await db.exec("savepoint a");
      expect(await soltarSesionDelTodo(db)).toBe(false);
      expect(reg.activas).toBe(1);
      await db.exec("release savepoint a");
      expect(await soltarSesionDelTodo(db)).toBe(true);
      expect(reg.activas).toBe(0);
      expect(await soltarSesionDelTodo(db)).toBe(true);
    });
    await engine.withAppSession(claims, async (db) => expect(await soltarSesionDelTodo(db)).toBe(false));
  });

  it("suelta la conexion durante la espera y cada tramo repite rol y claims", async () => {
    const engine = openManagedPostgres({ connectionString: "postgres://x" });
    const r = await conSesionPorTramos(engine, claims, async ({ db, soltar }) => {
      await db.query("select 1");
      expect(reg.activas).toBe(1);
      await soltar();
      expect(reg.activas).toBe(0);
      await db.query("select 2");
      return "ok";
    });
    expect(r).toBe("ok");
    expect(reg.activas).toBe(0);
    expect(cuantas(/^begin/)).toBe(2);
    expect(cuantas(/^commit/)).toBe(2);
    expect(cuantas(/set local role authenticated/)).toBe(2);
    expect(reg.params.filter((p) => p[0] === "u-1")).toHaveLength(2);
  });

  it("mientras esperan, muchas sesiones del mismo proceso no le quitan el turno a otra", async () => {
    const engine = openManagedPostgres({ connectionString: "postgres://x", admissionTimeoutMs: 50 });
    let terminar!: () => void;
    const modelo = new Promise<void>((ok) => (terminar = ok));
    const lentas = Array.from({ length: 20 }, () =>
      conSesionPorTramos(engine, claims, async ({ soltar }) => {
        await soltar();
        await modelo;
      }),
    );
    await new Promise((r) => setTimeout(r, 5));
    await expect(engine.withAppSession({ userId: "otra" }, async () => "atendida")).resolves.toBe("atendida");
    terminar();
    await Promise.all(lentas);
  });

  it("si el trabajo lanza se revierte el tramo abierto y se conserva el error", async () => {
    const engine = openManagedPostgres({ connectionString: "postgres://x" });
    await expect(
      conSesionPorTramos(engine, claims, async ({ db }) => {
        await db.query("select 1");
        throw new Error("original");
      }),
    ).rejects.toThrow("original");
    expect(cuantas(/^rollback;/)).toBe(1);
    expect(cuantas(/^commit/)).toBe(0);
    expect(reg.activas).toBe(0);
  });

  it("no suelta a la mitad de un savepoint y rechaza el de un tramo cerrado", async () => {
    const engine = openManagedPostgres({ connectionString: "postgres://x" });
    await conSesionPorTramos(engine, claims, async ({ db, soltar }) => {
      const v = await runWithSavepointFallback({ session: db, primary: async () => (await soltar(), "hecho"), isRecoverable: () => false, fallback: async () => "no" });
      expect(v).toBe("hecho");
      expect(cuantas(/^commit/)).toBe(0);
      await soltar();
      await expect(db.exec("RELEASE SAVEPOINT viejo")).rejects.toThrow(/tramo ya cerrado/);
    });
  });

  it("al terminar ya no acepta consultas", async () => {
    const engine = openManagedPostgres({ connectionString: "postgres://x" });
    let fuga: { query(sql: string): Promise<unknown> } | undefined;
    await motorPorTramos(engine).withAppSession(claims, async (db) => {
      fuga = db;
      await soltarSesion(db);
    });
    await expect(fuga!.query("select 1")).rejects.toThrow(/ya termino/);
  });
});

describe("conSesionPorTramos: comprobacion al reabrir y nivel de admision", () => {
  it("al reabrir comprueba antes de la primera consulta; si ya no procede, nada mas pasa aunque el trabajo se trague el error", async () => {
    const engine = openManagedPostgres({ connectionString: "postgres://x" });
    let vigente = true;
    const correr = (fn: Parameters<typeof conSesionPorTramos>[2]) => conSesionPorTramos(engine, claims, fn, { alReabrir: async (s) => { await s.query("select vigente"); if (!vigente) throw new Error("ya no es suyo"); } });
    await correr(async ({ db, soltar }) => {
      await db.query("select 1");
      expect(cuantas(/vigente/)).toBe(0); // el primer tramo no se comprueba
      await soltar();
      await db.query("select 2");
      expect(reg.sql.findIndex((x) => /vigente/.test(x))).toBeLessThan(reg.sql.indexOf("select 2"));
    });
    vigente = false;
    reg.sql.length = 0;
    await expect(
      correr(async ({ db, soltar }) => {
        await soltar();
        await db.query("insert 1").catch(() => undefined);
        await db.query("insert 2").catch(() => undefined);
        await expect(soltar()).rejects.toThrow("ya no es suyo"); // tampoco vuelve a llamar al modelo
        return "respuesta";
      }),
    ).rejects.toThrow("ya no es suyo");
    expect(cuantas(/insert/)).toBe(0);
    expect(cuantas(/^rollback;/)).toBe(1);
    expect(reg.activas).toBe(0);
  });

  it("un tramo reabierto ocupa cupo de su nivel, no el de las sesiones hijas", async () => {
    const engine = openManagedPostgres({ connectionString: "postgres://x", poolMax: 3, admissionTimeoutMs: 30 }); // 1 cupo por nivel
    await conSesionPorTramos(engine, claims, async ({ db, soltar }) => {
      await soltar();
      await db.query("select 1"); // tramo reabierto, todavia abierto
      await expect(engine.withAppSession(claims, async () => "hija")).resolves.toBe("hija");
    });
  });
});

describe("withAppSession: una sesion cerrada no consulta la conexion de otro", () => {
  it("un trabajo abandonado recibe SessionClosedError, tambien si la sesion termino con error", async () => {
    const engine = openManagedPostgres({ connectionString: "postgres://x" });
    let fuga: { query(sql: string): Promise<unknown>; exec(sql: string): Promise<void> } | undefined;
    await engine.withAppSession(claims, async (db) => void (fuga = db));
    const antes = reg.sql.length;
    await expect(fuga!.query("select 1")).rejects.toBeInstanceOf(SessionClosedError);
    await engine.withAppSession(claims, async (db) => { fuga = db; throw new Error("x"); }).catch(() => undefined);
    await expect(fuga!.exec("rollback to savepoint a")).rejects.toBeInstanceOf(SessionClosedError);
    expect(reg.sql.slice(antes).some((s) => s.includes("savepoint") || s.endsWith("select 1"))).toBe(false);
  });
});

describe("certificado del servidor", () => {
  it("con el certificado de la autoridad se verifica; uno mal pegado no abre", () => {
    const pem = "-----BEGIN CERTIFICATE-----\nAA\n-----END CERTIFICATE-----";
    openManagedPostgres({ connectionString: "postgres://x", sslCa: pem });
    expect(reg.config.at(-1)).toMatchObject({ ssl: { ca: pem, rejectUnauthorized: true } });
    expect(() => openManagedPostgres({ connectionString: "postgres://x", sslCa: "no-es-pem" })).toThrow(/PEM/);
  });

  it("una base de Supabase se verifica sin configurar nada y la emergencia es explicita", () => {
    const connectionString = "postgres://u:p@aws-0-us-east-1.pooler.supabase.com:6543/postgres";
    openManagedPostgres({ connectionString: `${connectionString}?sslmode=no-verify` });
    expect(reg.config.at(-1)).toMatchObject({ connectionString, ssl: { ca: SUPABASE_ROOT_CAS, rejectUnauthorized: true } });
    openManagedPostgres({ connectionString, sslSinVerificar: true });
    expect(reg.config.at(-1)).toMatchObject({ ssl: { rejectUnauthorized: false } });
  });
});
