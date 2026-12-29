// Compartir la ubicacion del repartidor (contrato en docs/MAPAS-Y-RASTREO.md): lo enciende a mano y el navegador pide permiso. Solo con la pantalla
// abierta (no hay rastreo en segundo plano). Cuando mandar, cuando esperar y que guardar sin red lo decide lib/envio-ubicacion.ts: en movimiento cada 20 s,
// quieto cada minuto, y sin entrega en curso se usa la ubicacion de baja precision para no gastar bateria. Lo guardado sin red vive en memoria, nunca en
// el almacenamiento del celular. Sin la migracion 112 (503) o sin turno ni pedido (403) se dice tal cual y se deja de enviar.
import { useEffect, useRef, useState } from "react";
import { MapPinOff, SignalLow, WifiOff } from "lucide-react";
import { MapPin } from "@atiende/ui/iconos";
import { Button, cn, useT } from "@atiende/ui";
import { restaurantesChofer } from "@atiende/ui/i18n/restaurantes/chofer";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";
import { MapasError, enviarUbicacion } from "../../mapas-client.ts";
import { esperaDeEnvio, guardar, senalDebil, vigentes } from "../../lib/envio-ubicacion.ts";
import type { LecturaGps } from "../../lib/envio-ubicacion.ts";
import { textoAntiguedad } from "../../lib/en-vivo-presentacion.ts";
import { useSegundosDesde } from "../envivo/useLecturaViva.ts";

interface Props {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  /** Lleva al menos un pedido en camino: ubicacion precisa. Sin entrega, la de baja precision. */
  readonly enEntrega?: boolean;
  /** Cada lectura util del GPS (para ordenar las paradas y pintarse en su propio mapa). null = dejo de compartir. */
  readonly onPosicion?: (l: LecturaGps | null) => void;
}

type Aviso = "denegado" | "noSoportado" | "noDisponible" | "sinPermiso" | null;

/** Autorizada por el dueño el 27-dic-2026. La cabecera `Permissions-Policy` (vercel.json) la permite solo al propio sitio; para apagarla se cambian
 *  juntas esta constante, la cabecera y su prueba. Cada repartidor la enciende a mano y el navegador le pide permiso. */
export const UBICACION_AUTORIZADA = true;

function lecturaDe(p: GeolocationPosition): LecturaGps {
  const c = p.coords;
  const finito = (n: number | null) => (n !== null && Number.isFinite(n) ? n : null);
  const rumbo = finito(c.heading);
  const velocidad = finito(c.speed);
  return {
    lat: c.latitude,
    lng: c.longitude,
    precisionM: Number.isFinite(c.accuracy) ? Math.min(100_000, Math.round(c.accuracy)) : null,
    rumbo: rumbo === null ? null : ((rumbo % 360) + 360) % 360,
    velocidadMps: velocidad === null ? null : Math.min(100, Math.max(0, velocidad)),
    atMs: p.timestamp,
  };
}

export function CompartirUbicacion({ apiBaseUrl, token, propertyId, enEntrega = false, onPosicion }: Props) {
  const t = useT(restaurantesEnVivo, restaurantesChofer);
  const [activo, setActivo] = useState(false);
  const [aviso, setAviso] = useState<Aviso>(null);
  const [ultimoEnvio, setUltimoEnvio] = useState<number | null>(null);
  const [debil, setDebil] = useState(false);
  const [hayLectura, setHayLectura] = useState(false);
  const [guardadas, setGuardadas] = useState(0);
  const [fallo, setFallo] = useState(false);
  const hace = useSegundosDesde(ultimoEnvio);
  const conexion = useRef({ apiBaseUrl, token, propertyId, onPosicion });
  conexion.current = { apiBaseUrl, token, propertyId, onPosicion };
  // Lo pendiente sobrevive al cambio de precision (con o sin entrega), no a apagar el control.
  const memoria = useRef<{ enviada: LecturaGps | null; enviadaMs: number; proximoMs: number; cola: readonly LecturaGps[] }>({ enviada: null, enviadaMs: 0, proximoMs: 0, cola: [] });

  useEffect(() => {
    if (activo) return;
    memoria.current = { enviada: null, enviadaMs: 0, proximoMs: 0, cola: [] };
    setGuardadas(0);
    setHayLectura(false);
    setDebil(false);
    setFallo(false);
    setUltimoEnvio(null);
    conexion.current.onPosicion?.(null);
  }, [activo]);

  useEffect(() => {
    if (!activo) return undefined;
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setAviso("noSoportado");
      setActivo(false);
      return undefined;
    }
    let vivo = true;
    let ultima: LecturaGps | null = null;
    let enviando = false;
    const m = memoria.current;

    const mandar = async (l: LecturaGps) => {
      enviando = true;
      const actual = l === ultima;
      const c = conexion.current;
      try {
        const r = await enviarUbicacion(fetch, c.apiBaseUrl, c.token, c.propertyId, {
          lat: l.lat,
          lng: l.lng,
          ...(l.precisionM !== null ? { precisionM: l.precisionM } : {}),
          ...(l.rumbo !== null ? { rumbo: l.rumbo } : {}),
          ...(l.velocidadMps !== null ? { velocidadMps: l.velocidadMps } : {}),
          recordedAt: new Date(l.atMs).toISOString(),
        });
        if (!vivo) return;
        m.proximoMs = Date.now() + r.siguienteEnS * 1000 + 500;
        if (r.resultado === "registrada") {
          setFallo(false);
          m.cola = m.cola.filter((x) => x !== l);
          if (actual) {
            m.enviada = l;
            m.enviadaMs = Date.now();
            setUltimoEnvio(Date.now());
          }
        } else if (r.resultado !== "espera") {
          setAviso(r.resultado === "no_disponible" ? "noDisponible" : "sinPermiso");
          setActivo(false);
        }
      } catch (err) {
        if (!vivo) return;
        setFallo(true);
        m.proximoMs = Date.now() + 10_000;
        // Un 4xx es de ESE punto (por ejemplo, ya es muy viejo): se suelta. Sin red o 5xx se guarda.
        if (err instanceof MapasError && err.status >= 400 && err.status < 500) m.cola = m.cola.filter((x) => x !== l);
        else if (actual) m.cola = guardar(m.cola, l, Date.now());
      } finally {
        enviando = false;
        m.cola = vigentes(m.cola, Date.now());
        if (vivo) setGuardadas(m.cola.length);
      }
    };
    const revisar = () => {
      const ahora = Date.now();
      if (!vivo || enviando || ahora < m.proximoMs) return;
      if (ultima && ultima !== m.enviada && ahora - m.enviadaMs >= esperaDeEnvio(m.enviada, ultima)) return void mandar(ultima);
      m.cola = vigentes(m.cola, ahora);
      const pendiente = m.cola.at(-1);
      if (pendiente) void mandar(pendiente);
    };

    const alLeer = (pos: GeolocationPosition) => {
      if (!vivo) return;
      const l = lecturaDe(pos);
      const mala = senalDebil(l);
      setDebil(mala);
      if (mala) return;
      ultima = l;
      setHayLectura(true);
      conexion.current.onPosicion?.(l);
      revisar();
    };
    const alFallar = (err: GeolocationPositionError) => {
      if (!vivo) return;
      if (err.code === err.PERMISSION_DENIED) {
        setAviso("denegado");
        setActivo(false);
      } else setDebil(true);
    };
    const opciones: PositionOptions = { enableHighAccuracy: enEntrega, maximumAge: enEntrega ? 5_000 : 30_000, timeout: 30_000 };
    const id = navigator.geolocation.watchPosition(alLeer, alFallar, opciones);
    // Quieto, watchPosition puede no volver a avisar: una vez por minuto se pide una lectura nueva (nunca se repite la vieja con la hora de ahora).
    let pedidaMs = Date.now();
    const reloj = window.setInterval(() => {
      if (document.visibilityState === "visible" && Date.now() - Math.max(pedidaMs, ultima?.atMs ?? 0) >= 60_000) {
        pedidaMs = Date.now();
        navigator.geolocation.getCurrentPosition(alLeer, alFallar, opciones);
      }
      revisar();
    }, 5_000);
    window.addEventListener("online", revisar);
    return () => {
      vivo = false;
      navigator.geolocation.clearWatch(id);
      window.clearInterval(reloj);
      window.removeEventListener("online", revisar);
    };
  }, [activo, enEntrega]);

  const estado = aviso ? "aviso" : !activo ? "apagado" : fallo ? "sin_red" : debil ? "debil" : !hayLectura || hace === null ? "buscando" : "bien";
  const texto =
    aviso === "denegado"
      ? t("restaurantes.chofer.gps.denegado")
      : aviso
        ? t(`restaurantes.enVivo.gps.${aviso}`)
        : estado === "apagado"
          ? t("restaurantes.enVivo.gps.explica")
          : estado === "sin_red"
            ? t("restaurantes.chofer.gps.sinRed")
            : estado === "debil"
              ? t("restaurantes.chofer.gps.debil")
              : estado === "buscando"
                ? t("restaurantes.chofer.gps.buscando")
                : t("restaurantes.enVivo.gps.ultimo", { tiempo: textoAntiguedad(hace ?? 0) });
  const Icono = estado === "sin_red" ? WifiOff : estado === "debil" ? SignalLow : estado === "aviso" ? MapPinOff : MapPin;

  return (
    <section aria-label={t("restaurantes.enVivo.gps.titulo")} className="flex flex-wrap items-center justify-between gap-2 card p-3" data-testid="compartir-ubicacion" data-estado={estado}>
      <div className="flex min-w-0 flex-1 basis-52 items-start gap-2">
        <span
          aria-hidden="true"
          className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-full", estado === "bien" ? "bg-success-tint text-success" : estado === "apagado" || estado === "buscando" ? "bg-soft text-primary-ink" : "bg-warning-tint text-warning")}
        >
          <Icono className="size-4" />
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="text-sm font-semibold text-foreground">{activo ? t("restaurantes.enVivo.gps.compartiendo") : t("restaurantes.enVivo.gps.titulo")}</span>
          <span className="text-xs text-muted-foreground" aria-live="polite">{texto}</span>
          {guardadas > 0 ? <span className="text-xs text-muted-foreground">{t("restaurantes.chofer.gps.guardadas", { count: guardadas })}</span> : null}
        </div>
      </div>
      <Button
        type="button"
        className="h-11"
        variant={activo ? "outline" : "solid"}
        onClick={() => {
          setAviso(null);
          setActivo((a) => !a);
        }}
      >
        {activo ? t("restaurantes.enVivo.gps.detener") : t("restaurantes.enVivo.gps.activar")}
      </Button>
    </section>
  );
}
