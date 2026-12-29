// Cajon (480/640) y Modal (520) con UNA anatomia, la de Likida: cabecera 14/18, cuerpo 18 con scroll propio y pie 12/18 con acciones a la
// derecha. Radix Dialog: Esc, clic fuera y la X cierran; el foco queda atrapado, arranca en `[data-autofocus]` y vuelve al disparador.
import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "../../iconos.ts";
import { cn } from "../../lib/utils";
import { useRetornoFoco } from "../../lib/retorno-foco";
import { useT } from "../../i18n/proveedor";
import { comun } from "../../i18n/mensajes/comun.ts";

/** Anchos unicos de las superposiciones (px). Un ancho heredado se redondea al estandar con `tamanoDrawerPara`. */
export const ANCHOS_SUPERPOSICION = {
  drawer: { sm: 480, md: 480, lg: 640 },
  modal: { sm: 520, md: 520 },
  popover: 340,
} as const;
export type TamanoDrawer = keyof typeof ANCHOS_SUPERPOSICION.drawer;
export type TamanoModalPanel = keyof typeof ANCHOS_SUPERPOSICION.modal;

/** Ancho heredado en px -> tamano estandar mas cercano por arriba (lg si excede). */
export function tamanoDrawerPara(anchoPx: number): TamanoDrawer {
  if (anchoPx <= ANCHOS_SUPERPOSICION.drawer.sm) return "sm";
  if (anchoPx <= ANCHOS_SUPERPOSICION.drawer.md) return "md";
  return "lg";
}

const ANCHO_DRAWER: Record<TamanoDrawer, string> = {
  sm: "w-[min(480px,100vw)]",
  md: "w-[min(480px,100vw)]",
  lg: "w-[min(640px,100vw)]",
};
const ANCHO_MODAL: Record<TamanoModalPanel, string> = {
  sm: "w-[min(520px,calc(100vw-32px))]",
  md: "w-[min(520px,calc(100vw-32px))]",
};

const VELO = "velo fixed inset-0 z-50 data-[state=closed]:animate-overlay-out";

interface BaseProps {
  readonly open: boolean;
  readonly onOpenChange: (abierto: boolean) => void;
  /** Titulo (h2) y nombre accesible del panel. */
  readonly titulo: React.ReactNode;
  readonly subtitulo?: React.ReactNode;
  /** Acciones del pie, alineadas a la derecha (el primario al final). */
  readonly pie?: React.ReactNode;
  /** Nota opcional a la izquierda del pie. */
  readonly notaPie?: React.ReactNode;
  readonly children: React.ReactNode;
  readonly className?: string;
}

function enfocarInicial(e: Event, contenido: HTMLElement | null): void {
  const destino = contenido?.querySelector<HTMLElement>("[data-autofocus]");
  if (destino) {
    e.preventDefault();
    destino.focus();
  }
}

function Cabecera({ titulo, subtitulo }: { titulo: React.ReactNode; subtitulo?: React.ReactNode }) {
  return (
    <header className="capa-h shrink-0">
      <div className="min-w-0 flex-1">
        <DialogPrimitive.Title >{titulo}</DialogPrimitive.Title>
        {subtitulo !== undefined ? (
          <DialogPrimitive.Description >{subtitulo}</DialogPrimitive.Description>
        ) : null}
      </div>
      <DialogPrimitive.Close className="icon-btn relative after:absolute after:-inset-1 after:content-['']">
        <X aria-hidden="true" className="size-[18px]" strokeWidth={1.8} />
        <TextoCerrar />
      </DialogPrimitive.Close>
    </header>
  );
}

function Cuerpo({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto overscroll-contain p-[18px]">{children}</div>;
}

function Pie({ pie, notaPie }: { pie?: React.ReactNode; notaPie?: React.ReactNode }) {
  if (pie === undefined && notaPie === undefined) return null;
  return (
    <footer className="capa-f shrink-0 max-md:pb-[calc(0.75rem+var(--safe-area-bottom))]">
      {notaPie !== undefined ? <p className="mr-auto min-w-0 text-xs text-muted-foreground">{notaPie}</p> : null}
      {pie}
    </footer>
  );
}

export interface DrawerProps extends BaseProps {
  /** sm y md 480 · lg 640. @default "sm" */
  readonly tamano?: TamanoDrawer;
}

/** Cajon lateral derecho, de borde a borde y sin curva; en telefono, a todo el ancho. */
export function Drawer({ open, onOpenChange, titulo, subtitulo, pie, notaPie, tamano = "sm", children, className }: DrawerProps) {
  const contenido = React.useRef<HTMLDivElement>(null);
  const devolverFoco = useRetornoFoco(open);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={VELO} />
        <DialogPrimitive.Content
          ref={contenido}
          data-tamano={tamano}
          onOpenAutoFocus={(e) => enfocarInicial(e, contenido.current)}
          onCloseAutoFocus={devolverFoco}
          className={cn(
            "capa capa-cajon fixed z-50 flex flex-col overflow-hidden outline-none",
            // Pegado a la derecha y de alto completo en todos los anchos; en telefono ocupa toda la pantalla.
            "bottom-0 right-0 top-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-right-8",
            ANCHO_DRAWER[tamano],
            className,
          )}
          {...(subtitulo === undefined ? { "aria-describedby": undefined } : {})}
        >
          <Cabecera titulo={titulo} subtitulo={subtitulo} />
          <Cuerpo>{children}</Cuerpo>
          <Pie pie={pie} notaPie={notaPie} />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export interface ModalProps extends BaseProps {
  /** Un solo ancho: 520. */
  readonly tamano?: TamanoModalPanel;
}

/** Ventana centrada con la misma anatomia del Drawer (sin logo): confirmaciones y formularios cortos. */
export function Modal({ open, onOpenChange, titulo, subtitulo, pie, notaPie, tamano = "sm", children, className }: ModalProps) {
  const contenido = React.useRef<HTMLDivElement>(null);
  const devolverFoco = useRetornoFoco(open);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={VELO} />
        <DialogPrimitive.Content
          ref={contenido}
          data-tamano={tamano}
          onOpenAutoFocus={(e) => enfocarInicial(e, contenido.current)}
          onCloseAutoFocus={devolverFoco}
          className={cn(
            "capa capa-modal fixed inset-0 z-50 m-auto flex h-fit max-h-[92dvh] flex-col overflow-hidden outline-none data-[state=closed]:animate-modal-out",
            ANCHO_MODAL[tamano],
            className,
          )}
          {...(subtitulo === undefined ? { "aria-describedby": undefined } : {})}
        >
          <Cabecera titulo={titulo} subtitulo={subtitulo} />
          <Cuerpo>{children}</Cuerpo>
          <Pie pie={pie} notaPie={notaPie} />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Nombre accesible del boton de cierre, en el idioma de la consola. */
function TextoCerrar() {
  return <span className="sr-only">{useT(comun)("comun.cerrar")}</span>;
}
