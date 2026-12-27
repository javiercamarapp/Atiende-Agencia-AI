// El correo de invitación sale con el remitente de Atiende hacia quien sea: los nombres que puso quien invita no pueden volverse un enlace ni HTML.
import { describe, expect, it } from "vitest";
import { correoInvitacionStaff } from "../src/emails/staff-invite-template.ts";

const base = { email: "nueva@example.com", verticalRole: "staff", acceptUrl: "https://app.useatiende.ai/aceptar-invitacion?token=x", expiresAtTexto: "3 de enero de 2027" } as const;

describe("correo de invitación", () => {
  it("dice el restaurante y las sucursales, escapados", () => {
    const c = correoInvitacionStaff({ ...base, restaurante: "Tacos <b>S.A.</b> de C.V.", sucursales: ["Centro", "Norte"] });
    expect(c.asunto).toContain("Tacos");
    expect(c.html).not.toContain("<b>S.A.");
    expect(c.html).toContain("Centro, Norte");
  });

  it("un nombre que el lector del correo volvería enlace se omite del asunto, del html y del texto", () => {
    for (const malo of ["Gana en premio.example ya", "premio.example/ya", "soporte@example"]) {
      const c = correoInvitacionStaff({ ...base, restaurante: malo, sucursales: [malo, "Centro"] });
      expect(c.asunto).toBe("Te invitaron a unirte a atiende · Equipo");
      expect(c.html + c.texto).not.toContain(malo);
      expect(c.texto).toContain("Sucursal: Centro");
    }
  });
});
