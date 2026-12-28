import * as React from "react";
import type { ComponentType } from "react";

import { FormDialog } from "./FormDialog";
import { type TamanoModal } from "./ui/superficies";

export interface FormDialogEleganteProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Icono de la insignia circular de la cabecera; sin el, va la marca de Atiende. */
  readonly icono?: ComponentType<{ className?: string; strokeWidth?: number | string }>;
  readonly titulo: string;
  readonly subtitulo?: string;
  readonly children: React.ReactNode;
  /** Pie propio. Si se omite: un boton primario de ancho completo con `onGuardar`. */
  readonly footer?: React.ReactNode;
  /** Con handler, el contenido va dentro de un <form>: Enter en un campo tambien guarda. */
  readonly onGuardar?: () => void;
  readonly guardando?: boolean;
  readonly textoBotonGuardar?: string;
  readonly guardarDeshabilitado?: boolean;
  /** @default "md" */
  readonly tamano?: TamanoModal;
  readonly bloquearCierre?: boolean;
}

/** Formulario corto: es el mismo `FormDialog` (una sola familia de ventanas). Se conserva el nombre para no tocar a quien ya lo usa. */
export function FormDialogElegante({ icono: _icono, tamano: _tamano, ...resto }: FormDialogEleganteProps) {
  return <FormDialog {...resto} />;
}
