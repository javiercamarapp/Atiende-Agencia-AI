import { describe, expect, it } from "vitest";
import { armarHilo, hitosDe, type MensajeHilo } from "../src/verticals/restaurantes/components/conversaciones/hilo.ts";
import { agruparBandeja } from "../src/verticals/restaurantes/pages/Conversaciones.tsx";
import type { BandejaItemWire, HandoffEstado } from "../src/verticals/restaurantes/lib/conversaciones-client.ts";

const m = (rol: MensajeHilo["rol"], creadoEn: string | null, autor: string | null = null): MensajeHilo => ({ rol, texto: "x", creadoEn, autor });
const HANDOFF = { handoffId: "h", estado: "tomada", solicitadoPor: "agente", motivo: null, solicitadaEn: "2026-10-30T18:02:00.000Z", tomadaPor: "u", tomadaPorNombre: "Lucía", tomadaEn: "2026-10-30T18:04:00.000Z" } as const;
const item = (id: string, estado: HandoffEstado): BandejaItemWire => ({ canal: "whatsapp", conversationId: id, telefono: null, vistaPrevia: "", actividadEn: "2026-10-30T18:00:00.000Z", estado, handoffId: null, motivo: null, solicitadaEn: null, tomadaPor: null, tomadaPorNombre: null, resultadoVoz: null, escalacion: null });

describe("hilo de una conversación", () => {
  it("junta lo seguido de la misma voz, separa por día y pone cada hito en su hora", () => {
    const b = armarHilo([m("cliente", "2026-10-29T18:00:00.000Z"), m("cliente", "2026-10-30T18:00:00.000Z"), m("cliente", "2026-10-30T18:01:00.000Z"), m("humano", "2026-10-30T18:05:00.000Z", "Lucía")], hitosDe(HANDOFF));
    expect(b.map((x) => (x.tipo === "mensajes" ? `${x.voz}:${x.mensajes.length}` : x.tipo === "hito" ? x.hito.tipo : x.dia))).toEqual(["2026-10-29", "cliente:1", "2026-10-30", "cliente:2", "agente_pide", "tomada", "persona:1"]);
  });
  it("un mensaje sin hora se queda donde llegó y no abre un día", () => {
    expect(armarHilo([m("cliente", null), m("agente", null)], []).map((x) => x.tipo)).toEqual(["mensajes", "mensajes"]);
  });
  it("sin hora de toma no se dibuja la toma, y lo atendido desde la app del personal no lleva hitos", () => {
    expect(hitosDe({ ...HANDOFF, tomadaEn: null }).map((h) => h.tipo)).toEqual(["agente_pide"]);
    expect(hitosDe({ ...HANDOFF, solicitadoPor: "staff" }).map((h) => h.tipo)).toEqual(["tomada"]);
    expect(hitosDe({ ...HANDOFF, motivo: "personal_app" })).toEqual([]);
  });
});

describe("bandeja en grupos", () => {
  it("quien espera va primero y no hay grupos vacíos", () => {
    const g = agruparBandeja([item("a", "agente"), item("b", "pendiente"), item("c", "devuelta"), item("d", "tomada")]);
    expect(g.map((x) => [x.grupo, x.items.map((i) => i.conversationId)])).toEqual([["esperan", ["b"]], ["persona", ["d"]], ["agente", ["a", "c"]]]);
  });
  it("mientras alguien escribe, quien cambia de estado sigue en el grupo donde se veía", () => {
    const g = agruparBandeja([item("a", "pendiente"), item("n", "pendiente")], new Map([["whatsapp:a", "agente"]]));
    expect(g.map((x) => [x.grupo, x.items.map((i) => i.conversationId)])).toEqual([["esperan", ["n"]], ["agente", ["a"]]]);
  });
});
