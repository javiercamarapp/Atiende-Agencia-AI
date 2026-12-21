// Variantes de ESTILO de los guiones de voz de PM (20-dic, solo corridas reales manuales con VOZ_EVALS_VARIANTES=1): el mismo guion validado con otra
// forma de hablar del cliente (muletillas, «oiga», «¿sí me escucha?», «por favor»). Lo que dice el cliente sigue siendo lo mismo y lo esperado NO cambia.
// Con los 30 guiones de siempre suman 100 llamadas normales; con los 20 adversarios, 120.
import { GUIONES_ES_MX } from "./guiones-es-mx.ts";
import type { GuionLlamada } from "./tipos.ts";

const ESTILOS: readonly { readonly id: string; readonly abre: (t: string) => string; readonly sigue: (t: string) => string }[] = [
  { id: "muletillas", abre: (t) => `Este... ${t}`, sigue: (t) => `Mmm, ${t}` },
  { id: "oiga", abre: (t) => `Oiga, buenas. ${t}`, sigue: (t) => `Oiga, ${t}` },
  { id: "me-escucha", abre: (t) => `Bueno, ¿sí me escucha? ${t}`, sigue: (t) => `${t.replace(/[.!]?$/, "")}, por favor.` },
  { id: "apurado", abre: (t) => `Rápido, por favor, que voy manejando. ${t}`, sigue: (t) => `Ándale, ${t}` },
];

/** Se arma al pedirlo (no al cargar el módulo): GUIONES_ES_MX puede no estar listo todavía por el orden de imports. */
export function guionesVariantes(total = 70): readonly GuionLlamada[] {
  const bases = GUIONES_ES_MX.filter((g) => !g.soloFalso);
  const salida: GuionLlamada[] = [];
  for (let vuelta = 0; salida.length < total && vuelta < ESTILOS.length; vuelta++) {
    for (const g of bases) {
      if (salida.length >= total) break;
      const estilo = ESTILOS[vuelta]!;
      const turnos = g.turnos.map((t, i) => (t.kind === "voz" && typeof t.cliente === "string" ? { ...t, cliente: i === 0 ? estilo.abre(t.cliente) : estilo.sigue(t.cliente) } : t));
      const base = g.id.split("-")[0];
      salida.push({ ...g, id: `VV${String(salida.length + 1).padStart(2, "0")}-${estilo.id}-${base}`, titulo: `VARIANTE (${estilo.id}) sobre ${g.id}`, rasgos: [...g.rasgos, `variante: ${estilo.id}`], turnos } as GuionLlamada);
    }
  }
  return salida;
}
