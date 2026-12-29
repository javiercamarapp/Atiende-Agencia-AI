import { Mic, MicOff, PlayCircle, XCircle } from "lucide-react";
import { ChevronLeft } from "../../iconos.ts";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { KeyboardEvent as TecladoReact, ReactNode } from "react";
import { useT } from "../../i18n/proveedor";
import { restaurantesAgenteVoz } from "../../i18n/mensajes/restaurantes/agenteVoz.ts";
import { OrbeAgente } from "./OrbeAgente.js";
import { TranscripcionEnVivo } from "./TranscripcionEnVivo.js";
import { sesionActiva } from "./tipos.js";
import type { ModoOrb, VoiceSessionController } from "./tipos.js";

export interface VistaPreviaLlamadaProps {
  readonly controller: VoiceSessionController;
  readonly nombreAgente: string;
  readonly nombreSucursal: string;
  readonly onCerrar: () => void;
  /** Reemplaza el texto del chip de estado por modo (p. ej. «● Llamada en curso» en lugar de «● Escuchando»); el modo real sigue en `data-modo` y en el orbe. */
  readonly etiquetasChip?: Partial<Readonly<Record<ModoOrb, string>>>;
  /**
   * Si la llamada es una simulación (modo demo) se muestra una etiqueta visible: la
   * persona nunca debe confundirla con una llamada al agente real.
   */
  readonly etiquetaSimulacion?: string;
  /** Si no se puede iniciar (p. ej. el servicio no está disponible), motivo honesto que se muestra en vez del botón activo. */
  readonly motivoNoDisponible?: string;
  /**
   * Marco de contenido de escritorio (barra superior + pagina; `useMarcoShell`): si se pasa y la pantalla es de escritorio, la vista previa se monta ahi
   * y cubre TAMBIEN la barra superior, como el original (absolute inset-0 sobre todo el contenido). En movil (sin esa barra) queda en su sitio.
   */
  readonly portalEn?: HTMLElement | null;
  /** Contenido extra bajo el botón (avisos). */
  readonly pie?: ReactNode;
}

const CONSULTA_ESCRITORIO = "(min-width: 768px)";

/** `true`/`false` según el ancho de la ventana (reacciona al cambio de tamaño); `null` si el entorno no tiene matchMedia (pruebas). */
function useEscritorio(): boolean | null {
  return useSyncExternalStore(
    (aviso) => {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => undefined;
      const mq = window.matchMedia(CONSULTA_ESCRITORIO);
      mq.addEventListener("change", aviso);
      return () => mq.removeEventListener("change", aviso);
    },
    () => (typeof window.matchMedia === "function" ? window.matchMedia(CONSULTA_ESCRITORIO).matches : null),
    () => null,
  );
}

const ENFOCABLES = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Layout de la vista previa de llamada (pantalla completa): la esfera a la izquierda, transcripción y botón Iniciar/Terminar a la derecha.
 * Desacoplado del proveedor: solo consume un `VoiceSessionController`. En el teléfono: esfera de 180 px,
 * transcripción al centro y botón fijo abajo.
 */
export function VistaPreviaLlamada({ controller, nombreAgente, nombreSucursal, onCerrar, etiquetasChip, portalEn, etiquetaSimulacion, motivoNoDisponible, pie }: VistaPreviaLlamadaProps) {
  const t = useT(restaurantesAgenteVoz);
  const { estado, silenciado } = controller;
  const activa = sesionActiva(estado.modo);
  const conectando = estado.modo === "conectando";
  const bloqueada = Boolean(motivoNoDisponible) && !activa;
  const panel = useRef<HTMLDivElement>(null);
  const escritorio = useEscritorio();
  // Móvil: pantalla completa fija sobre TODO (cabecera y barra inferior incluidas), montada en <body>. Escritorio con marco del shell: cubre barra y página.
  const enBody = escritorio === false;
  // Se comporta como un dialogo: el foco entra al panel al abrirse, Tab no sale de el, Escape lo cierra (igual que "‹ Atrás") y al cerrarse
  // el foco vuelve al control que lo abrio (QA-restaurantes-R1-botones-09).
  const alCerrar = useRef(onCerrar);
  alCerrar.current = onCerrar;
  useEffect(() => {
    const previo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus();
    const alTeclear = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        alCerrar.current();
      }
    };
    document.addEventListener("keydown", alTeclear);
    return () => {
      document.removeEventListener("keydown", alTeclear);
      previo?.focus?.();
    };
  }, []);
  const atraparTab = (e: TecladoReact<HTMLDivElement>) => {
    if (e.key !== "Tab" || !panel.current) return;
    const items = Array.from(panel.current.querySelectorAll<HTMLElement>(ENFOCABLES));
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const primero = items[0]!;
    const ultimo = items[items.length - 1]!;
    const dentro = panel.current.contains(document.activeElement);
    if (e.shiftKey && (document.activeElement === primero || document.activeElement === panel.current || !dentro)) {
      e.preventDefault();
      ultimo.focus();
    } else if (!e.shiftKey && (document.activeElement === ultimo || !dentro)) {
      e.preventDefault();
      primero.focus();
    }
  };

  const alternar = () => {
    if (conectando || bloqueada) return;
    void (activa ? controller.terminar() : controller.iniciar());
  };

  const contenido = (
    <div
      ref={panel}
      role="dialog"
      aria-modal="true"
      aria-label={t("restaurantes.agenteVoz.llamada.dialogo", { agente: nombreAgente })}
      tabIndex={-1}
      onKeyDown={atraparTab}
      className={`voz-aparece ${enBody ? "fixed inset-0 z-50" : "absolute inset-0 z-50"} bg-background flex flex-col outline-none`}
      data-modo={estado.modo}
    >
      <header className="h-14 shrink-0 border-b border-border flex items-center justify-between px-4">
        <div className="flex items-center gap-3 min-w-0">
          <button type="button" onClick={onCerrar} className="toque inline-flex h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors shrink-0">
            <ChevronLeft aria-hidden="true" className="size-4" />
            {t("restaurantes.agenteVoz.llamada.atras")}
          </button>
          <span className="text-border shrink-0">|</span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground truncate">{nombreAgente}</p>
            <p className="text-xs text-muted-foreground truncate">{nombreSucursal}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {etiquetaSimulacion ? (
            <span className="rounded-full border border-warning/40 bg-warning-tint px-2.5 py-1 text-xs text-warning">{etiquetaSimulacion}</span>
          ) : null}
          <span
            data-testid="chip-estado"
            className={`whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold ${
              estado.modo === "error" ? "text-destructive border-destructive/30 bg-destructive/10" : activa ? "text-primary border-primary/30 bg-primary/10" : "text-muted-foreground border-border"
            }`}
          >
            {etiquetasChip?.[estado.modo] ?? t(`restaurantes.agenteVoz.llamada.chip.${estado.modo}` as const)}
          </span>
        </div>
      </header>

      <div className="flex-1 flex flex-col md:flex-row min-h-0">
        <div className="relative flex shrink-0 items-center justify-center bg-card py-9 md:min-h-0 md:flex-[3] md:py-0">
          <button
            type="button"
            onClick={alternar}
            disabled={bloqueada}
            title={t(activa ? "restaurantes.agenteVoz.llamada.terminar" : "restaurantes.agenteVoz.llamada.iniciar")}
            aria-label={t(activa ? "restaurantes.agenteVoz.llamada.terminar" : "restaurantes.agenteVoz.llamada.iniciar")}
            className="relative rounded-full outline-none focus-visible:ring-4 focus-visible:ring-ring disabled:opacity-60"
          >
            <OrbeAgente modo={estado.modo} volumenEntrada={estado.volumenEntrada} volumenSalida={estado.volumenSalida} size={enBody ? 180 : 240} />
          </button>
        </div>

        <div className="flex-1 md:flex-[2] md:border-l border-t md:border-t-0 border-border flex flex-col min-h-0">
          <div className="flex-1 min-h-0 overflow-auto px-5 py-6">
            <TranscripcionEnVivo
              lineas={estado.transcripcion}
              vacio={
                <div className="h-full flex flex-col items-center justify-center text-center">
                  <div className="w-9 h-9 rounded-full bg-muted flex items-center justify-center mb-3">
                    <Mic className="w-4 h-4 text-muted-foreground" strokeWidth={1.75} />
                  </div>
                  <p className="text-sm font-medium text-foreground mb-1">{t(activa ? "restaurantes.agenteVoz.llamada.iniciada" : "restaurantes.agenteVoz.llamada.sinLlamada")}</p>
                  <p className="text-xs text-muted-foreground max-w-60 leading-snug">
                    {t(activa ? "restaurantes.agenteVoz.llamada.esperando" : "restaurantes.agenteVoz.llamada.toca")}
                  </p>
                </div>
              }
            />
          </div>

          {estado.error ? (
            <div role="alert" className="mx-4 mb-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {estado.error.mensaje}
              {estado.error.recuperable ? <span className="block text-xs opacity-80 mt-0.5">{t("restaurantes.agenteVoz.llamada.puedesReintentar")}</span> : null}
            </div>
          ) : null}
          {bloqueada ? (
            <p role="status" className="mx-4 mb-3 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
              {motivoNoDisponible}
            </p>
          ) : null}
          {pie}

          <div className="flex items-center gap-2 border-t border-border p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
            {activa ? (
              <button
                type="button"
                onClick={() => controller.silenciar(!silenciado)}
                aria-pressed={silenciado}
                aria-label={t(silenciado ? "restaurantes.agenteVoz.llamada.activarMicrofono" : "restaurantes.agenteVoz.llamada.silenciar")}
                title={t(silenciado ? "restaurantes.agenteVoz.llamada.activarMicrofono" : "restaurantes.agenteVoz.llamada.silenciar")}
                className="h-12 w-12 shrink-0 rounded-full border border-border flex items-center justify-center text-foreground hover:bg-muted transition-colors"
              >
                {silenciado ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
            ) : null}
            <button
              type="button"
              onClick={alternar}
              disabled={conectando || bloqueada}
              className={`toque flex-1 flex items-center justify-center gap-2 h-12 rounded-full text-sm font-semibold transition-colors disabled:opacity-50 ${
                activa ? "bg-destructive text-destructive-foreground hover:opacity-90" : "bg-primary text-primary-foreground hover:opacity-90"
              }`}
            >
              {activa ? <XCircle className="w-4 h-4" /> : <PlayCircle className="w-4 h-4" />}
              {t(conectando ? "restaurantes.agenteVoz.llamada.chip.conectando" : activa ? "restaurantes.agenteVoz.llamada.terminar" : estado.modo === "error" ? "restaurantes.agenteVoz.llamada.reintentar" : "restaurantes.agenteVoz.llamada.iniciar")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
  if (enBody) return createPortal(contenido, document.body);
  return escritorio && portalEn ? createPortal(contenido, portalEn) : contenido;
}
