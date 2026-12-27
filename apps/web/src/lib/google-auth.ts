// Cliente compartido de "Sign in with Google" — ver el backend
// real en `apps/api/src/routes/auth-google.ts`. Un solo lugar para las 3 piezas que
// cada Login.tsx necesita: saber si el botón debe verse habilitado
// (`verificarGoogleConfigurado`), a dónde redirigir al hacer clic
// (`urlIniciarGoogleLogin`), y qué mensaje humano mostrar por cada `google_error`
// que el callback puede mandar de vuelta (`mensajeGoogleError`) — nunca el código
// crudo al usuario.
export async function verificarGoogleConfigurado(apiBaseUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${apiBaseUrl.replace(/\/$/, "")}/auth/google/status`);
    if (!res.ok) return false;
    const body = (await res.json()) as { configured?: boolean };
    return body.configured === true;
  } catch {
    // Red caída/API no disponible: mismo criterio honesto que el resto de esta
    // función — nunca asumir "configurado" ante la duda.
    return false;
  }
}

export function urlIniciarGoogleLogin(apiBaseUrl: string, vertical: string): string {
  return `${apiBaseUrl.replace(/\/$/, "")}/auth/google/iniciar?vertical=${encodeURIComponent(vertical)}`;
}

const MENSAJES_GOOGLE_ERROR: Record<string, string> = {
  parametros_faltantes: "Google no envió los datos esperados. Vuelve a intentarlo.",
  state_invalido: "Tu sesión de Google inició en otra pestaña o expiró. Vuelve a intentarlo desde aquí.",
  state_expirado: "Tu sesión de Google venció antes de completarse. Vuelve a intentarlo.",
  nonce_invalido: "No pudimos confirmar tu identidad de Google de forma segura. Vuelve a intentarlo.",
  correo_no_verificado: "Tu cuenta de Google no tiene el correo verificado. Verifícalo en Google e inténtalo de nuevo.",
  google_ya_vinculada: "Esa cuenta de Google ya está vinculada a otra cuenta de Atiende.",
  cuenta_no_invitada: "No hay ninguna cuenta de Atiende con ese correo de Google. Pide que te inviten primero.",
  codigo_invalido: "Google rechazó el intento de inicio de sesión. Vuelve a intentarlo.",
  id_token_invalido: "No se pudo verificar tu identidad de Google. Vuelve a intentarlo.",
  error_desconocido: "No se pudo completar el inicio de sesión con Google. Inténtalo de nuevo.",
};

const MENSAJES_GOOGLE_ERROR_EN: Record<string, string> = {
  parametros_faltantes: "Google didn’t send the expected details. Try again.",
  state_invalido: "Your Google sign-in started in another tab or expired. Try again from here.",
  state_expirado: "Your Google sign-in timed out before finishing. Try again.",
  nonce_invalido: "We couldn’t securely confirm your Google identity. Try again.",
  correo_no_verificado: "Your Google account’s email isn’t verified. Verify it with Google and try again.",
  google_ya_vinculada: "That Google account is already linked to another Atiende account.",
  cuenta_no_invitada: "There’s no Atiende account with that Google email. Ask to be invited first.",
  codigo_invalido: "Google rejected the sign-in attempt. Try again.",
  id_token_invalido: "We couldn’t verify your Google identity. Try again.",
  error_desconocido: "We couldn’t sign you in with Google. Try again.",
};

export function mensajeGoogleError(codigo: string, en = false): string {
  if (en) return MENSAJES_GOOGLE_ERROR_EN[codigo] ?? MENSAJES_GOOGLE_ERROR_EN.error_desconocido!;
  return MENSAJES_GOOGLE_ERROR[codigo] ?? MENSAJES_GOOGLE_ERROR.error_desconocido!;
}

/** Por qué no salió el enlace, sin códigos ni textos del navegador. */
function mensajeDeEnvio(status: number, en: boolean): string {
  if (status === 429) return en ? "You asked for several links in a row. Wait a moment and try again." : "Pediste varios enlaces seguidos. Espera un momento e intenta de nuevo.";
  if (status === 400 || status === 422) return en ? "Check that your email is spelled correctly." : "Revisa que tu correo esté bien escrito.";
  return en ? "We couldn’t send the link. Try again in a few minutes." : "No pudimos enviar el enlace. Intenta de nuevo en unos minutos.";
}

// "Continuar con correo" sin contraseña — backend real en
// `apps/api/src/routes/auth-magic-link.ts`. `iniciarMagicLink` SIEMPRE resuelve
// `{ok:true}` si el request llegó (anti-enumeración: el backend responde el
// mismo 200 exista o no ese correo) — el único caso de error real que expone es
// "no se pudo contactar al servidor", nunca "ese correo no existe".
export async function iniciarMagicLink(apiBaseUrl: string, email: string, vertical: string, en = false): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${apiBaseUrl.replace(/\/$/, "")}/auth/magic-link/iniciar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, vertical }),
    });
    return { ok: res.ok, error: res.ok ? undefined : mensajeDeEnvio(res.status, en) };
  } catch {
    return { ok: false, error: en ? "There’s no connection. Check your internet and try again." : "No hay conexión. Revisa tu internet e intenta de nuevo." };
  }
}

const MENSAJES_MAGIC_LINK_ERROR: Record<string, string> = {
  invalido: "El enlace no es válido. Vuelve a intentarlo desde aquí.",
  invalido_o_expirado: "Ese enlace ya se usó o venció (duran 15 minutos). Pide uno nuevo.",
};

const MENSAJES_MAGIC_LINK_ERROR_EN: Record<string, string> = {
  invalido: "The link isn’t valid. Try again from here.",
  invalido_o_expirado: "That link was already used or has expired (they last 15 minutes). Request a new one.",
};

export function mensajeMagicLinkError(codigo: string, en = false): string {
  if (en) return MENSAJES_MAGIC_LINK_ERROR_EN[codigo] ?? "We couldn’t sign you in. Try again.";
  return MENSAJES_MAGIC_LINK_ERROR[codigo] ?? "No se pudo completar el inicio de sesión. Vuelve a intentarlo.";
}
