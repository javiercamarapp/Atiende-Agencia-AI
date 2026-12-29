// Inicio de sesión: formulario a la izquierda y, en escritorio, el panel azul a la derecha. Google (si el entorno lo tiene), enlace por correo (lo
// normal) y contraseña para quien ya creó una (decisión del dueño, 28-dic-2026): mismo campo de correo, y el cambio de método está en su renglón.
// El enlace solo se envía a cuentas existentes, nunca crea una, y reenviarlo espera 60 s; también sirve a quien olvidó la contraseña.
// El texto por vertical vive en login-copia.ts.
import { useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { LogIn } from "lucide-react";
import { BarChart3, Mail, MessageCircle, Truck } from "@atiende/ui/iconos";
import { AtiendeMark, AtiendeWordmark, FormField, GoogleIcon, Input, cn, leerIdioma, useI18n } from "@atiende/ui";
import { iniciarMagicLink, mensajeGoogleError, mensajeMagicLinkError, urlIniciarGoogleLogin, verificarGoogleConfigurado } from "../lib/google-auth.ts";
import { decideLandingPath, login, LoginError, marcarEntradaPedida, persistSession, readPersistedSession } from "../lib/auth-client.ts";
import type { LoginSession } from "../lib/auth-client.ts";
import { SegundoFactorRequerido } from "../lib/segundo-factor.ts";
import { SegundoFactorPantalla } from "../shell/SegundoFactorPantalla.tsx";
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

/** Motivos por los que se vuelve al acceso con algo que explicar: con cualquiera de ellos no se ofrece la sesión guardada. */
const MOTIVOS = ["google_error", "magic_link_error", "sesion"] as const;

/** El formulario siempre está a la vista. Si el navegador guarda una sesión, dice de quién es y ofrece seguir con ella; si ya venció, el panel la borra y regresa aquí con el aviso. */
export function VerticalLogin(props: VerticalLoginProps) {
  const [params] = useSearchParams();
  const [sesion] = useState(() => (MOTIVOS.some((m) => params.has(m)) ? null : readPersistedSession(window.localStorage)));
  return <FormularioAcceso {...props} sesion={sesion} />;
}

function FormularioAcceso({ sesion, apiBaseUrl, vertical, nombre, descripcion, placeholderCorreo = "tu@negocio.com", metodos, onLoggedIn, hero, pie }: VerticalLoginProps & { readonly sesion: LoginSession | null }) {
  const conGoogle = metodos?.google ?? true;
  const conMagicLink = metodos?.magicLink ?? true;
  const [correo, setCorreo] = useState("");
  const [clave, setClave] = useState("");
  const [reto, setReto] = useState<string | null>(null);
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
  const [conClave, setConClave] = useState(() => onLoggedIn !== undefined && searchParams.get("metodo") === "contrasena");
  const lang = searchParams.get("lang");
  const locale = lang === "en" || lang === "es" ? lang : leerIdioma();
  const en = locale === "en";
  const tr = (es: string, english: string) => (en ? english : es);
  const copia = copiaLogin(vertical, { nombre, descripcion, kicker: hero.kicker, texto: typeof hero.texto === "string" ? hero.texto : "" });
  const idBase = useId();
  const idCorreo = `${idBase}-correo`;
  const idAlerta = `${idBase}-alerta`;
  const [googleConfigurado, setGoogleConfigurado] = useState(false);

  useEffect(() => {
    if (!conGoogle) return undefined;
    let vivo = true;
    void verificarGoogleConfigurado(apiBaseUrl).then((ok) => {
      if (vivo) {
        setGoogleConfigurado(ok);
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

  // Sin Google configurado (o mientras se comprueba) no se ofrece ni se menciona en ningun texto.
  const googleHabilitado = conGoogle && googleConfigurado;

  function irAGoogle() {
    if (!googleHabilitado) return;
    marcarEntradaPedida(window.localStorage);
    window.location.href = urlIniciarGoogleLogin(apiBaseUrl, vertical);
  }

  function cambiarMetodo() {
    setConClave((c) => !c);
    setClave("");
    setErrorCorreo(null);
    setErrorEnvio(null);
    setEnviadoA(null);
  }

  function alEntrar(session: LoginSession) {
    persistSession(window.localStorage, session);
    onLoggedIn?.(session, decideLandingPath(session));
  }

  async function entrarConClave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (enviando) return;
    setErrorEnvio(null);
    if (!esCorreoValido(correo)) {
      setErrorCorreo(tr("Escribe un correo válido, por ejemplo tu@negocio.com.", "Enter a valid email, such as you@business.com."));
      return;
    }
    setErrorCorreo(null);
    setEnviando(true);
    try {
      alEntrar(await login(fetch, apiBaseUrl, correo, clave));
    } catch (err) {
      if (err instanceof SegundoFactorRequerido) setReto(err.reto);
      else if (en) setErrorEnvio("We couldn’t sign you in. Check your email and password.");
      else setErrorEnvio(err instanceof LoginError ? err.message : "No se pudo iniciar sesión. Revisa tu conexión e intenta de nuevo.");
      setClave("");
    } finally {
      setEnviando(false);
    }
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
      const resultado = await iniciarMagicLink(apiBaseUrl, correo.trim(), vertical, en);
      if (!resultado.ok) {
        setErrorEnvio(resultado.error ?? tr("No se pudo enviar el enlace. Intenta de nuevo.", "We couldn’t send the link. Try again."));
        return;
      }
      marcarEntradaPedida(window.localStorage);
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
  const alertaExterna = googleError ? mensajeGoogleError(googleError, en) : magicLinkError ? mensajeMagicLinkError(magicLinkError, en) : searchParams.get("sesion") === "vencida" ? tr("Tu sesión venció. Vuelve a entrar.", "Your session expired. Sign in again.") : null;
  const errorFormulario = errorCorreo ?? errorEnvio;

  if (reto) return <SegundoFactorPantalla apiBaseUrl={apiBaseUrl} reto={reto} onSesion={alEntrar} onReiniciar={() => setReto(null)} />;

  const ICONOS = [MessageCircle, Truck, BarChart3];
  return (
    <main className="acc" data-vertical={vertical} lang={locale}>
      <section className="acc-form">
        <div className="acc-in">
          <AtiendeWordmark markClassName="h-[26px] w-auto" className="acc-logo [&>span]:text-xl [&>span]:leading-6" />
          <h1>
            {tr("Bienvenido a atiende", "Welcome to atiende")} {en ? copia.nombreEn : nombre}
          </h1>
          <p className="acc-sub">{en ? copia.introEn : descripcion}</p>

          {alertaExterna && (
            <p className="acc-alerta" role="alert">
              {alertaExterna}
            </p>
          )}

          {sesion && (
            <section className="acc-sesion" aria-label={tr("Sesión abierta", "Open session")}>
              <p>
                {tr("Ya hay una sesión abierta en este navegador con", "This browser already has an open session for")} <strong>{sesion.email}</strong>.
              </p>
              <Link to={decideLandingPath(sesion)} className="btn btn-p btn-l">
                {tr("Continuar con esta cuenta", "Continue with this account")}
              </Link>
              <p className="acc-o">{tr("o entra con otro correo", "or sign in with another email")}</p>
            </section>
          )}

          {conMagicLink && (
            <form onSubmit={conClave ? entrarConClave : enviarMagicLink} className="acc-correo" aria-label={tr("Acceder por correo", "Sign in by email")} noValidate>
              <div className="relative">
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
                {/* Después del campo en el orden de tabulación, a la vista en el renglón de la etiqueta: no cambia la altura. */}
                {onLoggedIn && (
                  <button type="button" onClick={cambiarMetodo} className="acc-metodo">
                    {conClave ? tr("Recibir un enlace", "Email me a link") : tr("Usar contraseña", "Use password")}
                  </button>
                )}
              </div>
              {conClave && (
                <FormField label={tr("Contraseña", "Password")}>
                  <Input type="password" autoComplete="current-password" aria-required="true" value={clave} onChange={(e) => setClave(e.target.value)} />
                </FormField>
              )}
              {conClave ? (
                <button type="submit" disabled={enviando} aria-busy={enviando || undefined} className={cn("btn btn-l", sesion ? "btn-s" : "btn-p")}>
                  <LogIn aria-hidden="true" />
                  {tr("Entrar", "Sign in")}
                </button>
              ) : (
                <button type="submit" disabled={enviando || espera > 0} aria-busy={enviando || undefined} className={cn("btn btn-l", sesion ? "btn-s" : "btn-p")}>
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
              )}
            </form>
          )}

          {/* Pegado al botón que lo provoca. En reposo el mismo hueco lleva la «o»: el mensaje no mueve nada. */}
          {conMagicLink && (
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
              {googleHabilitado && !enviadoA && !errorFormulario && <p className="acc-o">{tr("o", "or")}</p>}
            </div>
          )}

          {googleHabilitado && (
            <button type="button" onClick={irAGoogle} className="btn btn-s btn-l">
              <GoogleIcon />
              {tr("Continuar con Google", "Continue with Google")}
            </button>
          )}

            {!conClave && (
            <details className="acc-ayuda">
              <summary>{tr("¿Necesitas ayuda para entrar?", "Need help signing in?")}</summary>
              <p>
                {tr("No necesitas contraseña: usa el correo con el que tu equipo te dio de alta y abre el enlace seguro que recibas", "No password needed. Use the email your team added and open the secure link you receive")}
                {googleHabilitado && tr(", o entra con Google si es ese mismo correo", ", or sign in with Google if it is that same email")}
                {tr(". Revisa también la carpeta de correo no deseado.", ". Check your spam folder too.")}
              </p>
            </details>
            )}

            <p className="acc-pie">
              {(!en && pie) || (
                <>
                  {tr("¿Tu correo no tiene acceso?", "Does your email need access?")} <strong>{tr("Pide una invitación a tu equipo.", "Ask your team for an invitation.")}</strong>
                  {copia.registro && (
                    <>
                      {" "}
                      {tr("¿Eres dueño?", "Are you the owner?")} <Link to={copia.registro}>{tr("Crea tu cuenta", "Create your account")}</Link>
                    </>
                  )}
                </>
              )}
            </p>

            <p className="acc-nota">
              {tr("Acceso reservado a equipos autorizados. Entra con", "For authorized teams. Sign in with")}{" "}
              {googleHabilitado && (onLoggedIn ? "Google, " : tr("Google o ", "Google or "))}
              {onLoggedIn && tr("tu contraseña o ", "your password or ")}
              {tr("un enlace seguro en tu correo. Al continuar, aceptas los", "a secure email link. By continuing, you accept the")}{" "}
              <a href="/terminos">{tr("Términos de Servicio", "Terms of Service")}</a> {tr("y el", "and the")}{" "}
              <a href="/privacidad">{tr("Aviso de Privacidad", "Privacy Notice")}</a> {tr("de atiende.ai.", "of atiende.ai.")}
            </p>
            <nav className="acc-idiomas" aria-label={tr("Idioma", "Language")}>
              <button type="button" lang="es" onClick={() => cambiarIdioma("es")} aria-current={!en ? "true" : undefined} aria-label="ES, español">ES</button>
              <button type="button" lang="en" onClick={() => cambiarIdioma("en")} aria-current={en ? "true" : undefined} aria-label="EN, English">EN</button>
            </nav>
        </div>
      </section>

      <aside className="acc-panel" aria-label={en ? copia.kicker.en : copia.kicker.es}>
        <div className="acc-panel-in">
          <AtiendeMark className="h-[54px] w-auto brightness-0 invert" />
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
