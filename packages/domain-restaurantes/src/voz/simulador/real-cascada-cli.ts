// CLI manual de la prueba ciega de voz por la cascada (LLM de texto sobre OpenRouter con ZDR). Ver `real-cascada.ts`.
import { writeFileSync } from "node:fs";
import { ejecutarCascadaReal, opcionesCascadaRealDesdeEntorno } from "./real-cascada.ts";
import { prepararEntornoPruebaCiega } from "./real.ts";

const puestos = prepararEntornoPruebaCiega();
if (puestos.length > 0) console.log(`umbrales de la prueba ciega: ${puestos.join(", ")}`);

const opciones = opcionesCascadaRealDesdeEntorno();
const r = await ejecutarCascadaReal(opciones);
for (const x of r.resultados) {
  const fallos = x.graders.filter((g) => !g.ok).map((g) => `${g.grader}: ${g.detalle}`).join(" | ");
  console.log(`${x.ok ? "OK   " : "FALLA"} ${x.id} ${x.error ?? fallos}`);
  for (const l of x.traza ?? []) console.log(l);
}
const seg = (v: number | null) => (v === null ? "-" : `${(v / 1000).toFixed(2)} s`);
const rechazadas = r.resultados.reduce((a, x) => a + x.herramientasRechazadas, 0);
console.log(`aprobados ${r.resultados.filter((x) => x.ok).length}/${r.resultados.length}; gasto ~$${r.gastoUsd.toFixed(3)}${r.cortadoPorTope ? `; CORTADO por el tope; sin correr: ${r.noCorridos.join(",")}` : ""}`);
console.log(`latencia del LLM por llamada: mediana ${seg(r.latenciaMedianaMs)}, p95 ${seg(r.latenciaP95Ms)}; costo por llamada ~$${(r.resultados.length ? r.gastoUsd / r.resultados.length : 0).toFixed(4)}; herramientas rechazadas ${rechazadas}`);
// VOZ_CASCADA_SALIDA_JSON=<ruta>: metricas por guion sin texto de la llamada.
if (process.env.VOZ_CASCADA_SALIDA_JSON) {
  writeFileSync(process.env.VOZ_CASCADA_SALIDA_JSON, JSON.stringify({ modelo: opciones.model, ...r, resultados: r.resultados.map((x) => ({ id: x.id, ok: x.ok, error: x.error ?? null, fallas: x.graders.filter((g) => !g.ok).map((g) => g.grader), costoUsd: x.costoUsd, herramientasRechazadas: x.herramientasRechazadas })) }, null, 2));
}
process.exit(r.resultados.length > 0 && r.resultados.every((x) => x.ok) && !r.cortadoPorTope ? 0 : 1);
