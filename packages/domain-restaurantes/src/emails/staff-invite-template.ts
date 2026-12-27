// Plantilla de correo de invitación de staff, construida sobre el marco de layout.ts. El enlace lleva el token de un solo uso y este correo es la única
// vía por la que viaja: quien invita no lo ve (apps/api/src/routes/verticals/restaurantes/admin-staff.ts).
//
// El correo electrónico del invitado (`c.email`, ver CreateInviteBody de esa
// ruta) ya pasó por `EMAIL_RE` ahí mismo antes de llegar aquí — nunca se
// revalida dos veces.
import { componerCorreo, escapeHtml, pareceEnlace } from "./layout.ts";
import type { CorreoListo } from "./layout.ts";

export type StaffInviteVerticalRole = "owner" | "admin" | "staff" | "repartidor";

const ROLE_LABEL: Record<StaffInviteVerticalRole, string> = {
  owner: "Dueño",
  admin: "Administrador",
  staff: "Equipo",
  repartidor: "Repartidor",
};

/** Qué podrá hacer, en palabras. Igual que la pantalla de aceptar (`cuenta.invitacion.puede.*`). */
const PODRAS: Record<StaffInviteVerticalRole, string> = {
  owner: "Podrás ver las ventas, cambiar el menú y los ajustes, y decidir quién entra.",
  admin: "Podrás ver las ventas, cambiar el menú y los horarios, e invitar a tu equipo.",
  staff: "Podrás tomar pedidos, moverlos en la cocina y contestar conversaciones.",
  repartidor: "Podrás ver los pedidos que te asignen, abrir la ruta y marcar la entrega.",
};
const IMAGEN = { owner: "correo-equipo", admin: "correo-equipo", staff: "correo-mostrador", repartidor: "correo-reparto" } as const;

export interface StaffInviteCorreo {
  readonly email: string;
  /** Nombre del restaurante que invita. Ausente = no se pudo leer; el correo lo omite en vez de inventarlo. */
  readonly restaurante?: string | null;
  /** Sucursales a las que tendrá acceso; vacío o ausente = no se dice. */
  readonly sucursales?: readonly string[];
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
  // Cualquiera puede abrir una cuenta, ponerle nombre e invitar a quien sea: un nombre que el lector del correo volvería enlace se omite.
  const restaurante = c.restaurante && !pareceEnlace(c.restaurante) ? c.restaurante : null;
  const donde = restaurante ? escapeHtml(restaurante) : null;
  const sucursales = (c.sucursales ?? []).filter((s) => !pareceEnlace(s));
  return componerCorreo(restaurante ? `Te invitaron a ${restaurante} · ${rol}` : `Te invitaron a unirte a atiende · ${rol}`, {
    titulo: restaurante ? `Te invitaron a ${restaurante}` : "Te invitaron al equipo",
    preheader: `Activa tu cuenta antes del ${c.expiresAtTexto}.`,
    imagen: IMAGEN[c.verticalRole],
    parrafosHtml: [`Te invitaron ${donde ? `al panel de <strong>${donde}</strong>` : "al panel del restaurante"} en atiende con el rol <strong>${escapeHtml(rol)}</strong>. ${PODRAS[c.verticalRole]}`, "Activa tu cuenta para entrar; si ya tienes una con este correo, entra con ella y acepta."],
    boton: { texto: "Aceptar la invitación", url: c.acceptUrl },
    enlaceVisible: true,
    tabla: {
      filas: [
        ...(sucursales.length > 0 ? [{ etiqueta: sucursales.length === 1 ? "Sucursal" : "Sucursales", valor: sucursales.join(", ") }] : []),
        { etiqueta: "Rol", valor: rol },
        { etiqueta: "Cuenta", valor: c.email },
        { etiqueta: "El enlace vence el", valor: c.expiresAtTexto },
      ],
    },
    nota: "<strong>¿No esperabas esta invitación?</strong> Ignora este correo: el enlace deja de funcionar cuando vence.",
    piePorQueLlego: `Recibes este correo porque te invitaron a colaborar en atiende con la dirección ${c.email}.`,
  });
}
