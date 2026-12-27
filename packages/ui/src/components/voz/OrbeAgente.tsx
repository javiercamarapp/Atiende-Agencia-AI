import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n/proveedor";
import { restaurantesAgenteVoz } from "../../i18n/mensajes/restaurantes/agenteVoz.ts";
import { suavizarConAtaque } from "./medidor-volumen.js";
import type { ModoOrb } from "./tipos.js";

const BASE = "/media/esfera-agente";
/** Prefijo de las claves con que se nombra cada estado. */
export const ETIQUETA_MODO_ORB = "restaurantes.agenteVoz.llamada.modo";

/**
 * Qué nivel de audio mueve a la esfera en cada estado: el del usuario mientras el agente escucha, el del agente mientras habla, y nada en los demás.
 */
export function volumenObjetivo(modo: ModoOrb, volumenEntrada: number, volumenSalida: number): number {
  if (modo === "escuchando") return volumenEntrada;
  if (modo === "hablando") return volumenSalida;
  return 0;
}

const conMovimiento = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export interface OrbeAgenteProps {
  readonly modo: ModoOrb;
  /** Nivel del micrófono, 0..1. */
  readonly volumenEntrada?: number;
  /** Nivel del audio del agente, 0..1. */
  readonly volumenSalida?: number;
  /** Diámetro en px. */
  readonly size?: number;
  readonly className?: string;
}

/**
 * La esfera del agente de voz, de vidrio blanco con una corriente azul. Quieta mientras no hay llamada; escuchando y hablando la corriente corre y el tamaño
 * sigue el volumen real. Presentación pura: el nivel se suaviza y se escribe en `--vol` desde un requestAnimationFrame, sin pasar por el estado de React.
 * Con movimiento reducido (o si el video no carga) queda la imagen fija, del mismo tamaño siempre.
 */
export function OrbeAgente({ modo, volumenEntrada = 0, volumenSalida = 0, size = 224, className }: OrbeAgenteProps) {
  const t = useT(restaurantesAgenteVoz);
  const raizRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [mueve] = useState(conMovimiento);
  const [falla, setFalla] = useState(false);
  const corre = modo === "escuchando" || modo === "hablando" || modo === "pensando" || modo === "conectando";
  // Los niveles viajan por ref: el bucle de rAF lee siempre el último sin reiniciarse.
  const objetivoRef = useRef(0);
  objetivoRef.current = volumenObjetivo(modo, volumenEntrada, volumenSalida);

  useEffect(() => {
    const raiz = raizRef.current;
    if (!raiz) return undefined;
    let nivel = 0;
    let raf = 0;
    let vivo = true;
    const pintar = () => {
      if (!vivo) return;
      nivel = suavizarConAtaque(nivel, objetivoRef.current);
      // Debajo de 0.005 se considera silencio: evita escrituras de DOM infinitas al decaer.
      if (nivel < 0.005 && objetivoRef.current === 0) nivel = 0;
      const texto = nivel.toFixed(3);
      if (raiz.dataset.volumen !== texto) {
        raiz.style.setProperty("--vol", texto);
        raiz.dataset.volumen = texto;
      }
      raf = requestAnimationFrame(pintar);
    };
    raf = requestAnimationFrame(pintar);
    return () => {
      vivo = false;
      cancelAnimationFrame(raf);
    };
  }, []);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (!corre) {
      v.pause();
      return;
    }
    v.playbackRate = modo === "hablando" ? 1.6 : 1;
    void v.play()?.catch(() => setFalla(true));
  }, [corre, modo]);

  const capa = "absolute inset-0 size-full scale-110 object-cover";
  return (
    <div
      ref={raizRef}
      role="img"
      aria-label={t("restaurantes.agenteVoz.llamada.esfera", { estado: t(`${ETIQUETA_MODO_ORB}.${modo}` as const) })}
      data-modo={modo}
      data-video={mueve && !falla && corre ? "visible" : "oculto"}
      data-volumen="0.000"
      className={`voz-orbe${className ? ` ${className}` : ""}`}
      style={{ width: size, height: size }}
    >
      {/* El anillo dice de quién es el turno sin depender solo del movimiento. */}
      <span aria-hidden="true" className={`absolute -inset-2 rounded-full border-2 ${modo === "error" ? "border-destructive" : modo === "hablando" ? "border-primary" : modo === "escuchando" ? "border-dashed border-primary" : "border-transparent"}`} />
      <span aria-hidden="true" className="absolute inset-0 overflow-hidden rounded-full bg-card shadow-[0_18px_40px_-18px_hsl(var(--primary)/0.55)] motion-safe:[transform:scale(calc(1+var(--vol)*0.12))]">
        <img src={`${BASE}.webp`} width={480} height={480} alt="" draggable={false} className={capa} />
        {mueve && !falla ? (
          <video ref={videoRef} muted loop playsInline preload="auto" tabIndex={-1} className={`${capa} transition-opacity duration-300 ${corre ? "opacity-100" : "opacity-0"}`} onError={() => setFalla(true)}>
            <source src={`${BASE}.webm`} type="video/webm" />
            <source src={`${BASE}.mp4`} type="video/mp4" />
          </video>
        ) : null}
      </span>
    </div>
  );
}
