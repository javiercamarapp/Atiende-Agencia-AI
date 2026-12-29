// Selector de voz: lista con búsqueda, avatar animado y botón de muestra, sobre el
// catálogo ESTÁTICO de voces predefinidas de Gemini Live. Sin clonación, sin "Mis
// voces", sin diseño de voz y sin filtros de género/acento (el proveedor no los
// publica). El avatar y su animación vienen del panel original; el giro ahora es
// CSS (.voz-avatar-gira) en vez de framer-motion.
import { useEffect, useRef, useState } from "react";
import { PlayCircle, XCircle } from "lucide-react";
import { CheckCircle2, Search } from "@atiende/ui/iconos";
import { useT } from "@atiende/ui";
import { restaurantesAgenteVoz } from "@atiende/ui/i18n/restaurantes/agenteVoz";
import { CATALOGO_VOCES, filtrarVoces, urlMuestraVoz } from "../lib/voz-catalogo.ts";
import type { VozCatalogo } from "../lib/voz-catalogo.ts";

/** Subconjunto de HTMLAudioElement que usa el selector (facilita probar sin reproducir audio real). */
export interface MuestraAudio {
  play(): Promise<void> | void;
  pause(): void;
  onended: ((ev: Event) => void) | null;
  onerror: ((ev: Event | string) => void) | null;
}

export interface SelectorVozProps {
  readonly vozId: string | null;
  readonly onElegir: (id: string) => void;
  /** Base para resolver las muestras (`import.meta.env.BASE_URL`). */
  readonly baseUrl: string;
  readonly crearAudio?: (url: string) => MuestraAudio;
}

/** Fondo cónico del avatar de una voz: 8 giros fijos (cada clase completa debe aparecer literal para que Tailwind la genere) que
 * se eligen de forma determinista a partir del id, en lugar de un `style` con un ángulo calculado. Solo usa tokens de color. */
const AVATARES_BASE = [
  "bg-[conic-gradient(from_0deg,hsl(var(--primary)),hsl(var(--info)),hsl(var(--primary)))]",
  "bg-[conic-gradient(from_45deg,hsl(var(--primary)),hsl(var(--info)),hsl(var(--primary)))]",
  "bg-[conic-gradient(from_90deg,hsl(var(--primary)),hsl(var(--info)),hsl(var(--primary)))]",
  "bg-[conic-gradient(from_135deg,hsl(var(--primary)),hsl(var(--info)),hsl(var(--primary)))]",
  "bg-[conic-gradient(from_180deg,hsl(var(--primary)),hsl(var(--info)),hsl(var(--primary)))]",
  "bg-[conic-gradient(from_225deg,hsl(var(--primary)),hsl(var(--info)),hsl(var(--primary)))]",
  "bg-[conic-gradient(from_270deg,hsl(var(--primary)),hsl(var(--info)),hsl(var(--primary)))]",
  "bg-[conic-gradient(from_315deg,hsl(var(--primary)),hsl(var(--info)),hsl(var(--primary)))]",
] as const;
const AVATARES_BRILLO = [
  "bg-[conic-gradient(from_0deg,transparent,hsl(var(--primary-foreground)/0.19),transparent)]",
  "bg-[conic-gradient(from_45deg,transparent,hsl(var(--primary-foreground)/0.19),transparent)]",
  "bg-[conic-gradient(from_90deg,transparent,hsl(var(--primary-foreground)/0.19),transparent)]",
  "bg-[conic-gradient(from_135deg,transparent,hsl(var(--primary-foreground)/0.19),transparent)]",
  "bg-[conic-gradient(from_180deg,transparent,hsl(var(--primary-foreground)/0.19),transparent)]",
  "bg-[conic-gradient(from_225deg,transparent,hsl(var(--primary-foreground)/0.19),transparent)]",
  "bg-[conic-gradient(from_270deg,transparent,hsl(var(--primary-foreground)/0.19),transparent)]",
  "bg-[conic-gradient(from_315deg,transparent,hsl(var(--primary-foreground)/0.19),transparent)]",
] as const;

function giroAvatar(semilla: number, tabla: readonly string[]): string {
  return tabla[Math.abs(semilla) % tabla.length]!;
}

function audioPorDefecto(url: string): MuestraAudio {
  return new Audio(url);
}

export function SelectorVoz({ vozId, onElegir, baseUrl, crearAudio = audioPorDefecto }: SelectorVozProps) {
  const t = useT(restaurantesAgenteVoz);
  const [busqueda, setBusqueda] = useState("");
  const [voceandoId, setVoceandoId] = useState<string | null>(null);
  const [errorMuestra, setErrorMuestra] = useState<string | null>(null);
  const audioRef = useRef<MuestraAudio | null>(null);

  // La voz con la que se abrió va primero; al elegir otra la lista no se mueve bajo el puntero.
  const [primera] = useState(vozId);
  const filtradas = [...filtrarVoces(CATALOGO_VOCES, busqueda)].sort((a, b) => Number(b.id === primera) - Number(a.id === primera));

  function detener() {
    const a = audioRef.current;
    audioRef.current = null;
    if (a) {
      a.onended = null;
      a.onerror = null;
      try {
        a.pause();
      } catch {
        // nada que detener
      }
    }
    setVoceandoId(null);
  }

  // Cierra la muestra si el selector se desmonta (cambio de pestaña).
  useEffect(
    () => () => {
      const a = audioRef.current;
      audioRef.current = null;
      if (a) {
        a.onended = null;
        a.onerror = null;
        try {
          a.pause();
        } catch {
          // nada que detener
        }
      }
    },
    [],
  );

  function alternarMuestra(voz: VozCatalogo) {
    if (voceandoId === voz.id) {
      detener();
      return;
    }
    detener();
    setErrorMuestra(null);
    const audio = crearAudio(urlMuestraVoz(baseUrl, voz.id));
    const falla = () => {
      if (audioRef.current !== audio) return;
      audioRef.current = null;
      setVoceandoId(null);
      setErrorMuestra(t("restaurantes.agenteVoz.selector.muestraNoDisponible", { nombre: voz.nombre }));
    };
    audioRef.current = audio;
    audio.onended = () => {
      if (audioRef.current !== audio) return;
      audioRef.current = null;
      setVoceandoId(null);
    };
    audio.onerror = falla;
    setVoceandoId(voz.id);
    try {
      const r = audio.play();
      if (r && typeof r.catch === "function") void r.catch(falla);
    } catch {
      falla();
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <p className="text-sm font-medium text-foreground">
          {t("restaurantes.agenteVoz.selector.titulo", { n: String(filtradas.length), total: String(CATALOGO_VOCES.length) })}
        </p>
      </div>
      <p className="text-xs text-muted-foreground mb-2">{t("restaurantes.agenteVoz.selector.nota")}</p>
      <div className="flex items-center gap-1.5 h-8 card px-2.5 mb-2 max-md:h-11">
        <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        <input
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder={t("restaurantes.agenteVoz.selector.buscar")}
          aria-label={t("restaurantes.agenteVoz.selector.buscarEtiqueta")}
          className="h-full w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground"
        />
      </div>
      {errorMuestra ? (
        <p role="status" className="mb-2 text-xs text-muted-foreground">
          {errorMuestra}
        </p>
      ) : null}
      <ul className="grid max-h-80 gap-2 overflow-auto p-0.5 sm:grid-cols-2 lg:grid-cols-3" aria-label={t("restaurantes.agenteVoz.selector.lista")}>
        {filtradas.map((v) => {
          const elegida = vozId === v.id;
          const sonando = voceandoId === v.id;
          return (
            <li key={v.id} data-voz={v.id} aria-selected={elegida} className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 ${elegida ? "border-primary bg-primary/10" : "border-border hover:bg-muted"}`}>
              <button
                type="button"
                onClick={() => alternarMuestra(v)}
                aria-label={t(sonando ? "restaurantes.agenteVoz.selector.detener" : "restaurantes.agenteVoz.selector.escuchar", { nombre: v.nombre })}
                className={`relative w-8 h-8 max-md:w-11 max-md:h-11 rounded-full shrink-0 overflow-hidden flex items-center justify-center ${giroAvatar(v.id.charCodeAt(0) * 37, AVATARES_BASE)}`}
              >
                <span
                  aria-hidden
                  data-girando={sonando ? "true" : "false"}
                  className={`absolute inset-0 ${giroAvatar(v.id.charCodeAt(1) * 53, AVATARES_BRILLO)} ${sonando ? "voz-avatar-gira" : ""}`}
                />
                <span className="relative z-10 text-primary-foreground">{sonando ? <XCircle className="w-3.5 h-3.5" /> : <PlayCircle className="w-3.5 h-3.5" />}</span>
              </button>
              <button type="button" onClick={() => onElegir(v.id)} className="min-w-0 flex-1 text-left max-md:min-h-11" aria-label={t("restaurantes.agenteVoz.selector.elegir", { nombre: v.nombre })}>
                <span className="block text-sm text-foreground truncate">{v.nombre}</span>
                <span className="block text-xs text-muted-foreground truncate">{v.tono}</span>
              </button>
              {elegida ? <CheckCircle2 className="w-4 h-4 text-primary shrink-0" aria-label={t("restaurantes.agenteVoz.vozElegida")} /> : null}
            </li>
          );
        })}
        {filtradas.length === 0 ? <li className="text-xs text-muted-foreground p-3">{t("restaurantes.agenteVoz.selector.sinResultados")}</li> : null}
      </ul>
    </div>
  );
}
