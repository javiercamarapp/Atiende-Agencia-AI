// Doble en memoria de PropuestasRepository para pruebas de rutas. Reproduce solo lo que el API necesita probar (estados y la regla de nivel C);
// los permisos reales los prueba scripts/verify-cobros-propuestas contra Postgres.
import { PropuestaRechazadaError } from "./tipos.ts";
import type { DecisionPropuesta, EstadoPropuesta, Propuesta, PropuestasRepository, ResultadoDecision } from "./tipos.ts";

export class InMemoryPropuestasRepository implements PropuestasRepository {
  disponible = true;
  rechazoSiguiente: PropuestaRechazadaError | null = null;
  propuestas: Propuesta[] = [];
  readonly decisiones: { organizationId: string; id: string; decision: DecisionPropuesta; motivo: string | null }[] = [];

  private revisar(): void {
    const r = this.rechazoSiguiente;
    if (r) {
      this.rechazoSiguiente = null;
      throw r;
    }
  }

  async listar(_organizationId: string, estados: readonly EstadoPropuesta[], limite: number): Promise<readonly Propuesta[] | null> {
    this.revisar();
    if (!this.disponible) return null;
    return this.propuestas.filter((p) => estados.includes(p.estado)).slice(0, limite);
  }

  async decidir(organizationId: string, id: string, decision: DecisionPropuesta, motivo: string | null): Promise<ResultadoDecision | null> {
    this.decisiones.push({ organizationId, id, decision, motivo });
    this.revisar();
    if (!this.disponible) return null;
    const i = this.propuestas.findIndex((p) => p.id === id);
    if (i < 0) throw new PropuestaRechazadaError("sin_acceso", "No tienes acceso a esa propuesta.");
    const p = this.propuestas[i]!;
    if (p.estado !== "pendiente") throw new PropuestaRechazadaError("no_pendiente", "La propuesta ya no está pendiente.");
    if (decision === "aprobar" && p.nivel === "C") throw new PropuestaRechazadaError("no_pendiente", "Esta propuesta mueve dinero y exige verificación en dos pasos.");
    const estado: EstadoPropuesta = decision === "rechazar" ? "rechazada" : p.tipo === "agotado" ? "aplicada" : "aprobada";
    const resultado =
      decision === "rechazar" ? null : p.tipo === "aviso_retraso" ? { envio: "no_disponible", motivo: "whatsapp_no_conectado" } : p.tipo === "agotado" ? { marcado: true } : { revisada: true };
    this.propuestas[i] = { ...p, estado, resultado, decididaAt: new Date().toISOString(), motivo };
    return { id, estado, resultado };
  }
}
