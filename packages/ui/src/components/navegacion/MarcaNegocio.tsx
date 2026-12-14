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
    <span className="flex min-w-0 items-center gap-2.5" data-testid="marca-negocio">
      {conLogo ? (
        <span className="ds3-nav-logo">
          <img src={logoUrl!} alt="" width={36} height={36} decoding="async" onError={() => setFallo(true)} />
        </span>
      ) : (
        <span className="ds3-nav-logo ds3-nav-monograma" aria-hidden="true" data-testid="marca-monograma">
          {inicialDe(nombre)}
        </span>
      )}
      <span className="ds3-nav-marca-texto">{nombre}</span>
    </span>
  );
}
