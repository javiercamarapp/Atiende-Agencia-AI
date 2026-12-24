// Compartir la ubicacion del repartidor (rediseño estilo Skipper, 14-dic-2026; contrato en docs/MAPAS-Y-RASTREO.md): el repartidor lo
// enciende a mano (el navegador pide permiso), `watchPosition` guarda la ultima lectura y se envia como mucho cada 20 s, respetando el
// 429 (`Retry-After`) del servidor. Solo con la pantalla abierta (no hay rastreo en segundo plano). Sin la migracion 112 (503) o sin turno
// ni pedido (403) se dice tal cual y se deja de enviar. No guarda nada en el telefono.
import { useEffect, useRef, useState } from "react";
import { MapPin } from "lucide-react";
import { Button, useT } from "@atiende/ui";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";
import { enviarUbicacion } from "../../mapas-client.ts";
import { textoAntiguedad } from "../../lib/en-vivo-presentacion.ts";
import { useSegundosDesde } from "../envivo/useLecturaViva.ts";

export const ENVIO_MINIMO_MS = 20_000;

interface Props {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
}

type Aviso = "denegado" | "noSoportado" | "noDisponible" | "sinPermiso" | "error" | null;

/** El sitio bloquea la ubicación en su cabecera `Permissions-Policy` (vercel.json) hasta que el dueño la autorice: mientras tanto el control no se
 *  ofrece, porque el navegador siempre lo negaría. Al autorizarla se cambian juntas esta constante, la cabecera y su prueba. */
export const UBICACION_AUTORIZADA = false;

export function CompartirUbicacion({ apiBaseUrl, token, propertyId }: Props) {
  const t = useT(restaurantesEnVivo);
  const [activo, setActivo] = useState(false);
  const [aviso, setAviso] = useState<Aviso>(null);
  const [ultimoEnvio, setUltimoEnvio] = useState<number | null>(null);
  const hace = useSegundosDesde(ultimoEnvio);
  const conexion = useRef({ apiBaseUrl, token, propertyId });
  conexion.current = { apiBaseUrl, token, propertyId };

  useEffect(() => {
    if (!activo) return undefined;
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setAviso("noSoportado");
      setActivo(false);
      return undefined;
    }
    let vivo = true;
    let ultima: GeolocationPosition | null = null;
    let proximoMs = 0;
    let enviando = false;

    const enviar = async () => {
      if (!vivo || enviando || !ultima || Date.now() < proximoMs) return;
      enviando = true;
      const c = ultima.coords;
      try {
        const r = await enviarUbicacion(fetch, conexion.current.apiBaseUrl, conexion.current.token, conexion.current.propertyId, {
          lat: c.latitude,
          lng: c.longitude,
          ...(Number.isFinite(c.accuracy) ? { precisionM: Math.min(100000, Math.round(c.accuracy)) } : {}),
          ...(c.heading !== null && Number.isFinite(c.heading) ? { rumbo: c.heading % 360 } : {}),
          ...(c.speed !== null && Number.isFinite(c.speed) ? { velocidadMps: Math.min(100, c.speed) } : {}),
          recordedAt: new Date(ultima.timestamp).toISOString(),
        });
        if (!vivo) return;
        proximoMs = Date.now() + Math.max(ENVIO_MINIMO_MS, r.siguienteEnS * 1000);
        if (r.resultado === "registrada") {
          setUltimoEnvio(Date.now());
          setAviso(null);
        } else if (r.resultado === "no_disponible" || r.resultado === "sin_permiso") {
          setAviso(r.resultado === "no_disponible" ? "noDisponible" : "sinPermiso");
          setActivo(false);
        }
      } catch {
        if (vivo) {
          setAviso("error");
          proximoMs = Date.now() + ENVIO_MINIMO_MS;
        }
      } finally {
        enviando = false;
      }
    };

    const id = navigator.geolocation.watchPosition(
      (pos) => {
        ultima = pos;
        void enviar();
      },
      (err) => {
        if (!vivo) return;
        if (err.code === err.PERMISSION_DENIED) {
          setAviso("denegado");
          setActivo(false);
        }
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
    );
    // Si el repartidor no se mueve, watchPosition puede no volver a avisar: se reenvia la ultima lectura al vencer la espera.
    const reloj = window.setInterval(() => void enviar(), 5_000);
    return () => {
      vivo = false;
      navigator.geolocation.clearWatch(id);
      window.clearInterval(reloj);
    };
  }, [activo]);

  return (
    <section aria-label={t("restaurantes.enVivo.gps.titulo")} className="flex flex-wrap items-center justify-between gap-2 card p-3" data-testid="compartir-ubicacion">
      <div className="flex min-w-0 items-start gap-2">
        <span aria-hidden="true" className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-full ${activo ? "bg-success-tint text-success" : "bg-soft text-primary-ink"}`}>
          <MapPin className="size-4" />
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="text-sm font-semibold text-foreground">{activo ? t("restaurantes.enVivo.gps.compartiendo") : t("restaurantes.enVivo.gps.titulo")}</span>
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {aviso ? t(`restaurantes.enVivo.gps.${aviso}`) : activo && hace !== null ? t("restaurantes.enVivo.gps.ultimo", { tiempo: textoAntiguedad(hace) }) : t("restaurantes.enVivo.gps.explica")}
          </span>
        </div>
      </div>
      <Button
        type="button"
        size="sm"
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
