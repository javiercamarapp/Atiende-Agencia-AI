// «Llevo más de hora y media esperando mi pedido»: el texto fijo de la urgencia («Entendido, es urgente. Ya avisé al equipo…») no se disculpaba por la demora.
// El cliente que reclama una espera larga de un pedido vigente recibe la disculpa junto con el aviso; la urgencia dicha sin demora («es urgente, ¿ya viene?») no cambia.
import { describe, expect, it } from "vitest";
import { classifyHighRiskIntent, type HighRiskContext } from "../src/whatsapp/guards.ts";

const mk = (estado: string): HighRiskContext => ({ pedidoReciente: { estado, canal: "domicilio", sucursal: "T7", confirmadoHoraLocal: "20:00", minutosDesdeConfirmacion: 95 } as never });
const DISCULPA = /disculp|lament/i;

describe("urgencia por espera larga: el texto fijo se disculpa por la demora", () => {
  it.each([
    "Llevo más de hora y media esperando mi pedido y nada, páseme con alguien de la sucursal por favor",
    "llevo 2 horas esperando mi pedido",
    "llevo mas de 100 minutos esperando y no llega",
  ])("«%s» escala como urgencia y se disculpa", (texto) => {
    for (const estado of ["registrado", "preparando", "salio"]) {
      const r = classifyHighRiskIntent(texto, mk(estado));
      expect(r?.intent, estado).toBe("urgencia");
      expect(r?.reply, estado).toMatch(DISCULPA);
      expect(r?.reply, estado).toMatch(/demora/i);
      expect(r?.reply, estado).toMatch(/ya avis[eé] al equipo/i);
      // No promete que ya salió ni un tiempo: eso lo dice la sucursal.
      expect(r?.reply, estado).not.toMatch(/en camino|ya sali[oó]|minutos/i);
    }
  });
  it("la urgencia sin demora conserva su texto", () => {
    expect(classifyHighRiskIntent("mi pedido es urgente, ¿ya viene?", mk("preparando"))?.reply).toBe("Entendido, es urgente. Ya avisé al equipo para que lo contacte de inmediato.");
  });
  it("una espera corta o sin pedido vigente sigue sin ser urgencia", () => {
    expect(classifyHighRiskIntent("llevo 20 minutos esperando mi pedido", mk("preparando"))?.intent ?? null).not.toBe("urgencia");
    expect(classifyHighRiskIntent("llevo 2 horas esperando", { pedidoReciente: null })?.intent ?? null).not.toBe("urgencia");
  });
});
