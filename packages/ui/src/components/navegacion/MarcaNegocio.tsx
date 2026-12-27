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

/** Solo el logo (o su monograma), para renglones y tarjetas donde el nombre ya va escrito al lado. */
export function LogoNegocio({ nombre, logoUrl, tamano = 28 }: MarcaNegocioProps & { readonly tamano?: 28 | 44 }) {
  const [fallo, setFallo] = useState(false);
  useEffect(() => setFallo(false), [logoUrl]);
  const conLogo = Boolean(logoUrl) && logoUrl!.startsWith("https://") && !fallo;
  return conLogo ? (
    <img className="logo-neg" data-tamano={tamano} src={logoUrl!} alt="" width={tamano} height={tamano} decoding="async" onError={() => setFallo(true)} />
  ) : (
    <b className="logo-neg mono" data-tamano={tamano} aria-hidden="true" data-testid="marca-monograma">
      {inicialDe(nombre)}
    </b>
  );
}

export function MarcaNegocio({ nombre, logoUrl }: MarcaNegocioProps) {
  return (
    <span className="neg" data-testid="marca-negocio">
      <LogoNegocio nombre={nombre} logoUrl={logoUrl} />
      <span>{nombre}</span>
    </span>
  );
}
