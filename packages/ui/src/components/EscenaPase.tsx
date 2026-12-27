import { useEffect, useRef, useState } from "react";
import { Pause, RotateCcw } from "lucide-react";
import { cn } from "../lib/utils";
import { useEntradaUnica } from "../lib/entrada-unica";
import { useT } from "../i18n/proveedor";
import { datos } from "../i18n/mensajes/datos.ts";

const BASE = "/media/cocina-a-puerta";

/** Pantalla de 700 px o más, sin movimiento reducido y sin ahorro de datos: solo entonces se descarga el video. */
function puedeVideo(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  const red = (navigator as Navigator & { readonly connection?: { readonly saveData?: boolean } }).connection;
  return !red?.saveData && window.matchMedia("(min-width: 700px)").matches && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * De la cocina a la puerta del cliente: una vuelta, muda, una vez por sesión. La imagen fija (el cuadro final) ocupa siempre el mismo
 * lugar; el video se monta encima solo si conviene pedirlo y, si falla, la imagen se queda.
 */
export function EscenaPase({ className, alTerminar }: { readonly className?: string; /** Una vez: al acabar el video, o en seguida si aquí no se reproduce. */ readonly alTerminar?: () => void }) {
  const t = useT(datos);
  const { animar } = useEntradaUnica("escena:cocina-a-puerta");
  const [primera] = useState(animar);
  const caja = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [apto, setApto] = useState(false);
  const [pedido, setPedido] = useState(false);
  const [anda, setAnda] = useState(false);
  const [cuadro, setCuadro] = useState(false);
  const avisar = useRef(alTerminar);
  avisar.current = alTerminar;
  const parar = () => {
    setAnda(false);
    setCuadro(false);
    avisar.current?.();
  };
  // Sin video (teléfono, movimiento reducido, ya visto en esta sesión) no hay nada que esperar; con video, tampoco más de la cuenta.
  useEffect(() => {
    if (!avisar.current) return undefined;
    const id = setTimeout(() => avisar.current?.(), primera && puedeVideo() ? 8000 : 0);
    return () => clearTimeout(id);
  }, [primera]);

  useEffect(() => {
    const revisar = () => {
      const si = puedeVideo();
      setApto(si);
      if (!si) {
        setPedido(false);
        setAnda(false);
        setCuadro(false);
      }
    };
    revisar();
    if (typeof window.matchMedia !== "function") return undefined;
    const reglas = [window.matchMedia("(min-width: 700px)"), window.matchMedia("(prefers-reduced-motion: reduce)")];
    for (const r of reglas) r.addEventListener?.("change", revisar);
    return () => {
      for (const r of reglas) r.removeEventListener?.("change", revisar);
    };
  }, []);

  // Diferido: se pide cuando la escena entra en pantalla, y solo la primera vez de la sesión.
  useEffect(() => {
    const el = caja.current;
    if (!apto || !primera || !el) return undefined;
    if (typeof IntersectionObserver === "undefined") {
      setPedido(true);
      return undefined;
    }
    const ojo = new IntersectionObserver((e) => {
      if (!e.some((x) => x.isIntersecting)) return;
      setPedido(true);
      ojo.disconnect();
    }, { threshold: 0.4 });
    ojo.observe(el);
    return () => ojo.disconnect();
  }, [apto, primera]);

  const alternar = () => {
    if (anda) {
      video.current?.pause();
      return;
    }
    const v = video.current;
    if (!v) {
      setPedido(true);
      return;
    }
    v.currentTime = 0;
    void v.play()?.catch(() => setAnda(false));
  };

  return (
    <div className={className}>
    <div ref={caja} className="escena-pase" data-testid="escena-pase">
      <img src={`${BASE}.webp`} width={1280} height={720} alt="" loading="lazy" decoding="async" draggable={false} />
      {apto && pedido ? (
        <video ref={video} muted playsInline autoPlay preload="auto" aria-hidden="true" tabIndex={-1} data-visible={cuadro || undefined} onPlay={() => setAnda(true)} onPlaying={() => setCuadro(true)} onPause={() => setAnda(false)} onEnded={parar} onError={parar}>
          <source src={`${BASE}.mp4`} type="video/mp4" />
          <source src={`${BASE}.webm`} type="video/webm" />
        </video>
      ) : null}
    </div>
      {apto ? (
        <button type="button" className="escena-pase-ctl !static mt-2" onClick={alternar}>
          {anda ? <Pause aria-hidden="true" /> : <RotateCcw aria-hidden="true" />}
          {t(anda ? "datos.escena.pausar" : "datos.escena.repetir")}
        </button>
      ) : null}
    </div>
  );
}
