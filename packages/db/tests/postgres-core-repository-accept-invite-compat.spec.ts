// `PostgresCoreRepository.acceptStaffInvite` informa si la aceptación creó la cuenta (`userCreated`).
//   - Base CON la migración 0110: la función SQL trae `user_created` y se usa tal cual.
//   - Base SIN migrar: la función anterior no trae esa columna; el repositorio decide de forma conservadora comparando
//     la contraseña guardada con el hash recién enviado (solo coincide si la fila nació en esta llamada). Nunca un 500.
import { describe, expect, it } from "vitest";
import { PostgresCoreRepository } from "../src/postgres-core-repository.ts";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";

const STAFF_ID = "00000000-0000-0000-0000-0000000000c1";
const ORG_ID = "00000000-0000-0000-0000-0000000000a1";
const ENTRADA = { tokenHash: "h".repeat(64), fullName: "Persona", passwordHash: "scrypt$sal-nueva$hash-del-formulario" };
const filaBase = { staff_id: STAFF_ID, email: "persona@example.com", organization_id: ORG_ID, vertical: "restaurantes", platform_role: "member", vertical_role: "staff", property_ids: null };
const cuenta = (password_hash: string | null) => ({ id: STAFF_ID, email: "persona@example.com", full_name: "Persona", password_hash, created_via: "invite", email_verified_at: "2026-01-01T00:00:00Z", sessions_revoked_at: null });

describe("PostgresCoreRepository.acceptStaffInvite — userCreated", () => {
  it.each([true, false])("base migrada: respeta user_created = %s sin consultas extra", async (valor) => {
    const session = new AbortAwareFakeSession([{ match: /core\.accept_staff_invite/, respond: () => [{ ...filaBase, user_created: valor }] }]);
    const r = await new PostgresCoreRepository(session).acceptStaffInvite(ENTRADA);
    expect(r.userCreated).toBe(valor);
    expect(session.calls.some((q) => q.includes("find_staff_by_id"))).toBe(false);
  });

  it("base sin migrar, cuenta recién creada (la contraseña guardada es la enviada): userCreated = true", async () => {
    const session = new AbortAwareFakeSession([
      { match: /core\.accept_staff_invite/, respond: () => [filaBase] },
      { match: /core\.find_staff_by_id/, respond: () => [cuenta(ENTRADA.passwordHash)] },
    ]);
    expect((await new PostgresCoreRepository(session).acceptStaffInvite(ENTRADA)).userCreated).toBe(true);
  });

  it.each([
    ["conserva su propia contraseña", "scrypt$otra-sal$hash-propio"],
    ["no tiene contraseña (cuenta de Google)", null],
  ])("base sin migrar, cuenta que ya existía y %s: userCreated = false", async (_caso, hashGuardado) => {
    const session = new AbortAwareFakeSession([
      { match: /core\.accept_staff_invite/, respond: () => [filaBase] },
      { match: /core\.find_staff_by_id/, respond: () => [cuenta(hashGuardado)] },
    ]);
    expect((await new PostgresCoreRepository(session).acceptStaffInvite(ENTRADA)).userCreated).toBe(false);
  });
});
