// Plantilla de correo de invitación de staff, construida sobre el marco de layout.ts. El enlace lleva el token de un solo uso y este correo es la única
// vía por la que viaja: quien invita no lo ve (apps/api/src/routes/verticals/restaurantes/admin-staff.ts).
//
// El correo electrónico del invitado (`c.email`, ver CreateInviteBody de esa
// ruta) ya pasó por `EMAIL_RE` ahí mismo antes de llegar aquí — nunca se
// revalida dos veces.
import { COLOR_ETIQUETA, componerCorreo, escapeHtml } from "./layout.ts";
import type { CorreoListo } from "./layout.ts";

export type StaffInviteVerticalRole = "owner" | "admin" | "staff" | "repartidor";

const ROLE_LABEL: Record<StaffInviteVerticalRole, string> = {
  owner: "Dueño",
  admin: "Administrador",
  staff: "Equipo",
  repartidor: "Repartidor",
};

export interface StaffInviteCorreo {
  readonly email: string;
  readonly verticalRole: StaffInviteVerticalRole;
  /** URL completa ya armada por el caller (`${appBaseUrl}/aceptar-invitacion?token=...`)
   * — esta plantilla nunca construye URLs, solo las embebe como botón + texto plano
   * de respaldo (mismo criterio "nunca inventar una ruta" que el resto del dominio). */
  readonly acceptUrl: string;
  /** Ya formateada en el huso del servidor — una invitación de 7 días (ver
   * STAFF_INVITE_TTL_MS) no necesita precisión de timezone del negocio. */
  readonly expiresAtTexto: string;
}

export type Correo = CorreoListo;

export function correoInvitacionStaff(c: StaffInviteCorreo): Correo {
  const rol = ROLE_LABEL[c.verticalRole];
  return componerCorreo(`Te invitaron a unirte a atiende · ${rol}`, {
    titulo: "Te invitaron al equipo",
    preheader: `Activa tu cuenta antes del ${c.expiresAtTexto}.`,
    imagen: "bienvenida",
    etiqueta: { texto: "Invitación", color: COLOR_ETIQUETA.azul },
    parrafosHtml: [`Te invitaron al panel del restaurante en <strong>atiende</strong> con el rol <strong>${escapeHtml(rol)}</strong>. Activa tu cuenta para entrar; si ya tienes una con este correo, entra con ella y acepta.`],
    boton: { texto: "Aceptar la invitación", url: c.acceptUrl },
    enlaceVisible: true,
    tabla: { filas: [{ etiqueta: "Cuenta", valor: c.email }, { etiqueta: "Rol", valor: rol }, { etiqueta: "El enlace vence el", valor: c.expiresAtTexto }] },
    nota: "<strong>¿No esperabas esta invitación?</strong> Ignora este correo: el enlace deja de funcionar cuando vence.",
    piePorQueLlego: `Recibes este correo porque te invitaron a colaborar en atiende con la dirección ${c.email}.`,
  });
}
