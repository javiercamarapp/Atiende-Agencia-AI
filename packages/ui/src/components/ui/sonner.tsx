import * as React from "react";
import { OctagonAlert } from "lucide-react";
import { AlertTriangle, CheckCircle2, Info, X } from "../../iconos.ts";
import { Toaster as Sonner, toast } from "sonner";
import { IconoDeCarga } from "../CargandoDelegado";
import { leerIdioma } from "../../lib/idioma";
import { traducir } from "../../i18n/traducir.ts";
import { comun } from "../../i18n/mensajes/comun.ts";
import { registrarModuloEs } from "../../i18n/mensajes/index.ts";

type ToasterProps = React.ComponentProps<typeof Sonner>;

// Aviso emergente de Likida: pildora oscura con icono y texto blancos. El tono lo dicen el icono y las palabras, no el fondo. Unico
// componente detras de cada toast() de la app.
//
// Tema: antes `theme="system"` (seguia solo al sistema operativo e ignoraba el
// ThemeSelector). Ahora sigue la clase `dark` de <html>, la misma que alterna
// el ThemeSelector (que ya resuelve "sistema" contra prefers-color-scheme).
function useTemaOscuro(): "light" | "dark" {
  const leer = () => (typeof document !== "undefined" && document.documentElement.classList.contains("dark") ? "dark" : "light");
  const [tema, setTema] = React.useState<"light" | "dark">(leer);
  React.useEffect(() => {
    setTema(leer());
    const obs = new MutationObserver(() => setTema(leer()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);
  return tema;
}

// Anuncio: sonner anuncia cada toast por su region aria-live="polite" (incluidos los errores); no se intenta forzar "assertive":
// sonner 1.7 no lo ofrece por toast y duplicar el texto en otra region rompia lectores de pantalla y pruebas.

/** Limite de toasts apilados a la vez (los demas esperan; sonner los pliega). */
export const TOASTS_VISIBLES = 3;

const Toaster = ({ ...props }: ToasterProps) => {
  const tema = useTemaOscuro();
  return (
    <Sonner
      theme={tema}
      closeButton
      position="bottom-right"
      visibleToasts={TOASTS_VISIBLES}
      duration={DURACION_NOTIFY_MS.success}
      gap={10}
      offset={20}
      className="toaster group"
      style={{ fontFamily: "var(--font-sans)" }}
      aria-live="polite"
      icons={{
        success: <CheckCircle2 aria-hidden="true" className="size-5" strokeWidth={1.75} />,
        info: <Info aria-hidden="true" className="size-5" strokeWidth={1.75} />,
        warning: <AlertTriangle aria-hidden="true" className="size-5" strokeWidth={1.75} />,
        error: <OctagonAlert aria-hidden="true" className="size-5" strokeWidth={1.75} />,
        loading: <IconoDeCarga cargando className="size-5 motion-reduce:animate-none" strokeWidth={1.75} />,
        close: <X aria-hidden="true" className="size-3.5" strokeWidth={2} />,
      }}
      toastOptions={{
        classNames: {
          // Pildora oscura de Likida: radio 12, relleno 10/14, 14 px 600 y sin barra de autocierre.
          toast:
            "group toast group-[.toaster]:w-auto group-[.toaster]:min-w-[220px] group-[.toaster]:max-w-[min(420px,calc(100vw-2rem))] group-[.toaster]:items-center group-[.toaster]:gap-2.5 group-[.toaster]:rounded-[12px] group-[.toaster]:border-0 group-[.toaster]:!bg-[var(--oscuro)] group-[.toaster]:px-3.5 group-[.toaster]:py-2.5 group-[.toaster]:!text-white group-[.toaster]:shadow-elevated",
          title: "group-[.toast]:text-sm group-[.toast]:font-semibold group-[.toast]:leading-snug",
          description: "group-[.toast]:mt-0.5 group-[.toast]:text-xs group-[.toast]:leading-snug group-[.toast]:!text-white/80",
          icon: "group-[.toast]:size-5 group-[.toast]:shrink-0",
          actionButton:
            "group-[.toast]:h-8 group-[.toast]:rounded-full group-[.toast]:!bg-white group-[.toast]:px-3 group-[.toast]:text-xs group-[.toast]:font-semibold group-[.toast]:!text-[var(--accent-h)]",
          cancelButton: "group-[.toast]:h-8 group-[.toast]:rounded-full group-[.toast]:!bg-white/15 group-[.toast]:px-3 group-[.toast]:text-xs group-[.toast]:!text-white",
          closeButton: "group-[.toast]:border-border group-[.toast]:bg-card group-[.toast]:text-muted-foreground group-[.toast]:hover:bg-canvas",
          // Sonner define su propio color de texto por defecto en [data-title]/
          // [data-description] (sobrevive a heredar el color del contenedor) -- se
          // fuerza aqui con selectores de descendiente.
          error: "[&_[data-icon]]:text-white",
        },
      }}
      {...props}
    />
  );
};

// ---- notify -------------------------------------------------------------
// API de feedback efimero de DS v2 (4.4/4.5): exito/aviso/error/info + deshacer.
// Duraciones: 4 s exito/info, 6 s aviso, 8 s error; con accion (`deshacer`)
// el toast se queda hasta que la persona decida (persist) -- el boton de
// cerrar siempre esta visible.
export interface NotifyDeshacer {
  /** @default "Deshacer" */
  readonly etiqueta?: string;
  readonly onClick: () => void;
}

export interface NotifyOpciones {
  readonly description?: string;
  /** Milisegundos; sustituye a la duracion por tipo. `Infinity` = persistente. */
  readonly duracion?: number;
  readonly deshacer?: NotifyDeshacer;
  /** Accion secundaria con otra etiqueta (p. ej. "Ver"); como `deshacer`, deja el toast hasta que se decida. */
  readonly accion?: NotifyDeshacer;
  readonly id?: string | number;
}

export const DURACION_NOTIFY_MS = { success: 4000, info: 4000, warning: 6000, error: 8000 } as const;

type TipoNotify = keyof typeof DURACION_NOTIFY_MS;

function opcionesSonner(tipo: TipoNotify, o: NotifyOpciones | undefined) {
  registrarModuloEs(comun);
  const accion = o?.deshacer ?? o?.accion;
  const duration = o?.duracion ?? (accion ? Infinity : DURACION_NOTIFY_MS[tipo]);
  return {
    id: o?.id,
    description: o?.description,
    duration,
    action: accion ? { label: accion.etiqueta ?? traducir(leerIdioma(), o?.deshacer ? "comun.deshacer" : "comun.ver"), onClick: accion.onClick } : undefined,
  };
}

export const notify = {
  success: (mensaje: string, o?: NotifyOpciones) => toast.success(mensaje, opcionesSonner("success", o)),
  warning: (mensaje: string, o?: NotifyOpciones) => toast.warning(mensaje, opcionesSonner("warning", o)),
  error: (mensaje: string, o?: NotifyOpciones) => {
    return toast.error(mensaje, opcionesSonner("error", o));
  },
  /** Toast persistente de "cargando" (sin barra); se reemplaza con el mismo `id`. */
  cargando: (mensaje: string, o?: Pick<NotifyOpciones, "description" | "id">) =>
    toast.loading(mensaje, { id: o?.id, description: o?.description }),
  info: (mensaje: string, o?: NotifyOpciones) => toast.info(mensaje, opcionesSonner("info", o)),
  /** Toast de progreso: cargando -> exito/error segun resuelva la promesa. */
  promise: <T,>(
    promesa: Promise<T>,
    mensajes: { readonly cargando: string; readonly exito: string | ((v: T) => string); readonly error: string | ((e: unknown) => string) },
  ) => {
    toast.promise(promesa, { loading: mensajes.cargando, success: mensajes.exito, error: mensajes.error });
    return promesa;
  },
  dismiss: (id?: string | number) => toast.dismiss(id),
};

export { Toaster, toast };
