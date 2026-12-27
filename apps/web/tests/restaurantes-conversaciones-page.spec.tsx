// @vitest-environment jsdom
//
// R-21: pantalla de Conversaciones. Tres estados honestos (base sin migrar != bandeja vacia), la toma por una persona
// y la escalacion visible. Contrato: lib/conversaciones-client.ts.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversacionesPage } from "../src/verticals/restaurantes/pages/Conversaciones.tsx";
import type { RestaurantesShellContext } from "../src/verticals/restaurantes/RestaurantesShell.tsx";
import { changeValue, click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
let fetchMock: ReturnType<typeof vi.fn>;

const CTX: RestaurantesShellContext = { apiBaseUrl: "https://api.test", token: "tok", propertyId: "prop-1", orgSlug: "demo", role: "staff", staffFullName: "Ana", staffEmail: "ana@example.com" };
const COBERTURA = { sinCobertura: false, turnosVigentes: [], guardia: [{ userId: "u1", nombre: "Ana", turno: "Turno 1", orden: 1 }] };

function json(body: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) } as unknown as Response;
}

const ITEM = {
  canal: "whatsapp", conversationId: "c-1", telefono: "+5219990000001", vistaPrevia: "Quiero hablar con alguien", actividadEn: "2026-09-30T20:00:00.000Z",
  estado: "pendiente", handoffId: "h-1", motivo: "queja", solicitadaEn: "2026-09-30T20:00:00.000Z", tomadaPor: null, tomadaPorNombre: null, resultadoVoz: null,
  escalacion: { nivel: 1, minutosEspera: 6, sinCobertura: false, avisarAdministracion: false, destinatarios: [] },
};

async function esperar(): Promise<void> {
  await act(async () => {
    await flushMicrotasks();
    await flushMicrotasks();
  });
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

describe("ConversacionesPage (restaurantes)", () => {
  it("base sin migrar (disponible:false) muestra el estado honesto, no una bandeja vacia", async () => {
    fetchMock.mockResolvedValue(json({ disponible: false, total: 0, nextOffset: null, cobertura: COBERTURA, items: [] }));
    rendered = renderComponent(<ConversacionesPage {...CTX} />);
    await esperar();
    expect(rendered.container.textContent).toContain("Conversaciones no disponibles aún");
    expect(rendered.container.textContent).not.toContain("Sin conversaciones");
  });

  it.each([[true, true], [undefined, true], [false, false]])("voz=%s: textos y filtro de llamadas visibles = %s; la lista de avisos del agente siempre está", async (voz, visibles) => {
    fetchMock.mockResolvedValue(json({ disponible: true, total: 1, nextOffset: null, cobertura: COBERTURA, items: [ITEM] }));
    rendered = renderComponent(<ConversacionesPage {...CTX} capacidades={voz === undefined ? {} : { voz }} />);
    await esperar();
    const texto = rendered.container.textContent ?? "";
    expect(/llamadas/i.test(texto)).toBe(visibles);
    expect(texto).toContain(visibles ? "Llamadas por devolver" : "Clientes por contactar");
    expect(texto).toContain("Te esperan");
  });

  it("«Ver más» trae la página siguiente sin repetir y desaparece al llegar al final; lo escrito se conserva al cambiar de conversación", async () => {
    const otro = (n: number) => ({ ...ITEM, conversationId: `c-${n}`, handoffId: `h-${n}`, estado: "tomada", telefono: `+521999000000${n}` });
    fetchMock.mockImplementation(async (url: string) => {
      const u = new URL(String(url));
      const m = /\/conversaciones\/whatsapp\/(c-\d)$/.exec(u.pathname);
      if (m) return json({ canal: "whatsapp", conversationId: m[1], transcripcionDisponible: true, mensajes: [], handoff: { handoffId: "h", estado: "tomada", solicitadoPor: "agente", motivo: null, solicitadaEn: ITEM.solicitadaEn, tomadaPor: "u1", tomadaPorNombre: "Ana" }, notas: [] });
      if (u.pathname.endsWith("/conversaciones")) {
        const segunda = u.searchParams.get("offset") !== "0";
        return json({ disponible: true, total: 3, nextOffset: segunda ? null : 25, cobertura: COBERTURA, items: segunda ? [otro(2), otro(3)] : [otro(1), otro(2)] });
      }
      return json({});
    });
    rendered = renderComponent(<ConversacionesPage {...CTX} />);
    await esperar();
    const filas = () => [...rendered!.container.querySelectorAll<HTMLElement>("[aria-label='Conversaciones'] li button")];
    const verMas = () => [...rendered!.container.querySelectorAll("button")].find((b) => b.textContent === "Ver más conversaciones");
    expect(filas()).toHaveLength(2);
    click(verMas()!);
    await esperar();
    expect(filas()).toHaveLength(3);
    expect(verMas()).toBeUndefined();
    click(filas()[0]!);
    await esperar();
    const respuesta = () => rendered!.container.querySelector("textarea")!;
    await act(async () => changeValue(respuesta(), "Con gusto, en un momento"));
    click(filas()[2]!);
    await esperar();
    expect(respuesta().value).toBe("");
    click(filas()[0]!);
    await esperar();
    expect(respuesta().value).toBe("Con gusto, en un momento");
  });

  it("lista una toma pendiente con su aviso de escalacion y quien esta de guardia", async () => {
    fetchMock.mockResolvedValue(json({ disponible: true, total: 1, nextOffset: null, cobertura: COBERTURA, items: [ITEM] }));
    rendered = renderComponent(<ConversacionesPage {...CTX} />);
    await esperar();
    const texto = rendered.container.textContent ?? "";
    expect(texto).toContain("Te esperan");
    expect(texto).toContain("6 min sin respuesta: avisar al respaldo");
    expect(texto).toContain("Ana, Turno 1 (principal)");
  });

  it("al elegir la conversacion y tomarla manda POST .../tomar y recarga la bandeja", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/tomar")) return json({ handoffId: "h-1", estado: "tomada" }, 201);
      if (String(url).includes("/conversaciones/whatsapp/c-1")) {
        return json({ canal: "whatsapp", conversationId: "c-1", transcripcionDisponible: true, mensajes: [{ rol: "cliente", texto: "Quiero hablar con alguien", creadoEn: null }], handoff: { handoffId: "h-1", estado: "pendiente", solicitadoPor: "agente", motivo: "queja", solicitadaEn: ITEM.solicitadaEn, tomadaPor: null, tomadaPorNombre: null }, notas: [] });
      }
      void init;
      return json({ disponible: true, total: 1, nextOffset: null, cobertura: COBERTURA, items: [ITEM] });
    });
    rendered = renderComponent(<ConversacionesPage {...CTX} />);
    await esperar();
    const fila = rendered.container.querySelector("[aria-label='Conversaciones'] li button");
    expect(fila).not.toBeNull();
    click(fila!);
    await esperar();
    const tomar = Array.from(rendered.container.querySelectorAll("button")).find((b) => b.textContent === "Tomar conversación");
    expect(tomar).toBeDefined();
    click(tomar!);
    await esperar();
    const post = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/conversaciones/whatsapp/c-1/tomar"));
    expect(post?.[1]).toMatchObject({ method: "POST" });
    expect(rendered.container.textContent).toContain("La conversación es tuya: el agente ya no responde.");
  });

  it("PR-4: el hilo muestra la hora real de cada mensaje y su autor (cliente, agente, persona con nombre, personal de la app); los viejos sin hora no la inventan", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("/conversaciones/whatsapp/c-1")) {
        return json({
          canal: "whatsapp", conversationId: "c-1", transcripcionDisponible: true,
          mensajes: [
            { rol: "cliente", texto: "Quiero cambiar mi pedido", creadoEn: "2026-10-30T18:00:00.000Z" },
            { rol: "agente", texto: "Claro, le paso con una persona", creadoEn: "2026-10-30T18:00:05.000Z" },
            { rol: "humano", texto: "Soy Ana, le ayudo", creadoEn: "2026-10-30T18:05:00.000Z", autor: "Ana Pérez", autorId: "u1" },
            { rol: "humano", texto: "Respuesta sin nombre", creadoEn: "2026-10-30T18:06:00.000Z", autor: null, autorId: null },
            { rol: "humano_app", texto: "Ya va su pedido", creadoEn: "2026-10-30T18:09:00.000Z" },
            { rol: "cliente", texto: "Mensaje viejo sin hora", creadoEn: null },
          ],
          handoff: { handoffId: "h-1", estado: "tomada", solicitadoPor: "staff", motivo: "personal_app", solicitadaEn: ITEM.solicitadaEn, tomadaPor: null, tomadaPorNombre: null }, notas: [],
        });
      }
      return json({ disponible: true, total: 1, nextOffset: null, cobertura: COBERTURA, items: [ITEM] });
    });
    rendered = renderComponent(<ConversacionesPage {...CTX} />);
    await esperar();
    click(rendered.container.querySelector("[aria-label='Conversaciones'] li button")!);
    await esperar();
    const lineas = Array.from(rendered.container.querySelectorAll("section[aria-label='Mensajes'] .msg")).map((p) => p.textContent ?? "");
    expect(lineas).toHaveLength(6);
    const hora = (iso: string) => new Date(iso).toLocaleTimeString("es-MX", { timeStyle: "short", timeZone: "America/Mexico_City" });
    expect(lineas).toEqual([
      `Quiero cambiar mi pedido${hora("2026-10-30T18:00:00.000Z")}`,
      `Claro, le paso con una persona${hora("2026-10-30T18:00:05.000Z")}`,
      `Soy Ana, le ayudo${hora("2026-10-30T18:05:00.000Z")}`,
      `Respuesta sin nombre${hora("2026-10-30T18:06:00.000Z")}`,
      `Ya va su pedido${hora("2026-10-30T18:09:00.000Z")}`,
      "Mensaje viejo sin hora",
    ]);
    const voces = Array.from(rendered.container.querySelectorAll<HTMLElement>("[data-testid=hilo-voz]")).map((v) => [v.dataset.voz, v.querySelector("span")?.textContent]);
    expect(voces).toEqual([["cliente", "Cliente"], ["agente", "Agente"], ["persona", "Ana Pérez"], ["persona", "Persona del equipo"], ["persona", "Personal (app)"], ["cliente", "Cliente"]]);
    expect(rendered.container.querySelectorAll("[data-testid=hilo-dia]")).toHaveLength(1);
    expect(rendered.container.querySelector("[data-testid=hilo-hito]")).toBeNull();
    expect(rendered.container.textContent).toContain("El personal atiende desde la app de WhatsApp Business");
    expect(rendered.container.textContent).not.toContain("Motivo: personal_app");
  });

  it("un 409 al tomar se muestra como aviso y no rompe la pantalla", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/tomar")) return json({ message: "Esta conversación ya la tiene otra persona." }, 409);
      if (String(url).includes("/conversaciones/whatsapp/c-1")) {
        return json({ canal: "whatsapp", conversationId: "c-1", transcripcionDisponible: true, mensajes: [], handoff: null, notas: [] });
      }
      return json({ disponible: true, total: 1, nextOffset: null, cobertura: COBERTURA, items: [{ ...ITEM, estado: "agente", handoffId: null, escalacion: null }] });
    });
    rendered = renderComponent(<ConversacionesPage {...CTX} />);
    await esperar();
    click(rendered.container.querySelector("[aria-label='Conversaciones'] li button")!);
    await esperar();
    click(Array.from(rendered.container.querySelectorAll("button")).find((b) => b.textContent === "Tomar conversación")!);
    await esperar();
    expect(rendered.container.textContent).toContain("ya la tiene otra persona");
    // QA-restaurantes-R1-botones-04: un fallo se anuncia como alerta (no como el estado de exito).
    const alerta = rendered.container.querySelector('[role="alert"]');
    expect(alerta?.textContent).toContain("ya la tiene otra persona");
    expect(rendered.container.querySelector('[role="status"]')).toBeNull();
  });

  it("un exito se anuncia como estado (role=status), no como alerta", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/tomar")) return json({ handoffId: "h-1", estado: "tomada" }, 201);
      if (String(url).includes("/conversaciones/whatsapp/c-1")) {
        return json({ canal: "whatsapp", conversationId: "c-1", transcripcionDisponible: true, mensajes: [], handoff: null, notas: [] });
      }
      return json({ disponible: true, total: 1, nextOffset: null, cobertura: COBERTURA, items: [{ ...ITEM, estado: "agente", handoffId: null, escalacion: null }] });
    });
    rendered = renderComponent(<ConversacionesPage {...CTX} />);
    await esperar();
    click(rendered.container.querySelector("[aria-label='Conversaciones'] li button")!);
    await esperar();
    click(Array.from(rendered.container.querySelectorAll("button")).find((b) => b.textContent === "Tomar conversación")!);
    await esperar();
    expect(rendered.container.querySelector('[role="status"]')?.textContent).toContain("La conversación es tuya");
    expect(rendered.container.querySelector('[role="alert"]')).toBeNull();
  });
});
