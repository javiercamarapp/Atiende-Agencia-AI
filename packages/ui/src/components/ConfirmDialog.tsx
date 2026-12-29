import * as React from "react";
import { cn } from "../lib/utils";
import { AlertTriangle, HelpCircle } from "../iconos.ts";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Button } from "./ui/button";
import { IconoDeCarga } from "./CargandoDelegado";
import { FormField } from "./ui/form-field";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { useT } from "../i18n/proveedor";
import { comun } from "../i18n/mensajes/comun.ts";
import { traductorActivo } from "../i18n/traductor-activo.ts";

const tr = traductorActivo(comun);

export type ConfirmTono = "default" | "danger";

/**
 * Campo de texto dentro de la confirmacion: sustituye a `window.prompt` (motivos,
 * notas). El boton de confirmar queda deshabilitado mientras el valor no valide.
 */
export interface ConfirmCampo {
  readonly etiqueta: string;
  readonly ayuda?: string;
  readonly placeholder?: string;
  /** Textarea en lugar de input de una linea. */
  readonly multilinea?: boolean;
  /** Fecha y hora con el selector del navegador (solo de una línea). El valor es `AAAA-MM-DDTHH:mm`, hora local. */
  readonly tipo?: "text" | "datetime-local";
  /** Si es true (por defecto), el texto no puede quedar vacio (se recorta con trim). */
  readonly requerido?: boolean;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly valorInicial?: string;
  /** Validacion propia: devuelve el mensaje de error o null/undefined si es valido. */
  readonly validar?: (valor: string) => string | null | undefined;
}

export interface ConfirmDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly titulo: string;
  readonly descripcion?: React.ReactNode;
  readonly tono?: ConfirmTono;
  /** @default "Confirmar" */
  readonly confirmar?: string;
  /** @default "Cancelar" */
  readonly cancelar?: string;
  readonly campo?: ConfirmCampo;
  /** Botones de 56 dp (`h-14`) para pantallas tactiles de uso con una mano (p. ej. el chofer en la calle). @default false */
  readonly botonesGrandes?: boolean;
  /**
   * Se llama al confirmar con el texto recortado (si hay `campo`). Si devuelve una
   * promesa, el dialogo queda abierto con el boton en `loading` hasta que termine;
   * si la promesa se rechaza, queda abierto (quien llama avisa el error con `notify`).
   */
  readonly onConfirm: (valor?: string) => void | Promise<void>;
}

/** Mensaje de error del valor, o null si es valido. Exportado para probarlo y reusarlo. */
export function validarCampoConfirm(campo: ConfirmCampo, valor: string): string | null {
  const limpio = valor.trim();
  const requerido = campo.requerido ?? true;
  if (requerido && limpio.length === 0) return tr("comun.campo.obligatorio", { campo: campo.etiqueta });
  if (limpio.length > 0 && campo.minLength !== undefined && limpio.length < campo.minLength) {
    return tr("comun.campo.minimo", { campo: campo.etiqueta, n: campo.minLength });
  }
  if (campo.maxLength !== undefined && limpio.length > campo.maxLength) {
    return tr("comun.campo.maximo", { campo: campo.etiqueta, n: campo.maxLength });
  }
  return campo.validar?.(limpio) ?? null;
}

/**
 * Confirmacion modal (AlertDialog de Radix: foco atrapado, Escape cancela, role
 * "alertdialog"). Sustituye a `window.confirm` / `window.prompt`. Con `tono="danger"`
 * el boton de confirmar es el de peligro de Likida (tinte + texto destructivo) y, sin campo, el foco inicial cae en Cancelar.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  titulo,
  descripcion,
  tono = "default",
  confirmar: confirmarProp,
  cancelar: cancelarProp,
  campo,
  botonesGrandes = false,
  onConfirm,
}: ConfirmDialogProps) {
  const t = useT(comun);
  const confirmar = confirmarProp ?? t("comun.confirmar");
  const cancelar = cancelarProp ?? t("comun.cancelar");
  const [valor, setValor] = React.useState(campo?.valorInicial ?? "");
  const [tocado, setTocado] = React.useState(false);
  const [enCurso, setEnCurso] = React.useState(false);
  const campoRef = React.useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const campoId = React.useId();

  // Cada apertura empieza limpia (el componente puede quedar montado entre usos).
  React.useEffect(() => {
    if (open) {
      setValor(campo?.valorInicial ?? "");
      setTocado(false);
      setEnCurso(false);
    }
  }, [open, campo?.valorInicial]);

  const error = campo ? validarCampoConfirm(campo, valor) : null;
  const bloqueado = enCurso || error !== null;

  const cerrar = (v: boolean) => {
    if (enCurso && !v) return; // no se cierra a media operacion
    onOpenChange(v);
  };

  const enviar = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setTocado(true);
    if (bloqueado) return;
    try {
      const r = onConfirm(campo ? valor.trim() : undefined);
      if (r && typeof (r as Promise<void>).then === "function") {
        setEnCurso(true);
        await r;
      }
      setEnCurso(false);
      onOpenChange(false);
    } catch {
      setEnCurso(false);
    }
  };

  // Salir del campo hacia "Cancelar" no cuenta como tocarlo: el error que aparece al
  // perder el foco agranda el dialogo, este se recentra y el clic en Cancelar caeria fuera del boton.
  const alSalirDelCampo = (e: React.FocusEvent) => {
    if ((e.relatedTarget as HTMLElement | null)?.hasAttribute("data-confirm-cancelar")) return;
    setTocado(true);
  };

  return (
    <AlertDialog open={open} onOpenChange={cerrar}>
      <AlertDialogContent
        onOpenAutoFocus={
          campo
            ? (e) => {
                e.preventDefault();
                campoRef.current?.focus();
              }
            : undefined
        }
      >
        <form onSubmit={enviar} className="grid gap-3" noValidate>
          <AlertDialogHeader icono={tono === "danger" ? AlertTriangle : HelpCircle} tono={tono === "danger" ? "danger" : "default"}>
            <AlertDialogTitle>{titulo}</AlertDialogTitle>
            {descripcion !== undefined ? (
              <AlertDialogDescription>{descripcion}</AlertDialogDescription>
            ) : (
              <AlertDialogDescription className="sr-only">{titulo}</AlertDialogDescription>
            )}
          </AlertDialogHeader>

          {campo && (
            <FormField
              label={campo.etiqueta}
              hint={campo.ayuda}
              error={tocado && error ? error : undefined}
              required={campo.requerido ?? true}
              id={campoId}
            >
              {(controlProps) =>
                campo.multilinea ? (
                  <Textarea
                    {...controlProps}
                    ref={campoRef as React.Ref<HTMLTextAreaElement>}
                    value={valor}
                    rows={3}
                    placeholder={campo.placeholder}
                    maxLength={campo.maxLength}
                    onChange={(e) => setValor(e.target.value)}
                    onBlur={alSalirDelCampo}
                  />
                ) : (
                  <Input
                    {...controlProps}
                    ref={campoRef as React.Ref<HTMLInputElement>}
                    value={valor}
                    type={campo.tipo ?? "text"}
                    placeholder={campo.placeholder}
                    maxLength={campo.maxLength}
                    onChange={(e) => setValor(e.target.value)}
                    onBlur={alSalirDelCampo}
                  />
                )
              }
            </FormField>
          )}

          <AlertDialogFooter>
            {/* AlertDialogCancel recibe el foco inicial de Radix (opcion segura) y cierra via onOpenChange. */}
            <AlertDialogCancel type="button" data-confirm-cancelar="" disabled={enCurso} className={botonesGrandes ? "h-14" : undefined}>
              {cancelar}
            </AlertDialogCancel>
            <Button type="submit" variant={tono === "danger" ? "danger" : "default"} className={cn(tono === "danger" ? "ambito-peligro-solido" : undefined, botonesGrandes ? "h-14" : undefined) || undefined} disabled={bloqueado} aria-busy={enCurso || undefined}>
              <IconoDeCarga cargando={!!enCurso} />
              {confirmar}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
