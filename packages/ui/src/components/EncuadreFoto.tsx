import { useState } from "react";

/**
 * Recorte cuadrado de una foto antes de subirla: se ve exactamente lo que quedará y un control corre el cuadro por el lado largo. `posicion` va de 0 a 100
 * y es la misma cuenta que usa quien recorta (0 = pegado arriba o a la izquierda).
 */
export function EncuadreFoto({ src, posicion, onPosicion, etiqueta, disabled }: { readonly src: string; readonly posicion: number; readonly onPosicion: (p: number) => void; readonly etiqueta: string; readonly disabled?: boolean }) {
  // Una foto ya cuadrada no tiene nada que correr.
  const [cuadrada, setCuadrada] = useState(true);
  // Solo la foto elegida en este equipo (URL de objeto del navegador), nunca otra dirección.
  const local = src.startsWith("blob:") ? `blob:${encodeURI(src.slice(5))}` : undefined;
  return (
    <span className="encuadre" data-testid="encuadre-foto">
      <img
        src={local}
        alt=""
        width={96}
        height={96}
        draggable={false}
        style={{ objectPosition: `${posicion}% ${posicion}%` }}
        onLoad={(e) => setCuadrada(Math.abs(e.currentTarget.naturalWidth - e.currentTarget.naturalHeight) < 4)}
      />
      {cuadrada ? null : <input type="range" min={0} max={100} step={1} value={posicion} aria-label={etiqueta} disabled={disabled} onChange={(e) => onPosicion(Number(e.target.value))} />}
    </span>
  );
}
