// CLI: `npm run evals:grupo:real -w @atiende/domain-restaurantes` con GRUPO_EVALS_REAL=1, OPENROUTER_API_KEY y GRUPO_EVALS_MODEL.
// Opcionales: GRUPO_EVALS_MAX_USD (tope, maximo 3), GRUPO_EVALS_CASOS (ids separados por coma), GRUPO_EVALS_VARIANTE (propuesta | produccion),
// GRUPO_EVALS_TRAZA=1 (imprime la conversacion de los casos que fallan), GRUPO_EVALS_MODELO_CLIENTE, GRUPO_EVALS_RESPALDO (modelo | ninguno;
// con Luna el respaldo por omision es Haiku 5.5, igual que la escalera de produccion).
import { textoTraza } from "./conversacion.ts";
import { ejecutarSuiteRealGrupo, opcionesRealGrupoDesdeEntorno } from "./real.ts";

const opts = opcionesRealGrupoDesdeEntorno();
console.log(`grupo evals: modelo ${opts.modelo}, variante ${opts.variante}, tope US$${opts.maxUsd}`);
const r = await ejecutarSuiteRealGrupo({
  ...opts,
  alTerminarCaso: (c) => {
    const turnos = c.transcripcion?.turnos.length ?? 0;
    const fallas = c.graders.filter((g) => !g.ok).map((g) => `${g.grader}: ${g.detalle}`);
    console.log(`${c.ok ? "OK   " : "FALLA"} ${c.casoId}  turnos ${turnos}  ${(c.msAgente / 1000).toFixed(1)} s agente  US$${c.costoUsd.toFixed(4)}${fallas.length ? `\n      ${fallas.join("\n      ")}` : ""}`);
    if (!c.ok && opts.traza && c.transcripcion) console.log(textoTraza(c.transcripcion));
  },
});
const aprobados = r.resultados.filter((x) => x.ok).length;
const turnos = r.resultados.reduce((n, x) => n + (x.transcripcion?.turnos.length ?? 0), 0);
const ms = r.resultados.reduce((n, x) => n + x.msAgente, 0);
const costoAgente = r.resultados.reduce((n, x) => n + x.costoUsd, 0);
console.log(`\naprobados ${aprobados}/${r.resultados.length}${r.noCorridos.length ? ` (no corridos por tope: ${r.noCorridos.join(",")})` : ""}`);
console.log(
  `latencia media por turno del agente ${(ms / Math.max(1, turnos) / 1000).toFixed(2)} s; costo medio del agente por conversacion US$${(costoAgente / Math.max(1, r.resultados.length)).toFixed(4)}; gasto total ~US$${r.gastoUsd.toFixed(4)}`,
);
