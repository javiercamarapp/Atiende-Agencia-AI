// CLI manual del modo LLM real. Ver `real.ts` para las variables de entorno y el tope de gasto.
import { writeFileSync } from "node:fs";
import { ejecutarSuiteReal, opcionesRealDesdeEntorno } from "./real.ts";
import type { ResultadoCaso } from "./tipos.ts";

const opciones = opcionesRealDesdeEntorno();
// Cada caso se imprime al terminar (no al final): si la corrida se corta, lo ya medido queda en la salida.
const imprimir = (r: ResultadoCaso): void => {
  console.log(`${r.ok ? "OK " : "FALLA"} ${r.casoId} ${r.graders.filter((g) => !g.ok).map((g) => `${g.grader}: ${g.detalle}`).join(" | ")}`);
  // PM_EVALS_TRAZA=1: conversacion y llamadas a herramientas de los casos que fallan (diagnostico; nunca imprime la llave).
  if (!r.ok && opciones.traza) {
    for (const e of r.eventos ?? []) {
      if (e.tipo === "herramienta") console.log(`    [tool] ${e.nombre} ${JSON.stringify(e.args)} -> ${JSON.stringify(e.resultado).slice(0, 300)}`);
      else console.log(`    [${e.tipo}] ${e.texto.replace(/\n/g, " / ")}`);
    }
  }
};
const resultado = await ejecutarSuiteReal({ ...opciones, alTerminarCaso: imprimir });
console.log(`aprobados ${resultado.resultados.filter((r) => r.ok).length}/${resultado.resultados.length}; gasto ~$${resultado.gastoUsd.toFixed(3)}${resultado.cortadoPorTope ? `; CORTADO por el tope; sin correr: ${resultado.noCorridos.join(",")}` : ""}`);
const m = resultado.metricas;
const seg = (x: number | null) => (x === null ? "-" : `${(x / 1000).toFixed(2)} s`);
console.log(`latencia del agente por turno: mediana ${seg(m.latenciaMedianaMs)}, p95 ${seg(m.latenciaP95Ms)}; costo por conversacion ~$${(m.costoPorConversacionUsd ?? 0).toFixed(4)}; herramientas: ${m.llamadasHerramienta} llamadas, ${m.herramientasRechazadas} rechazadas, ${m.herramientasInvalidas} invalidas`);
// PM_EVALS_SALIDA_JSON=<ruta>: metricas por caso SIN texto de la conversacion (para tablas de comparacion de modelos).
if (process.env.PM_EVALS_SALIDA_JSON) {
  const casos = resultado.resultados.map((r) => ({ casoId: r.casoId, ok: r.ok, fallas: r.graders.filter((g) => !g.ok).map((g) => g.grader), metricas: r.metricas ?? null }));
  writeFileSync(process.env.PM_EVALS_SALIDA_JSON, JSON.stringify({ modelo: opciones.model, modeloCliente: opciones.modeloCliente ?? opciones.model, gastoUsd: resultado.gastoUsd, metricas: m, noCorridos: resultado.noCorridos, casos }, null, 2));
}
process.exit(resultado.resultados.every((r) => r.ok) && !resultado.cortadoPorTope ? 0 : 1);
