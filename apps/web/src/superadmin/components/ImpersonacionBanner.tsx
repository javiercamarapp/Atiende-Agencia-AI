// Banner PERMANENTE e inconfundible mientras hay una sesión de impersonación
// activa -- requisito no negociable del Bloque C ("la UI muestra un banner
// permanente e inconfundible con botón para terminar"). Fuente de verdad
// SIEMPRE `GET /superadmin/impersonacion/activa` (la sesión SQL real, nunca
// una cookie con TTL de aplicación) -- ver
// apps/api/src/routes/superadmin-impersonacion.ts.
//
// Montado en SuperAdminShell.tsx, dentro de `<main>`, ANTES de `children` --
// visible en TODAS las pantallas del back office mientras la sesión siga
// activa, no solo en /superadmin/impersonacion.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Eye } from "@atiende/ui/iconos";
import { Button, cn, notify, useT } from "@atiende/ui";
import { superadminEntradas } from "@atiende/ui/i18n/superadmin/entradas";
import { EVENTO_ENTRADA_CUENTA, useNombresCuentas } from "../lib/entrada-cuenta.ts";
import { idCorto } from "../lib/nombres-plataforma.ts";
import { fetchImpersonacionJson, type ImpersonacionSesion } from "../pages/Impersonacion.tsx";

const POLL_MS = 30_000;
/** Con este tiempo o menos la franja pasa a ámbar. */
const POR_TERMINAR_MS = 2 * 60_000;

/** Lo que queda según el servidor (`remainingMs`), descontado con el reloj monótono: la hora de este equipo no cuenta. Al llegar a cero avisa. */
function useQuedan(sesion: ImpersonacionSesion | null, alAcabar: () => void): number | null {
  const [quedan, setQuedan] = useState<number | null>(null);
  const acabar = useRef(alAcabar);
  acabar.current = alAcabar;
  useLayoutEffect(() => {
    if (!sesion) {
      setQuedan(null);
      return undefined;
    }
    const recibida = performance.now();
    const medir = () => {
      const resta = Math.max(0, sesion.remainingMs - (performance.now() - recibida));
      setQuedan(resta);
      if (resta === 0) acabar.current();
    };
    medir();
    const id = window.setInterval(medir, 1000);
    return () => window.clearInterval(id);
  }, [sesion]);
  return quedan;
}

export function ImpersonacionBanner({ apiBaseUrl, token }: { readonly apiBaseUrl: string; readonly token: string }) {
  const [sesion, setSesion] = useState<ImpersonacionSesion | null>(null);
  const [terminando, setTerminando] = useState(false);
  const quedan = useQuedan(sesion, () => setSesion(null));
  const t = useT(superadminEntradas);
  const nombres = useNombresCuentas(apiBaseUrl, token, sesion !== null);

  useEffect(() => {
    // `available: false` (base sin migrar, ver 0020_superadmin_impersonacion.sql)
    // es un estado ESTABLE mientras dure la sesión de la pestaña -- no depende
    // de nada que pueda cambiar sin un redeploy (aplicar la migración sí lo
    // cambiaría, pero eso implica de todas formas recargar la app). Seguir
    // sondeando cada 30s en ese estado no gana nada (el panel ya mostró "no
    // disponible" desde el primer poll) y sí genera, en la base real, un
    // 42883 nuevo en el log de Postgres por cada intento -- ver hallazgo no
    // bloqueante de esta revisión. `cancelado` corta el loop en cuanto el
    // primer poll confirma `available: false`, sin esperar a un segundo poll
    // fallido.
    let cancelado = false;
    let intervalId: number | undefined;

    async function consultar() {
      try {
        const r = await fetchImpersonacionJson<{ available: boolean; session: ImpersonacionSesion | null }>(apiBaseUrl, token, "/superadmin/impersonacion/activa");
        if (cancelado) return;
        setSesion(r.available ? r.session : null);
        if (!r.available && intervalId !== undefined) {
          window.clearInterval(intervalId);
          intervalId = undefined;
        }
      } catch {
        // Best-effort: un fallo de red al consultar el banner nunca debe tumbar
        // el resto del panel -- simplemente no se muestra hasta el próximo poll.
      }
    }

    void consultar();
    intervalId = window.setInterval(() => void consultar(), POLL_MS);
    // Al entrar a una cuenta (o salir) desde otra pantalla el aviso cambia de inmediato.
    const alCambiar = () => void consultar();
    window.addEventListener(EVENTO_ENTRADA_CUENTA, alCambiar);
    return () => {
      cancelado = true;
      window.removeEventListener(EVENTO_ENTRADA_CUENTA, alCambiar);
      if (intervalId !== undefined) window.clearInterval(intervalId);
    };
  }, [apiBaseUrl, token]);

  async function terminar() {
    if (!sesion) return;
    setTerminando(true);
    try {
      await fetchImpersonacionJson(apiBaseUrl, token, `/superadmin/impersonacion/sesiones/${sesion.id}/terminar`, { method: "POST" });
      setSesion(null);
    } catch {
      // No se asume éxito: la sesión sigue abierta y se dice.
      notify.error(t("superadmin.entradas.aviso.error"));
    } finally {
      setTerminando(false);
    }
  }

  if (!sesion || !sesion.activa || quedan === null) return null;

  const total = sesion.expiresAtMs - sesion.startedAtMs;
  const porTerminar = quedan <= POR_TERMINAR_MS;
  const segundos = Math.ceil(quedan / 1000);
  const reloj = `${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, "0")}`;
  return (
    <div
      data-testid="entrada-abierta"
      data-por-terminar={porTerminar || undefined}
      className={cn("sticky top-[calc(var(--top-h)+4px)] z-30 overflow-hidden rounded-lg", porTerminar ? "border border-warning bg-warning-tint text-foreground" : "bg-[hsl(var(--marino))] text-primary-foreground")}
    >
      <div className="flex items-center gap-3 pl-4 pr-1 pt-1">
        <Eye className="size-4 shrink-0 max-sm:hidden" strokeWidth={1.75} aria-hidden="true" />
        <p role="alert" className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 leading-tight">
          <span className="min-w-0 max-w-full truncate text-sm font-semibold" title={sesion.organizationId}>
            {t("superadmin.entradas.aviso.dentro", { cuenta: nombres.get(sesion.organizationId) ?? idCorto(sesion.organizationId) })}
          </span>
          <span className="text-xs">{t("superadmin.entradas.aviso.lectura")}</span>
        </p>
        <span role="timer" aria-label={t("superadmin.entradas.aviso.quedan", { min: Math.ceil(quedan / 60_000) })} className="shrink-0 text-base font-semibold tabular-nums">
          {reloj}
        </span>
        <Button variant="outline" className="h-11 shrink-0" onClick={() => void terminar()} disabled={terminando}>
          {t(terminando ? "superadmin.entradas.terminando" : "superadmin.entradas.terminar")}
        </Button>
      </div>
      {total > 0 ? (
        <progress
          aria-hidden="true"
          max={total}
          value={quedan}
          className={cn(
            "mx-4 mb-1 block h-[3px] w-[calc(100%-2rem)] appearance-none overflow-hidden rounded-full border-0",
            porTerminar ? "bg-warning/25 [&::-webkit-progress-bar]:bg-transparent [&::-moz-progress-bar]:bg-warning [&::-webkit-progress-value]:bg-warning" : "bg-primary-foreground/25 [&::-webkit-progress-bar]:bg-transparent [&::-moz-progress-bar]:bg-primary-foreground [&::-webkit-progress-value]:bg-primary-foreground",
          )}
        />
      ) : null}
    </div>
  );
}
