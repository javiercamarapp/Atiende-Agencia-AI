import * as React from "react";
import { X } from "lucide-react";

import { cn } from "../lib/utils";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { useT } from "../i18n/proveedor";
import { comun } from "../i18n/mensajes/comun.ts";
import { datos } from "../i18n/mensajes/datos.ts";

export interface FormDialogPaso {
  readonly id: string;
  readonly etiqueta: string;
}

export interface FormDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Titulo (riel izquierdo en escritorio, cabecera en movil). Es el nombre accesible del dialogo. */
  readonly titulo: string;
  /** Texto secundario; se asocia como descripcion accesible. */
  readonly subtitulo?: string;
  /** Lo que ayuda a decidir (valor actual, vista previa, lo que falta): bajo el titulo en escritorio; en movil, arriba del formulario y de 120 px como maximo. */
  readonly contexto?: React.ReactNode;
  /** El contexto se ve entero también en teléfono: cuando recortarlo escondería a qué afecta la acción. */
  readonly contextoCompleto?: boolean;
  /** Pasos de un formulario multi-paso real. Omitir en formularios de un solo paso. */
  readonly pasos?: readonly FormDialogPaso[];
  readonly pasoActivo?: string;
  readonly children: React.ReactNode;
  /** Botones al pie. Si se omite se arma un boton primario con `onGuardar`/`guardando`. */
  readonly footer?: React.ReactNode;
  /** Con handler, el contenido va dentro de un <form>: Enter en un campo tambien guarda. */
  readonly onGuardar?: () => void;
  readonly guardando?: boolean;
  readonly textoBotonGuardar?: string;
  readonly guardarDeshabilitado?: boolean;
  /** Solo distingue lo que lleva tabla o vista previa (`max-w-3xl` o mas: 640 px) del resto (520 px, el ancho unico de Likida). */
  readonly anchoClase?: string;
  readonly altoMinimoClase?: string;
  /** No permite cerrar con Escape, clic fuera ni la "x" (operacion en curso). */
  readonly bloquearCierre?: boolean;
}

/** En teléfono el contexto se recorta a 120 px y se desplaza: solo entonces entra en el orden del teclado. Un cuadro después, para que el foco con que
 *  abre el diálogo siga yendo al formulario. */
function alcanzableSiSeDesplaza(el: HTMLDivElement | null): void {
  if (el)
    requestAnimationFrame(() => {
      if (el.scrollHeight <= el.clientHeight + 1) return;
      el.setAttribute("tabindex", "0");
      el.setAttribute("data-recortado", "");
    });
}

const CON_TABLA = /max-w-[3-7]xl/;

/**
 * Dialogo de formulario: UNA columna, como el modal de Likida. Cabecera (titulo, subtitulo y cerrar), cuerpo que se desplaza y pie con
 * Cancelar + accion siempre a la vista. Foco atrapado, Escape y clic fuera cierran (salvo `bloquearCierre`), titulo y subtitulo por ARIA.
 */
export function FormDialog({
  open,
  onOpenChange,
  titulo,
  subtitulo,
  contexto,
  contextoCompleto = false,
  pasos,
  pasoActivo,
  children,
  footer,
  onGuardar,
  guardando = false,
  textoBotonGuardar: textoBotonGuardarProp,
  guardarDeshabilitado = false,
  anchoClase,
  altoMinimoClase,
  bloquearCierre = false,
}: FormDialogProps) {
  const t = useT(comun, datos);
  const textoBotonGuardar = textoBotonGuardarProp ?? t("datos.guardarCambios");
  const indiceActivo = pasos ? pasos.findIndex((p) => p.id === pasoActivo) : -1;

  const pie =
    footer ?? (
      <>
        {bloquearCierre && !guardando ? null : (
          <Button type="button" variant="outline" disabled={guardando} onClick={() => onOpenChange(false)}>
            {t("comun.cancelar")}
          </Button>
        )}
        <Button type={onGuardar ? "submit" : "button"} loading={guardando} disabled={guardando || guardarDeshabilitado}>
          {guardando ? t("datos.guardando") : textoBotonGuardar}
        </Button>
      </>
    );

  const cuerpo = (
    <>
      <div className={cn("flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto overscroll-contain p-[18px]", altoMinimoClase)}>
        {contexto ? (
          <div data-testid="form-dialog-contexto" ref={alcanzableSiSeDesplaza} className={cn("nota min-w-0 shrink-0 text-ui text-foreground", !contextoCompleto && "max-md:max-h-[120px] max-md:overflow-y-auto")}>
            {contexto}
          </div>
        ) : null}
        <div className="min-w-0">{children}</div>
      </div>
      <div className="capa-f shrink-0">{pie}</div>
    </>
  );

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onOpenChange(false); }}>
      <DialogContent
        hideDefaultClose
        // Filas acotadas: el contenido se desplaza dentro y el pie con «Guardar» siempre queda a la vista.
        className={cn(CON_TABLA.test(anchoClase ?? "") ? "max-w-[640px]" : "max-w-[520px]", "flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0")}
        onInteractOutside={bloquearCierre ? (e) => e.preventDefault() : undefined}
        onEscapeKeyDown={bloquearCierre ? (e) => e.preventDefault() : undefined}
      >
        <header className="capa-h shrink-0 pr-14">
          <div className="min-w-0 flex-1">
            <DialogTitle>{titulo}</DialogTitle>
            <DialogDescription className={subtitulo ? undefined : "sr-only"}>{subtitulo ?? titulo}</DialogDescription>
            {pasos && pasos.length > 0 && indiceActivo >= 0 ? (
              <>
                <ol className="mt-2 flex gap-1.5" aria-label={t("datos.pasos")}>
                  {pasos.map((p, i) => (
                    <li key={p.id} aria-current={i === indiceActivo ? "step" : undefined} className={cn("h-1 flex-1 rounded-full", i <= indiceActivo ? "bg-primary" : "bg-border")}>
                      <span className="sr-only">{p.etiqueta}</span>
                    </li>
                  ))}
                </ol>
                <p className="mt-1.5">{t("datos.pasoDe", { actual: indiceActivo + 1, total: pasos.length, etiqueta: pasos[indiceActivo]?.etiqueta ?? "" })}</p>
              </>
            ) : null}
          </div>
        </header>
        {onGuardar ? (
          <form
            className="flex min-h-0 min-w-0 flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              if (!guardando && !guardarDeshabilitado) onGuardar();
            }}
          >
            {cuerpo}
          </form>
        ) : (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">{cuerpo}</div>
        )}
        {/* Despues del contenido en el DOM: el foco inicial cae en el primer campo, no en la x (que sigue arriba a la derecha por ser absoluta). */}
        {!bloquearCierre && (
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label={t("comun.cerrar")}
            className="icon-btn absolute right-3 top-2.5 z-10"
          >
            <X aria-hidden="true" className="size-[18px]" strokeWidth={1.8} />
          </button>
        )}
      </DialogContent>
    </Dialog>
  );
}
