// Tope de turnos del agente por remitente (citas): cada mensaje entrante cuesta al menos una llamada al modelo, pagada por el negocio. Pasado el
// tope de la ventana se avisa UNA vez con un texto fijo (sin modelo) y despues se calla. Lo determinista NO se limita: el mensaje de crisis y
// las solicitudes ARCO se atienden siempre. Otros clientes no se ven afectados y un fallo del contador nunca deja a nadie sin respuesta.
import { describe, expect, it, vi } from "vitest";
import * as inbound from "../src/whatsapp/inbound.ts";
import type { WhatsAppTurnHandler } from "../src/whatsapp/turn-handler.ts";
import { buildCitasFixture } from "./fixtures.ts";

const { createDefaultConversationGuard, handleInboundWhatsAppMessage } = inbound;
const limites = inbound as unknown as { REMITENTE_MAX_TURNOS?: number; REMITENTE_EXCEDIDO_TEXTO?: string };
const TELEFONO = "+5219981234567";

function preparar() {
  const fixture = buildCitasFixture();
  const modelo = vi.fn(async () => ({ reply: "respuesta del agente", appointmentId: null, propertyId: null }));
  const handler: WhatsAppTurnHandler = { handleInboundMessage: modelo };
  let n = 0;
  const enviar = (body = "Hola, quiero agendar", phone = TELEFONO) =>
    handleInboundWhatsAppMessage(fixture.repo, handler, createDefaultConversationGuard({}), { organizationId: fixture.organizationId, messageId: `wamid-tope-${n++}`, phone, body, phoneNumberId: "1234567890" });
  return { fixture, modelo, enviar };
}

describe("citas: tope de turnos por remitente", () => {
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

  it("una solicitud ARCO se atiende aunque el remitente ya este sobre el tope", async () => {
    const tope = limites.REMITENTE_MAX_TURNOS ?? 0;
    const s = preparar();
    for (let i = 0; i < tope + 3; i += 1) await s.enviar();
    const arco = await s.enviar("Quiero acceso a mis datos personales");
    expect(arco.reply).toContain("CONFIRMO");
    expect(s.fixture.repo.dataRightsRequests).toHaveLength(1);
  });

  it("un mensaje de crisis recibe su respuesta de crisis aunque el remitente ya este sobre el tope (la seguridad no se limita)", async () => {
    const tope = limites.REMITENTE_MAX_TURNOS ?? 0;
    const s = preparar();
    for (let i = 0; i < tope + 3; i += 1) await s.enviar();
    const crisis = await s.enviar("quiero morirme");
    expect(crisis.ok).toBe(true);
    expect(typeof crisis.reply).toBe("string");
    expect(crisis.reply).not.toBe(limites.REMITENTE_EXCEDIDO_TEXTO);
    expect(crisis.reply).not.toBe("respuesta del agente");
    expect(s.modelo).toHaveBeenCalledTimes(tope);
  });

  it("el tope es por remitente: otro cliente del mismo negocio sigue siendo atendido", async () => {
    const tope = limites.REMITENTE_MAX_TURNOS ?? 0;
    const s = preparar();
    for (let i = 0; i < tope + 3; i += 1) await s.enviar();
    expect((await s.enviar("Hola", "+5219987654321")).reply).toBe("respuesta del agente");
  });

  it("si el contador falla no se limita a nadie", async () => {
    const tope = limites.REMITENTE_MAX_TURNOS ?? 0;
    const s = preparar();
    vi.spyOn(s.fixture.repo, "consumeRateLimit").mockRejectedValue(new Error("contador no disponible"));
    for (let i = 0; i < tope + 3; i += 1) expect((await s.enviar()).reply).toBe("respuesta del agente");
  });
});
