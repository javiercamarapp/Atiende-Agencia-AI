// Cuando y que se manda del GPS del repartidor (reglas puras, sin React ni navegador). Ahorra bateria y datos: en movimiento cada 20 s, quieto una vez por
// minuto. Sin red, lo que no salio se guarda EN MEMORIA (nada queda escrito en el celular) hasta el limite de 10 minutos que acepta la API, un punto cada
// 30 s, y al volver la señal sale primero la posicion de ahora y despues lo guardado, de lo mas nuevo a lo mas viejo.
import type { Coordenada } from "../mapas-client.ts";
import { metrosEnRecta } from "./paradas-client.ts";

export interface LecturaGps extends Coordenada {
  readonly precisionM: number | null;
  readonly rumbo: number | null;
  readonly velocidadMps: number | null;
  readonly atMs: number;
}

export const ENVIO_MOVIMIENTO_MS = 20_000;
export const ENVIO_QUIETO_MS = 60_000;
/** La API acepta hasta 10 min; medio minuto de margen para el viaje y el reloj del celular. */
export const GUARDADO_MAX_MS = 9.5 * 60_000;
const SEPARACION_GUARDADO_MS = 30_000;
const QUIETO_M = 25;
/** Con mas error que esto el punto caeria en otra colonia: no se manda y se dice que la señal es debil. */
export const PRECISION_MAX_M = 500;

export const senalDebil = (l: LecturaGps): boolean => l.precisionM !== null && l.precisionM > PRECISION_MAX_M;

/** Espera minima desde el ultimo envio, segun si se movio. */
export function esperaDeEnvio(ultima: LecturaGps | null, actual: LecturaGps): number {
  if (!ultima) return 0;
  const enMarcha = (actual.velocidadMps ?? 0) >= 2 || metrosEnRecta(ultima, actual) >= QUIETO_M;
  return enMarcha ? ENVIO_MOVIMIENTO_MS : ENVIO_QUIETO_MS;
}

/** Lo que falta por mandar, sin lo que la API ya rechazaria por viejo. */
export function vigentes(cola: readonly LecturaGps[], ahoraMs: number): readonly LecturaGps[] {
  return cola.filter((l) => ahoraMs - l.atMs < GUARDADO_MAX_MS);
}

export function guardar(cola: readonly LecturaGps[], l: LecturaGps, ahoraMs: number): readonly LecturaGps[] {
  const vivas = vigentes(cola, ahoraMs);
  const ultima = vivas.at(-1);
  return ultima && l.atMs - ultima.atMs < SEPARACION_GUARDADO_MS ? vivas : [...vivas, l];
}
