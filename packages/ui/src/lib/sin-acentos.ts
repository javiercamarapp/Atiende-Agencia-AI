/** Para comparar sin acentos, mayúsculas ni espacios de más: «Orden de Pastor» y «orden de pastor» son lo mismo. */
export function sinAcentos(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}
