// Inicio de sesión: formulario a la izquierda y, en escritorio, el panel azul a la derecha. Solo Google (si el entorno lo tiene) y enlace por
// correo, sin contraseña (decisión del dueño, 6-nov): quien hoy tiene contraseña entra igual con el enlace a su mismo correo. El enlace solo se
// envía a cuentas existentes, nunca crea una, y reenviarlo espera 60 s. El texto por vertical vive en login-copia.ts.
import { useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { BarChart3, Mail, MessageCircle, Truck } from "lucide-react";
import { AtiendeMark, AtiendeWordmark, FormField, GoogleIcon, Input, cn, leerIdioma, useI18n } from "@atiende/ui";
import { iniciarMagicLink, mensajeGoogleError, mensajeMagicLinkError, urlIniciarGoogleLogin, verificarGoogleConfigurado } from "../lib/google-auth.ts";
import { esCorreoValido, type VerticalLoginProps } from "./login-comun.ts";
import { copiaLogin } from "./login-copia.ts";
import "../pages/acceso.css";

export { esCorreoValido, type VerticalLoginHero, type VerticalLoginProps } from "./login-comun.ts";

/** Segundos de espera antes de poder pedir otro enlace . */
export const ESPERA_REENVIO_S = 60;

/** Segundos siempre con dos cifras de ancho (un espacio de cifra delante de 1-9): el texto no cambia de ancho al contar. */
export function segundosVisibles(n: number): string {
  return n < 10 ? `\u2007${n}` : String(n);
}

export function VerticalLogin({ apiBaseUrl, vertical, nombre, descripcion, placeholderCorreo = "tu@negocio.com", metodos, hero, pie }: VerticalLoginProps) {
  const conGoogle = metodos?.google ?? true;
  const conMagicLink = metodos?.magicLink ?? true;
  const [correo, setCorreo] = useState("");
  const [errorCorreo, setErrorCorreo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [enviadoA, setEnviadoA] = useState<string | null>(null);
  const [errorEnvio, setErrorEnvio] = useState<string | null>(null);
  // Espera de reenvio por fecha limite (no por cuenta de ticks): sobrevive a pestanas en segundo plano y a relojes simulados.
  const [hasta, setHasta] = useState(0);
  const [ahora, setAhora] = useState(() => Date.now());
  const espera = Math.max(0, Math.ceil((hasta - ahora) / 1000));
  const [searchParams, setSearchParams] = useSearchParams();
  // i18n: `?lang=` manda en esta pantalla; sin el, la preferencia guardada. Solo el clic en ES/EN la guarda (cambiarIdioma).
  const { cambiarIdioma: guardarIdiomaElegido } = useI18n();
  const lang = searchParams.get("lang");
  const locale = lang === "en" || lang === "es" ? lang : leerIdioma();
  const en = locale === "en";
  const tr = (es: string, english: string) => (en ? english : es);
  const copia = copiaLogin(vertical, { nombre, descripcion, kicker: hero.kicker, texto: typeof hero.texto === "string" ? hero.texto : "" });
  const idBase = useId();
  const idCorreo = `${idBase}-correo`;
  const idAlerta = `${idBase}-alerta`;
  const idDisponibilidad = `${idBase}-google`;
  const [googleConfigurado, setGoogleConfigurado] = useState(false);
  const [comprobandoGoogle, setComprobandoGoogle] = useState(conGoogle);

  useEffect(() => {
    if (!conGoogle) return undefined;
    let vivo = true;
    void verificarGoogleConfigurado(apiBaseUrl).then((ok) => {
      if (vivo) {
        setGoogleConfigurado(ok);
        setComprobandoGoogle(false);
      }
    });
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, conGoogle]);

  // Cuenta regresiva del reenvio: se refresca cada segundo mientras falte tiempo.
  useEffect(() => {
    if (hasta <= ahora) return undefined;
    const t = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [hasta, ahora]);

  function cambiarIdioma(siguiente: "es" | "en") {
    const params = new URLSearchParams(searchParams);
    params.set("lang", siguiente);
    setSearchParams(params, { replace: true });
    guardarIdiomaElegido(siguiente);
  }

  const googleHabilitado = conGoogle && googleConfigurado && !comprobandoGoogle;
  const avisoGoogle = comprobandoGoogle ? tr("Comprobando Google…", "Checking Google…") : tr("Google: pendiente de configurar en este entorno.", "Google sign-in is not configured in this environment.");

  function irAGoogle() {
    if (!googleHabilitado) return;
    window.location.href = urlIniciarGoogleLogin(apiBaseUrl, vertical);
  }

  async function enviarMagicLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (enviando || espera > 0) return;
    if (!esCorreoValido(correo)) {
      setEnviadoA(null);
      setErrorEnvio(null);
      setErrorCorreo(tr("Escribe un correo válido, por ejemplo tu@negocio.com.", "Enter a valid email, such as you@business.com."));
      return;
    }
    setErrorCorreo(null);
    setErrorEnvio(null);
    setEnviadoA(null);
    setEnviando(true);
    try {
      const resultado = await iniciarMagicLink(apiBaseUrl, correo.trim(), vertical);
      if (!resultado.ok) {
        setErrorEnvio(resultado.error ?? tr("No se pudo enviar el enlace. Intenta de nuevo.", "We couldn’t send the link. Try again."));
        return;
      }
      setEnviadoA(correo.trim());
      const t = Date.now();
      setAhora(t);
      setHasta(t + ESPERA_REENVIO_S * 1000);
    } finally {
      setEnviando(false);
    }
  }

  const googleError = searchParams.get("google_error");
  const magicLinkError = searchParams.get("magic_link_error");
  const alertaExterna = googleError ? mensajeGoogleError(googleError) : magicLinkError ? mensajeMagicLinkError(magicLinkError) : null;
  const errorFormulario = errorCorreo ?? errorEnvio;

  const ICONOS = [MessageCircle, Truck, BarChart3];
  return (
    <main className="acc" data-vertical={vertical} lang={locale}>
      <section className="acc-form">
        <header className="acc-marca">
          <AtiendeWordmark markClassName="h-6 w-auto" className="[&>span]:text-xl [&>span]:leading-6" />
          <nav className="acc-idiomas" aria-label={tr("Idioma", "Language")}>
            <button type="button" lang="es" onClick={() => cambiarIdioma("es")} aria-current={!en ? "true" : undefined} aria-label="ES, español">ES</button>
            <span aria-hidden="true">/</span>
            <button type="button" lang="en" onClick={() => cambiarIdioma("en")} aria-current={en ? "true" : undefined} aria-label="EN, English">EN</button>
          </nav>
        </header>

        <div className="acc-in">
          <h1>
            {tr("Bienvenido a atiende", "Welcome to atiende")} {en ? copia.nombreEn : nombre}
          </h1>
          <p className="acc-sub">{en ? copia.introEn : descripcion}</p>

          {alertaExterna && (
            <p className="acc-alerta" role="alert">
              {alertaExterna}
            </p>
          )}

          {conGoogle && (
            <button type="button" onClick={irAGoogle} disabled={!googleHabilitado} aria-describedby={!googleHabilitado ? idDisponibilidad : undefined} className="btn btn-s btn-l">
              <GoogleIcon />
              {tr("Continuar con Google", "Continue with Google")}
            </button>
          )}

          {conGoogle && conMagicLink && (
            <p id={idDisponibilidad} className="acc-o">
              {googleHabilitado ? tr("o", "or") : avisoGoogle}
            </p>
          )}

          {conMagicLink && (
            <form onSubmit={enviarMagicLink} className="acc-correo" aria-label={tr("Acceder por correo", "Sign in by email")} noValidate>
              <FormField id={idCorreo} label={tr("Correo", "Email")}>
                {(campo) => (
                  <Input
                    {...campo}
                    type="email"
                    placeholder={placeholderCorreo}
                    autoComplete="email"
                    maxLength={254}
                    aria-required="true"
                    aria-invalid={errorCorreo ? true : undefined}
                    aria-describedby={errorFormulario ? idAlerta : undefined}
                    value={correo}
                    onChange={(e) => setCorreo(e.target.value)}
                  />
                )}
              </FormField>
              <button type="submit" disabled={enviando || espera > 0} aria-busy={enviando || undefined} className="btn btn-p btn-l">
                <Mail aria-hidden="true" />
                {/* Tres textos en la misma celda (solo uno visible): cambiar de estado o de segundo no mueve nada. */}
                <span className="acc-pila">
                  <span className={cn((enviando || espera > 0) && "invisible")}>{tr("Continuar con correo", "Continue with email")}</span>
                  <span className={cn((enviando || espera === 0) && "invisible")}>
                    {tr("Reintentar en", "Try again in")} <span className="tabular-nums">{segundosVisibles(espera || ESPERA_REENVIO_S)}</span> s
                  </span>
                  <span className={cn(!enviando && "invisible")}>{tr("Enviando…", "Sending…")}</span>
                </span>
              </button>
              <div className="acc-estado" data-estado={enviadoA && !errorFormulario ? "enviado" : errorFormulario ? "error" : "reposo"}>
                {enviadoA && !errorFormulario && (
                  <div role="status">
                    <p>
                      {tr("Te mandamos un enlace a", "We sent a link to")} <strong>{enviadoA}</strong>.
                    </p>
                    <p>{tr("Ábrelo en este dispositivo · expira en 15 minutos.", "Open it on this device · expires in 15 minutes.")}</p>
                  </div>
                )}
                {errorFormulario && (
                  <p id={idAlerta} role="alert">
                    {errorFormulario}
                  </p>
                )}
              </div>
            </form>
          )}

            <details className="acc-ayuda">
              <summary>{tr("¿Necesitas ayuda para entrar?", "Need help signing in?")}</summary>
              <p>
                {tr(
                  "No necesitas contraseña. Usa el correo con el que tu equipo te dio de alta y abre el enlace seguro que recibas, o entra con Google si es ese mismo correo. Revisa también la carpeta de correo no deseado.",
                  "No password needed. Use the email your team added and open the secure link you receive, or sign in with Google if it is that same email. Check your spam folder too.",
                )}
              </p>
            </details>

            <p className="acc-pie">
              {(!en && pie) || (
                <>
                  {tr("¿Tu correo no tiene acceso?", "Does your email need access?")} <strong>{tr("Pide una invitación a tu equipo.", "Ask your team for an invitation.")}</strong>
                </>
              )}
            </p>

            <p className="acc-nota">
              {tr(
                "Acceso reservado a equipos autorizados. Inicia sesión sin contraseña con Google o un enlace seguro en tu correo. Al continuar, aceptas los",
                "For authorized teams. Sign in without a password using Google or a secure email link. By continuing, you accept the",
              )}{" "}
              <a href="/terminos">{tr("Términos de Servicio", "Terms of Service")}</a> {tr("y el", "and the")}{" "}
              <a href="/privacidad">{tr("Aviso de Privacidad", "Privacy Notice")}</a> {tr("de atiende.ai.", "of atiende.ai.")}
            </p>
        </div>
      </section>

      <aside className="acc-panel" aria-label={en ? copia.kicker.en : copia.kicker.es}>
        <div className="acc-panel-in">
          <AtiendeMark className="h-14 w-auto brightness-0 invert" />
          <h2>{en ? copia.titulo.en : copia.titulo.es}</h2>
          <ul>
            {copia.puntos.map((p, i) => {
              const Icono = ICONOS[i % ICONOS.length]!;
              return (
                <li key={p.es}>
                  <Icono aria-hidden="true" />
                  {en ? p.en : p.es}
                </li>
              );
            })}
          </ul>
        </div>
      </aside>
    </main>
  );
}
