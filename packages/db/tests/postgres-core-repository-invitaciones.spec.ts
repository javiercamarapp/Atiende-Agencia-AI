// PostgresCoreRepository, lado de quien acepta: consultar nunca deja nada escrito y aceptar no actúa sobre una cuenta que nadie demostró.
// El comportamiento de las funciones SQL se verifica contra Postgres real en scripts/verify-invitaciones-autoridad/.
import { describe, expect, it } from "vitest";
import type { TenantDbSession } from "@atiende/core-tenancy";
import { PostgresCoreRepository, StaffInviteCuentaError, StaffInviteInvalidError, StaffInviteYaMiembroError } from "../src/index.ts";

const ORG = "org-1";
const FILA = { staff_id: "cuenta-1", email: "ana@ejemplo.test", organization_id: ORG, vertical: "restaurantes", platform_role: "admin", vertical_role: "admin", property_ids: null };
const MEMBRESIA = { organization_id: ORG, slug: "s", name: "Los Taquitos", vertical: "restaurantes", platform_role: "admin", vertical_role: "admin", property_ids: null };

/** Mini base: `aceptar` escribe (cuenta y membresía) y ROLLBACK TO lo deshace, como la función SQL dentro de un savepoint. */
class Base implements TenantDbSession {
  readonly pasos: string[] = [];
  sinTransaccion = false;
  invitacionValida = true;
  private punto: { cuenta: string | null; miembro: boolean } | null = null;
  constructor(public cuenta: string | null, public miembro: boolean, public archivada = false) {}

  async query<T>(sql: string, params: unknown[] = []): Promise<{ rows: T[] }> {
    const filas = (() => {
      if (sql.includes("accept_staff_invite")) {
        this.pasos.push("aceptar");
        if (!this.invitacionValida) throw Object.assign(new Error("invitación inválida"), { code: "P0001" });
        this.cuenta ??= String(params[2]);
        this.miembro = true;
        return [FILA];
      }
      if (sql.includes("find_memberships_by_user_id")) return this.miembro && !this.archivada ? [MEMBRESIA] : [];
      if (sql.includes("find_staff_by_id")) return this.cuenta === null ? [] : [{ id: params[0], email: FILA.email, full_name: "Ana", password_hash: this.cuenta, created_via: "seed", email_verified_at: null, sessions_revoked_at: null }];
      if (sql.includes("pg_advisory_xact_lock")) return (this.pasos.push("candado"), [{}]);
      throw new Error(`consulta inesperada: ${sql}`);
    })();
    return { rows: filas as T[] };
  }

  async exec(sql: string): Promise<void> {
    if (sql.startsWith("savepoint")) {
      if (this.sinTransaccion) throw Object.assign(new Error("no hay transacción"), { code: "25P01" });
      this.punto = { cuenta: this.cuenta, miembro: this.miembro };
    } else if (sql.startsWith("rollback to")) {
      this.pasos.push("deshacer");
      Object.assign(this, this.punto);
    }
  }
}

describe("consultarInvitacionPendiente", () => {
  it("correo sin cuenta: lo dice y deja la base como estaba", async () => {
    const db = new Base(null, false);
    expect(await new PostgresCoreRepository(db).consultarInvitacionPendiente("h")).toEqual({ email: FILA.email, organizationId: ORG, organizationName: "Los Taquitos", verticalRole: "admin", propertyIds: null, cuentaId: null, yaMiembro: false });
    expect(db).toMatchObject({ cuenta: null, miembro: false, pasos: ["aceptar", "deshacer"] });
  });

  it("correo con cuenta, y si ya era miembro ANTES de la invitación", async () => {
    expect(await new PostgresCoreRepository(new Base("hash-suyo", false)).consultarInvitacionPendiente("h")).toMatchObject({ cuentaId: "cuenta-1", yaMiembro: false });
    expect(await new PostgresCoreRepository(new Base("hash-suyo", true)).consultarInvitacionPendiente("h")).toMatchObject({ cuentaId: "cuenta-1", yaMiembro: true });
  });

  it("inválida o de una organización archivada: null, y también se deshace", async () => {
    const invalida = new Base(null, false);
    invalida.invitacionValida = false;
    expect(await new PostgresCoreRepository(invalida).consultarInvitacionPendiente("h")).toBeNull();
    expect(invalida.pasos).toEqual(["aceptar", "deshacer"]);
    const archivada = new Base(null, false, true);
    expect(await new PostgresCoreRepository(archivada).consultarInvitacionPendiente("h")).toBeNull();
    expect(archivada.cuenta).toBeNull();
  });

  it("sin transacción abierta no se ensaya nada", async () => {
    const db = new Base(null, false);
    db.sinTransaccion = true;
    await expect(new PostgresCoreRepository(db).consultarInvitacionPendiente("h")).rejects.toMatchObject({ code: "25P01" });
    expect(db.pasos).toEqual([]);
  });
});

describe("acceptStaffInvite", () => {
  const aceptar = (db: Base, cuentaId: string | null) => new PostgresCoreRepository(db).acceptStaffInvite({ tokenHash: "h", fullName: "Ana", passwordHash: "hash-nuevo", cuentaId });

  it("cuenta nueva: solo si ESTA llamada la creó", async () => {
    await expect(aceptar(new Base(null, false), null)).resolves.toMatchObject({ staffId: "cuenta-1" });
    await expect(aceptar(new Base("hash-suyo", false), null)).rejects.toBeInstanceOf(StaffInviteCuentaError);
  });

  it("cuenta existente: solo la que se demostró, y nunca encima de su membresía", async () => {
    const db = new Base("hash-suyo", false);
    await expect(aceptar(db, "cuenta-1")).resolves.toMatchObject({ staffId: "cuenta-1" });
    expect(db.pasos).toEqual(["candado", "aceptar"]);
    await expect(aceptar(new Base("hash-suyo", false), "cuenta-2")).rejects.toBeInstanceOf(StaffInviteCuentaError);
    await expect(aceptar(new Base("hash-suyo", true), "cuenta-1")).rejects.toBeInstanceOf(StaffInviteYaMiembroError);
  });

  it("invitación inválida: el mismo error de siempre", async () => {
    const db = new Base(null, false);
    db.invitacionValida = false;
    await expect(aceptar(db, null)).rejects.toBeInstanceOf(StaffInviteInvalidError);
  });
});
