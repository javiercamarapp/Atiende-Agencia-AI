// Arrendamiento de la conversacion y turno por tramos (logica pura y repositorio en memoria). Contra Postgres real, con conexiones y concurrencia de verdad:
// `apps/api/tests/restaurantes-whatsapp-turno-por-tramos-pg-real.spec.ts`.
import { afterEach, describe, expect, it, vi } from "vitest";
import { actorHash } from "../src/rate-limit.ts";
import type { ConversationMessage, RestaurantesRepository } from "../src/repository.ts";
import { analizarHistorial, recibirMensajeConEspera, responderTrasEspera, usuariosRespondidos } from "../src/whatsapp/inbound.ts";
import type { WhatsAppTurnHandler } from "../src/whatsapp/turn-handler.ts";
import { ArrendamientoDeTurno, comoTramos } from "../src/whatsapp/turno-por-tramos.ts";
import { retomarTurnoHuerfano } from "../src/whatsapp/turnos-huerfanos.ts";
import { buildRestaurantFixture } from "./fixtures.ts";

const TEL = "+5219991234567";
const u = (content: string, wamid?: string, at?: string): ConversationMessage => ({ role: "user", content, ...(wamid ? { wamid } : {}), ...(at ? { at } : {}) });
const a = (content: string, hasta?: string): ConversationMessage => ({ role: "assistant", content, ...(hasta ? { hasta } : {}) });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("arrendamiento", () => {
  it("dos ejecuciones del mismo mensaje son duenos distintos: una no puede renovar ni soltar el de la otra", async () => {
    const { repo, organizationId } = buildRestaurantFixture();
    const uno = new ArrendamientoDeTurno(organizationId, actorHash(TEL), "wamid.1", 45);
    const dos = new ArrendamientoDeTurno(organizationId, actorHash(TEL), "wamid.1", 45);
    expect(uno.dueno).not.toBe(dos.dueno);
    expect(new ArrendamientoDeTurno(organizationId, actorHash(TEL), "x".repeat(255), 45).dueno.length).toBeLessThanOrEqual(255);
    expect(await uno.tomar(repo)).toBe(true);
    expect(await dos.tomar(repo)).toBe(false);
    expect(await dos.sigueVigente(repo)).toBe(false);
    await dos.soltar(repo);
    expect(await uno.sigueVigente(repo)).toBe(true);
    await uno.soltar(repo);
    expect(await dos.tomar(repo)).toBe(true);
    expect(await uno.sigueVigente(repo)).toBe(false);
  });

  it("base sin la 217: vigente solo mientras no haya pasado su duracion (con margen), contada desde antes de tomarlo; sin tomarlo, nunca", async () => {
    const { repo, organizationId } = buildRestaurantFixture();
    const sin217 = new Proxy(repo, { get: (t, k) => (k === "renovarTurnoWhatsApp" ? async () => null : Reflect.get(t, k, t)) }) as RestaurantesRepository;
    let ahora = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => ahora);
    const turno = new ArrendamientoDeTurno(organizationId, actorHash(TEL), "wamid.1", 45);
    expect(await turno.sigueVigente(sin217)).toBe(false);
    expect(await turno.tomar(sin217)).toBe(true);
    ahora += 39_000;
    expect(await turno.sigueVigente(sin217)).toBe(true);
    ahora += 2_000;
    expect(await turno.sigueVigente(sin217)).toBe(false);
  });
});

describe("que falta contestar", () => {
  it("lo que llego mientras el modelo pensaba no se da por contestado aunque este antes de la respuesta", () => {
    const hilo = [u("uno", "1"), u("dos", "2"), a("respuesta a uno", "1")];
    expect(usuariosRespondidos(hilo)).toBe(1);
    expect(analizarHistorial(hilo, 1).pendientes.map((m) => m.content)).toEqual(["dos"]);
    // Respuestas anteriores a esa marca, o de una persona: cuenta la posicion, como siempre.
    expect(usuariosRespondidos([u("uno", "1"), u("dos", "2"), a("respuesta")])).toBe(2);
    expect(usuariosRespondidos([...hilo, { role: "assistant", content: "yo le atiendo", autor: "humano" }])).toBe(2);
  });

  it("el modelo ve lo pendiente en el orden en que se mando, aunque una nota de voz se guarde despues", () => {
    const hilo = [u("y dos aguas", "2", "2026-12-27T10:00:05Z"), u("[Nota de voz transcrita] tres tacos", "1", "2026-12-27T10:00:00Z")];
    expect(analizarHistorial(hilo, 0).vista.map((m) => m.content)).toEqual(["[Nota de voz transcrita] tres tacos", "y dos aguas"]);
  });
});

describe("turno por tramos", () => {
  const args = (f: ReturnType<typeof buildRestaurantFixture>, messageId = "w1") => ({ organizationId: f.organizationId, messageId, phone: TEL });

  it("si el arrendamiento se perdio mientras el modelo pensaba, no guarda ni envia nada y no toca el turno del nuevo dueno", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const f = buildRestaurantFixture();
    const r = await recibirMensajeConEspera(f.repo, { ...args(f), body: "hola" });
    if (r.estado !== "responder") throw new Error(r.estado);
    const nuevo = new ArrendamientoDeTurno(f.organizationId, actorHash(TEL), "w1", 45);
    const handler: WhatsAppTurnHandler = {
      handleInboundMessage: async ({ sigueVigente }) => {
        expect(await sigueVigente!(f.repo)).toBe(true);
        await r.turno.soltar(f.repo); // vencio
        expect(await nuevo.tomar(f.repo)).toBe(true);
        expect(await sigueVigente!(f.repo)).toBe(false);
        return { reply: "tarde", orderId: null, propertyId: null };
      },
    };
    const salida = await responderTrasEspera(f.repo, handler, { ...args(f), phoneNumberId: "pn", turno: r.turno });
    expect(salida).toEqual({ ok: false, retryable: false });
    expect(f.repo.getOutbox()).toHaveLength(0);
    expect(await nuevo.sigueVigente(f.repo)).toBe(true);
  });

  it("nunca hay un tramo abierto mientras corre el turno del agente", async () => {
    const f = buildRestaurantFixture();
    let abiertos = 0;
    const base = comoTramos(f.repo);
    const tramos: typeof base = { tramo: async (fn) => ((abiertos += 1), base.tramo(fn).finally(() => (abiertos -= 1))) };
    const vistos: number[] = [];
    const handler: WhatsAppTurnHandler = { handleInboundMessage: async () => (vistos.push(abiertos), { reply: "ok", orderId: null, propertyId: null }) };
    const r = await recibirMensajeConEspera(tramos, { ...args(f), body: "hola" });
    if (r.estado !== "responder") throw new Error(r.estado);
    expect(await responderTrasEspera(tramos, handler, { ...args(f), phoneNumberId: "pn", turno: r.turno })).toMatchObject({ ok: true, reply: expect.stringContaining("ok") });
    expect(vistos).toEqual([0]);
  });

  it("con mensajes llegando en cada pasada, al agotar las pasadas pide reintento en vez de dejar el ultimo sin respuesta", async () => {
    const f = buildRestaurantFixture();
    let n = 0;
    const handler: WhatsAppTurnHandler = {
      handleInboundMessage: async () => {
        n += 1;
        expect((await recibirMensajeConEspera(f.repo, { ...args(f, `extra${n}`), body: `extra ${n}` })).estado).toBe("absorbido");
        return { reply: `r${n}`, orderId: null, propertyId: null };
      },
    };
    const r = await recibirMensajeConEspera(f.repo, { ...args(f), body: "hola" });
    if (r.estado !== "responder") throw new Error(r.estado);
    expect(await responderTrasEspera(f.repo, handler, { ...args(f), phoneNumberId: "pn", turno: r.turno })).toEqual({ ok: false, retryable: true });
    // El reintento del mismo mensaje toma el turno y contesta lo que falto, sin repetir lo ya contestado.
    const otra = await recibirMensajeConEspera(f.repo, { ...args(f), body: "hola" });
    if (otra.estado !== "responder") throw new Error(otra.estado);
    const vistos: string[] = [];
    await responderTrasEspera(f.repo, { handleInboundMessage: async ({ messages }) => (vistos.push(messages.at(-1)!.content), { reply: "fin", orderId: null, propertyId: null }) }, { ...args(f), phoneNumberId: "pn", turno: otra.turno, desdeUsuario: otra.desdeUsuario });
    expect(vistos).toEqual([`extra ${n}`]);
  });

  it("el barredor no contesta por WhatsApp un mensaje de la demo publica", async () => {
    const f = buildRestaurantFixture();
    const handler: WhatsAppTurnHandler = { handleInboundMessage: async () => Promise.reject(new Error("no deberia correr")) };
    const r = await retomarTurnoHuerfano(f.repo, handler, { organizationId: f.organizationId, messageId: "demo-widget:abc", phone: TEL, propertyId: null, phoneNumberId: "pn" }, { inicioMs: Date.now() });
    expect(r).toEqual({ ok: false, retryable: false });
    expect(f.repo.getOutbox()).toHaveLength(0);
  });
});
