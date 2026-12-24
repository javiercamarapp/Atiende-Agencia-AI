// Marca del negocio activo en la barra superior (rediseño estilo Skipper, migracion 113): el logo de la sucursal si existe y carga; si no, un
// monograma con la inicial del nombre (nunca una imagen inventada). El nombre va al lado y se oculta en anchos estrechos (hoja de navegacion).
import { useEffect, useState } from "react";

export interface MarcaNegocioProps {
  readonly nombre: string;
  readonly logoUrl?: string | null;
}

/** Inicial visible del nombre (salta signos y espacios); «·» si el nombre no trae letras ni digitos. */
export function inicialDe(nombre: string): string {
  const letra = [...nombre.normalize("NFC")].find((c) => /[\p{L}\p{N}]/u.test(c));
  return letra ? letra.toLocaleUpperCase("es-MX") : "·";
}

export function MarcaNegocio({ nombre, logoUrl }: MarcaNegocioProps) {
  const [fallo, setFallo] = useState(false);
  useEffect(() => setFallo(false), [logoUrl]);
  const conLogo = Boolean(logoUrl) && logoUrl!.startsWith("https://") && !fallo;
  return (
    <span className="neg" data-testid="marca-negocio">
      {conLogo ? (
        <img src={logoUrl!} alt="" width={28} height={28} decoding="async" onError={() => setFallo(true)} />
      ) : (
        <b className="mono" aria-hidden="true" data-testid="marca-monograma">
          {inicialDe(nombre)}
        </b>
      )}
      <span>{nombre}</span>
    </span>
  );
}
