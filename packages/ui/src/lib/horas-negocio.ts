// El día de un restaurante no empieza a medianoche: las horas se ordenan desde que abre. La apertura es la hora que sigue al hueco más largo.

export interface TramoHoras {
  readonly horas: readonly number[];
  /** Dos o más horas seguidas sin nada. Una sola se queda en su lugar. */
  readonly vacio: boolean;
}

/** Las 24 horas en orden de día de negocio (12, 13 … 23, 0, 1 … 11). Sin horas vacías, de 0 a 23. */
export function horasDeNegocio(conDato: ReadonlySet<number>): number[] {
  const todas = Array.from({ length: 24 }, (_, h) => h);
  if (conDato.size === 0 || conDato.size === 24) return todas;
  let inicio = 0;
  let mejor = 0;
  for (const h of conDato) {
    let hueco = 0;
    while (!conDato.has((h + 23 - hueco) % 24)) hueco += 1;
    if (hueco > mejor || (hueco === mejor && hueco > 0 && h < inicio)) {
      mejor = hueco;
      inicio = h;
    }
  }
  return todas.map((i) => (inicio + i) % 24);
}

/** El mismo orden, con las horas seguidas sin nada en un solo tramo. */
export function tramosDeHoras(conDato: ReadonlySet<number>): TramoHoras[] {
  const out: { horas: number[]; vacio: boolean }[] = [];
  for (const h of horasDeNegocio(conDato)) {
    const vacio = !conDato.has(h);
    const ultimo = out[out.length - 1];
    if (ultimo && ultimo.vacio === vacio) ultimo.horas.push(h);
    else out.push({ horas: [h], vacio });
  }
  return out.map((x) => (x.vacio && x.horas.length < 2 ? { ...x, vacio: false } : x));
}
