// Extiende @atiende/core-auth::Errors con los códigos que este app necesita y que
// core-auth deliberadamente no conoce (negocio, no auth) — ver comentario de
// core-auth/src/errors.ts: "los errores de negocio de cada vertical siguen viviendo
// en apps/api, no en core-auth".
import { ApiError } from "@atiende/core-auth";

export const Errors = {
  unauthorized: (message = "Credenciales inválidas o token ausente/expirado.") => new ApiError(401, "unauthorized", message),
  forbidden: (message = "No tienes permiso para realizar esta acción.") => new ApiError(403, "forbidden", message),
  validation: (message: string) => new ApiError(400, "validation_error", message),
  notFound: (message = "No encontrado.") => new ApiError(404, "not_found", message),
  conflict: (message: string) => new ApiError(409, "conflict", message),
  tooManyRequests: (message = "Demasiadas solicitudes.") => new ApiError(429, "too_many_requests", message, { "Retry-After": "60" }),
  /** Bloqueo temporal por intentos de login fallidos (`LoginLockout`). Mismo codigo y mensaje que el rate
   *  limit de login: quien llama no distingue "cuenta existente" de "cuenta inexistente" ni "bloqueo" de "tope". */
  loginLocked: (retryAfterMs: number) =>
    new ApiError(429, "too_many_requests", "Demasiados intentos de inicio de sesión. Intenta de nuevo en unos minutos.", {
      "Retry-After": String(Math.max(1, Math.ceil(retryAfterMs / 1000))),
    }),
  /** La cuenta recibió demasiadas contraseñas malas desde lugares distintos: se pausa SOLO la contraseña; el enlace por correo y Google siguen. */
  loginConContrasenaPausado: (retryAfterMs: number) =>
    new ApiError(429, "too_many_requests", "Por seguridad, la entrada con contraseña está en pausa unos minutos. Entra con el enlace por correo o intenta más tarde.", {
      "Retry-After": String(Math.max(1, Math.ceil(retryAfterMs / 1000))),
    }),
  payloadTooLarge: (message = "Payload demasiado grande.") => new ApiError(413, "payload_too_large", message),
  serviceUnavailable: (message = "Servicio no configurado.") => new ApiError(503, "service_unavailable", message),
  // ---- segundo factor / step-up / contrasena (L-01, L-02) ----
  // 422/403/429/503 a proposito, NUNCA 401: el cliente trata 401 como "sesion vencida" y
  // cerraria la sesion del usuario por escribir mal un codigo.
  secondFactorInvalid: () => new ApiError(422, "second_factor_invalid", "El código es incorrecto o ya se usó."),
  secondFactorLocked: (hasta: string) =>
    new ApiError(429, "second_factor_locked", `Demasiados intentos fallidos. La verificación en dos pasos está bloqueada hasta ${hasta}.`, { "Retry-After": "900" }),
  /** El reto de inicio de sesión venció, ya se usó o agotó sus intentos: hay que volver a empezar. */
  retoAccesoVencido: () => new ApiError(410, "second_factor_challenge_expired", "Se acabó el tiempo o los intentos para escribir el código. Vuelve a iniciar sesión."),
  stepUpEnrollmentRequired: () =>
    new ApiError(403, "step_up_enrollment_required", "Esta acción exige verificación en dos pasos y todavía no la activaste. Actívala en Seguridad de tu cuenta y vuelve a intentar."),
  twoFactorUnavailable: () =>
    new ApiError(503, "two_factor_unavailable", "La verificación en dos pasos todavía no está disponible en este ambiente (migración pendiente)."),
  currentPasswordInvalid: () => new ApiError(422, "current_password_invalid", "La contraseña actual no es correcta."),
  // ---- staff invite (Fase 10 — alta/gestión de cuentas de staff, genérico de core,
  // hoy solo expuesto vía las rutas de restaurantes, ver diseño en
  // packages/db/migrations/0002_staff_invite_schema.sql) ----
  staffInviteTokenInvalido: () =>
    new ApiError(400, "staff_invite_token_invalido", "La invitación es inválida, ya fue usada/revocada, o expiró. Pide que te reenvíen la invitación."),
  staffInviteRequiereSesion: () =>
    new ApiError(409, "staff_invite_requiere_sesion", "Ese correo ya tiene una cuenta. Inicia sesión con ella y vuelve a abrir la invitación para aceptarla."),
  staffInviteOtraCuenta: (correo: string) =>
    new ApiError(403, "staff_invite_otra_cuenta", `Esta invitación es para ${correo}. Cierra tu sesión y entra con esa cuenta para aceptarla.`),
  staffInviteYaMiembro: () => new ApiError(409, "staff_invite_ya_miembro", "Ya eres parte de este equipo. Tu acceso no cambió."),
  staffInviteFueraDeAlcance: () =>
    new ApiError(403, "staff_invite_fuera_de_alcance", "Tu acceso está limitado a algunas sucursales: solo puedes gestionar al personal de esas sucursales."),
  staffInviteRolInsuficiente: () =>
    new ApiError(403, "staff_invite_rol_insuficiente", "No puedes invitar a un rol con más alcance que el tuyo."),
  // Hallazgo de auditoría (rubro 15, roles/permisos, severidad MEDIA, "solo
  // restaurantes permite gestionar roles desde el producto") — mismo umbral/mismo
  // código HTTP que `staffInviteRolInsuficiente`, mensaje propio para no confundir
  // "invitar" con "editar el rol de alguien ya aceptado" en la UI.
  staffRoleChangeRolInsuficiente: () =>
    new ApiError(403, "staff_role_change_rol_insuficiente", "No puedes cambiar el rol de alguien con más alcance que el tuyo, ni asignar un rol por encima del tuyo."),
  // FASE 3 (producto, restaurantes) — dar de baja a un staff YA ACEPTADO (ver
  // packages/db/migrations/0024_remove_membership.sql). Mismo umbral/mismo código
  // HTTP que `staffRoleChangeRolInsuficiente`, mensaje propio.
  staffRemovalRolInsuficiente: () =>
    new ApiError(403, "staff_removal_rol_insuficiente", "No puedes dar de baja a alguien con más alcance que el tuyo."),
  staffRemovalAutoBaja: () => new ApiError(400, "staff_removal_auto_baja", "No puedes darte de baja a ti mismo."),
  staffRemovalSinOwner: () =>
    new ApiError(400, "staff_removal_sin_owner", "No puedes dejar la organización sin ningún owner."),
};
