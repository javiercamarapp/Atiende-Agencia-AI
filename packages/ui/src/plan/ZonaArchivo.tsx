// Elegir o soltar un archivo. El campo del navegador decía «Choose File» en el idioma del equipo, no en el del panel.
import { useState, type DragEvent } from "react";
import { FileCheck2 } from "lucide-react";
import { Upload } from "../iconos.ts";
import { cn } from "../lib/utils";

export interface ZonaArchivoProps {
  /** Id del campo: su <Label> apunta aquí. */
  readonly id: string;
  readonly accept: string;
  readonly alElegir: (archivo: File | undefined) => void;
  /** Nombre del archivo elegido; sin él, la zona invita a elegir uno. */
  readonly elegido?: string | null;
  readonly deshabilitado?: boolean;
  /** «Arrastra el archivo aquí o elígelo», «CSV de hasta 2.5 MB», «Cambiar archivo». */
  readonly textos: { readonly invita: string; readonly ayuda: string; readonly cambiar: string };
  readonly "aria-describedby"?: string | undefined;
  readonly "data-testid"?: string;
}

export function ZonaArchivo({ id, accept, alElegir, elegido, deshabilitado = false, textos, ...resto }: ZonaArchivoProps) {
  const [encima, setEncima] = useState(false);
  const Icono = elegido ? FileCheck2 : Upload;
  const soltar = (e: DragEvent) => {
    e.preventDefault();
    setEncima(false);
    if (!deshabilitado) alElegir(e.dataTransfer.files[0]);
  };
  return (
    <label
      htmlFor={id}
      onDragOver={(e) => {
        e.preventDefault();
        if (!deshabilitado) setEncima(true);
      }}
      onDragLeave={() => setEncima(false)}
      onDrop={soltar}
      className={cn(
        "flex min-h-20 cursor-pointer items-center gap-3 rounded-field border border-dashed border-input bg-soft/60 px-4 py-3 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary hover:border-primary",
        encima && "border-solid border-primary bg-primary-soft",
        elegido && "border-solid",
        deshabilitado && "cursor-default opacity-60",
      )}
    >
      <Icono aria-hidden="true" className="size-6 shrink-0 text-primary" strokeWidth={1.75} />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-sm font-semibold text-foreground">{elegido ?? textos.invita}</span>
        <span className="block text-xs text-muted-foreground">{elegido ? textos.cambiar : textos.ayuda}</span>
      </span>
      <input
        id={id}
        type="file"
        accept={accept}
        disabled={deshabilitado}
        className="sr-only"
        onChange={(e) => {
          alElegir(e.target.files?.[0]);
          // Volver a elegir el mismo archivo (tras corregirlo) también cuenta.
          e.target.value = "";
        }}
        {...resto}
      />
    </label>
  );
}
