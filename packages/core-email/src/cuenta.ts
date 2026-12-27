// Correos de la cuenta de staff: acceso, contrasena, verificacion y registro. Solo arman el correo: los tokens, su vigencia y su canje viven
// en apps/api/src/routes (la vigencia SIEMPRE llega en milisegundos desde la constante que fija el token; aqui nunca se escribe a mano).
import { COLOR_ETIQUETA, componerCorreo, escapeHtml } from "./layout.ts";
import type { CorreoListo, FilaPlantilla } from "./layout.ts";

/** Quien pidio el enlace, para que la persona reconozca su propia solicitud. */
export interface SolicitudAcceso {
  readonly fecha: Date;
  readonly userAgent?: string | null;
}

export function textoVigencia(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 60) return min === 1 ? "1 minuto" : `${min} minutos`;
  const horas = Math.round(min / 60);
  if (horas < 48) return horas === 1 ? "1 hora" : `${horas} horas`;
  return `${Math.round(horas / 24)} días`;
}

/** Navegador y sistema en un vocabulario CERRADO: el User-Agent lo escribe quien hace la solicitud y su texto nunca entra al correo. */
export function describirDispositivo(userAgent: string | null | undefined): string | null {
  const ua = userAgent ?? "";
  const navegador = /Edg(e|A|iOS)?\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\/|FxiOS\//.test(ua) ? "Firefox" : /Chrome\/|CriOS\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  const sistema = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : null;
  if (navegador && sistema) return `${navegador} en ${sistema}`;
  return navegador ?? sistema;
}

function filasFecha(etiqueta: string, s: SolicitudAcceso, conDispositivo: boolean): FilaPlantilla[] {
  const fecha = new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(s.fecha);
  const dispositivo = conDispositivo ? describirDispositivo(s.userAgent) : null;
  return [{ etiqueta, valor: `${fecha} h (centro de México)` }, ...(dispositivo ? [{ etiqueta: "Dispositivo", valor: dispositivo }] : [])];
}

const filasSolicitud = (s: SolicitudAcceso): FilaPlantilla[] => filasFecha("Solicitado", s, true);

export function correoEnlaceAcceso(c: { readonly nombre: string; readonly para: string; readonly url: string; readonly vigenciaMs: number; readonly solicitud: SolicitudAcceso }): CorreoListo {
  const vigencia = textoVigencia(c.vigenciaMs);
  return componerCorreo(`Tu enlace para entrar a ${c.nombre}`, {
    titulo: "Entra a tu panel",
    preheader: `Vence en ${vigencia} y funciona una sola vez.`,
    imagen: "acceso",
    etiqueta: { texto: "Acceso sin contraseña", color: COLOR_ETIQUETA.azul },
    parrafosHtml: [`Pediste entrar a <strong>${escapeHtml(c.nombre)}</strong>. El enlace vence en <strong>${vigencia}</strong> y funciona una sola vez.`],
    boton: { texto: "Entrar a mi panel", url: c.url },
    enlaceVisible: true,
    tabla: { filas: [{ etiqueta: "Cuenta", valor: c.para }, ...filasSolicitud(c.solicitud)] },
    nota: "<strong>¿No fuiste tú?</strong> Ignora este correo y no compartas el enlace: sin él, nadie entra a tu cuenta.",
    piePorQueLlego: `Recibes este correo porque se pidió un enlace de acceso para ${c.para}.`,
  });
}

export function correoRestablecerContrasena(c: { readonly nombre: string; readonly para: string; readonly url: string; readonly vigenciaMs: number; readonly solicitud: SolicitudAcceso }): CorreoListo {
  const vigencia = textoVigencia(c.vigenciaMs);
  return componerCorreo(`Restablece tu contraseña de ${c.nombre}`, {
    titulo: "Restablece tu contraseña",
    preheader: `El enlace vence en ${vigencia} y funciona una sola vez.`,
    imagen: "seguridad",
    etiqueta: { texto: "Seguridad de la cuenta", color: COLOR_ETIQUETA.azul },
    parrafosHtml: [`Pediste una contraseña nueva para <strong>${escapeHtml(c.nombre)}</strong>. El enlace vence en <strong>${vigencia}</strong> y funciona una sola vez.`],
    boton: { texto: "Elegir contraseña nueva", url: c.url },
    enlaceVisible: true,
    tabla: { filas: [{ etiqueta: "Cuenta", valor: c.para }, ...filasSolicitud(c.solicitud)] },
    nota: "<strong>¿No fuiste tú?</strong> Ignora este correo: tu contraseña no cambia si no usas el enlace. Al cambiarla se cierran todas tus sesiones.",
    piePorQueLlego: `Recibes este correo porque se pidió restablecer la contraseña de ${c.para}.`,
  });
}

export function correoVerificacion(c: { readonly nombre: string; readonly para: string; readonly url: string; readonly vigenciaMs: number }): CorreoListo {
  const vigencia = textoVigencia(c.vigenciaMs);
  return componerCorreo(`Confirma tu correo en ${c.nombre}`, {
    titulo: "Confirma tu correo",
    preheader: `El enlace vence en ${vigencia} y funciona una sola vez.`,
    imagen: "seguridad",
    etiqueta: { texto: "Verificación de correo", color: COLOR_ETIQUETA.azul },
    parrafosHtml: [`Confirma que <strong>${escapeHtml(c.para)}</strong> es tu correo en <strong>${escapeHtml(c.nombre)}</strong>. El enlace vence en <strong>${vigencia}</strong> y funciona una sola vez.`],
    boton: { texto: "Confirmar mi correo", url: c.url },
    enlaceVisible: true,
    nota: "<strong>¿No reconoces esta cuenta?</strong> Ignora este correo: la dirección no se confirma sin tu clic.",
    piePorQueLlego: `Recibes este correo porque se pidió verificar ${c.para} en ${c.nombre}.`,
  });
}

export function correoEnlaceRegistro(c: { readonly para: string; readonly nombreNegocio: string; readonly url: string; readonly vigenciaMs: number }): CorreoListo {
  const vigencia = textoVigencia(c.vigenciaMs);
  return componerCorreo("Confirma tu correo para crear tu restaurante en atiende", {
    titulo: "Crea tu restaurante",
    preheader: `Confirma tu correo: el enlace vence en ${vigencia}.`,
    imagen: "bienvenida",
    etiqueta: { texto: "Bienvenida", color: COLOR_ETIQUETA.azul },
    parrafosHtml: [`Confirma tu correo para crear <strong>${escapeHtml(c.nombreNegocio)}</strong> en atiende. Empiezas con 14 días de prueba.`, `El enlace vence en <strong>${vigencia}</strong> y funciona una sola vez.`],
    boton: { texto: "Crear mi restaurante", url: c.url },
    enlaceVisible: true,
    nota: "<strong>¿No pediste este registro?</strong> Ignora este correo: no se crea nada sin tu clic.",
    piePorQueLlego: `Recibes este correo porque se pidió registrar un restaurante en atiende con la dirección ${c.para}.`,
  });
}

export function correoYaTienesCuenta(c: { readonly para: string; readonly url: string }): CorreoListo {
  return componerCorreo("Ya tienes una cuenta en atiende", {
    titulo: "Ya tienes una cuenta",
    preheader: "Entra con tu correo o con Google.",
    imagen: "acceso",
    etiqueta: { texto: "Registro", color: COLOR_ETIQUETA.azul },
    parrafosHtml: ["Se pidió registrar un restaurante con este correo, pero ya tienes una cuenta. Entra con tu correo o con Google."],
    boton: { texto: "Iniciar sesión", url: c.url },
    enlaceVisible: true,
    nota: "<strong>¿No fuiste tú?</strong> Ignora este correo: tu cuenta no cambió.",
    piePorQueLlego: `Recibes este correo porque se intentó registrar la dirección ${c.para} en atiende.`,
  });
}

export type CambioDeCuenta = "contrasena" | "dos_pasos_activada" | "dos_pasos_desactivada" | "google_vinculada";

const CAMBIO: Readonly<Record<CambioDeCuenta, { readonly asunto: string; readonly texto: string; readonly siNo: string }>> = {
  contrasena: {
    asunto: "Tu contraseña cambió",
    texto: "La contraseña de tu cuenta cambió y se cerraron las sesiones que estaban abiertas en otros dispositivos.",
    siNo: "Pide un enlace de acceso a este correo, entra y, en Seguridad de tu cuenta, restablece la contraseña. Eso cierra la sesión de cualquier otra persona.",
  },
  dos_pasos_activada: {
    asunto: "Activaste la verificación en dos pasos",
    texto: "Desde ahora, además de tu contraseña, se pide un código de tu app de autenticación. Guarda tus códigos de respaldo en un lugar seguro.",
    siNo: "Alguien más entró a tu cuenta. Cambia tu contraseña y escribe a quien administra tu restaurante para recuperar el acceso.",
  },
  dos_pasos_desactivada: {
    asunto: "Desactivaste la verificación en dos pasos",
    texto: "Tu cuenta ya no pide el código de tu app de autenticación al entrar. Puedes volver a activarla en Seguridad de tu cuenta.",
    siNo: "Entra a tu cuenta, cambia tu contraseña y vuelve a activar la verificación en dos pasos en Seguridad.",
  },
  google_vinculada: {
    asunto: "Vinculaste una cuenta de Google",
    texto: "Desde ahora también puedes entrar a tu cuenta con Google. Puedes quitar el vínculo cuando quieras en Seguridad de tu cuenta.",
    siNo: "Entra a tu cuenta, quita ese vínculo de Google en Seguridad y cambia tu contraseña.",
  },
};

/** Aviso de seguridad DESPUES de un cambio: no lleva enlaces de un solo uso, solo el de entrar. `porOtro`: la quito otra persona de administracion. `consola`: el factor es el de la consola de plataforma. */
export function correoCambioDeCuenta(c: { readonly cambio: CambioDeCuenta; readonly para: string; readonly urlEntrar: string; readonly solicitud: SolicitudAcceso; readonly porOtro?: boolean; readonly consola?: boolean }): CorreoListo {
  const k = CAMBIO[c.cambio];
  const asunto = c.porOtro ? "Se desactivó tu verificación en dos pasos" : k.asunto;
  return componerCorreo(asunto, {
    titulo: asunto,
    preheader: "Si no fuiste tú, protege tu cuenta ahora.",
    imagen: "seguridad",
    etiqueta: { texto: "Seguridad de la cuenta", color: COLOR_ETIQUETA.azul },
    parrafosHtml: [c.porOtro ? "Otra persona de administración restableció tu verificación en dos pasos. Vuelve a activarla en Seguridad de tu cuenta." : c.consola && c.cambio === "dos_pasos_activada" ? "Desde ahora, las acciones sensibles de la consola piden un código de tu app de autenticación." : k.texto],
    tabla: { filas: [{ etiqueta: "Cuenta", valor: c.para }, ...filasFecha("Fecha", c.solicitud, c.porOtro !== true)] },
    boton: { texto: "Entrar a mi cuenta", url: c.urlEntrar },
    nota: `<strong>${c.porOtro ? "¿No lo pediste?" : "¿No fuiste tú?"}</strong> ${c.porOtro ? "Escribe a administración de atiende y cambia tu contraseña." : k.siNo}`,
    piePorQueLlego: `Recibes este correo porque cambió la seguridad de la cuenta ${c.para}.`,
  });
}
