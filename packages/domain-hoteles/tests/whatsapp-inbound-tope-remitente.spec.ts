// Tope de turnos del agente por remitente (hoteles): cada mensaje entrante cuesta al menos una llamada al modelo, pagada por el hotel. Un mismo
// telefono que escribe sin parar no puede gastar el presupuesto de todos: pasado el tope de la ventana se le avisa UNA vez con un texto fijo
// (sin modelo) y despues se calla. Otros huespedes no se ven afectados y un fallo del contador nunca deja a nadie sin respuesta.
import { describe, expect, it, vi } from "vitest";
import * as inbound from "../src/whatsapp/inbound.ts";
import type { HotelesWhatsAppTurnHandler } from "../src/whatsapp/turn-handler.ts";
import { buildHotelFixture } from "./whatsapp/fixtures.ts";

const { handleInboundWhatsAppMessage } = inbound;
const limites = inbound as unknown as { REMITENTE_MAX_TURNOS?: number; REMITENTE_EXCEDIDO_TEXTO?: string };
const TELEFONO = "+5219991234567";

function preparar() {
  const fixture = buildHotelFixture();
  const modelo = vi.fn(async () => ({ reply: "respuesta del agente", fnbOrderId: null }));
  const handler: HotelesWhatsAppTurnHandler = { handleInboundMessage: modelo };
  let n = 0;
  const enviar = (phone = TELEFONO) =>
    handleInboundWhatsAppMessage(fixture.repo, handler, { organizationId: fixture.organizationId, propertyId: fixture.propertyId, messageId: `wamid.tope.${n++}`, phone, body: "Hola", phoneNumberId: "9876543210" });
  return { fixture, modelo, enviar };
}

describe("hoteles: tope de turnos por remitente", () => {
  it("dentro del tope todos los mensajes llegan al modelo; el siguiente recibe el aviso fijo sin llamar al modelo; despues, silencio", async () => {
    const tope = limites.REMITENTE_MAX_TURNOS;
    expect(tope).toBeGreaterThan(0);
    const s = preparar();
    for (let i = 0; i < (tope ?? 0); i += 1) expect((await s.enviar()).reply).toBe("respuesta del agente");
    expect(s.modelo).toHaveBeenCalledTimes(tope ?? 0);

    const aviso = await s.enviar();
    expect(aviso).toMatchObject({ ok: true, retryable: false, reply: limites.REMITENTE_EXCEDIDO_TEXTO });
    for (let i = 0; i < 5; i += 1) {
      const callado = await s.enviar();
      expect(callado).toMatchObject({ ok: true, retryable: false });
      expect(callado.reply).toBeUndefined();
    }
    expect(s.modelo).toHaveBeenCalledTimes(tope ?? 0);
  });

  it("el tope es por remitente: otro huesped del mismo hotel sigue siendo atendido", async () => {
    const tope = limites.REMITENTE_MAX_TURNOS ?? 0;
    const s = preparar();
    for (let i = 0; i < tope + 3; i += 1) await s.enviar();
    expect((await s.enviar("+5219997654321")).reply).toBe("respuesta del agente");
  });

  it("si el contador falla no se limita a nadie (el huesped nunca se queda sin respuesta por el limitador)", async () => {
    const tope = limites.REMITENTE_MAX_TURNOS ?? 0;
    const s = preparar();
    vi.spyOn(s.fixture.repo, "consumeRateLimit").mockRejectedValue(new Error("contador no disponible"));
    for (let i = 0; i < tope + 3; i += 1) expect((await s.enviar()).reply).toBe("respuesta del agente");
  });
});
