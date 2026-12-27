// @vitest-environment jsdom
//
// R-16: pantalla Avisos. Cada persona ve y edita SUS avisos; owner/admin ven ademas la matriz del equipo y el tiempo de gracia de la entrega
// tardia por sucursal. Cada control llama al servidor (que re-valida) y el estado solo cambia cuando el servidor confirma.
import { notify } from "@atiende/ui";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cambiosDe, reglaDe } from "../src/verticals/restaurantes/components/EntregaTardia.tsx";
import { AvisosStaffPage } from "../src/verticals/restaurantes/pages/AvisosStaff.tsx";
import type { RestaurantesShellContext } from "../src/verticals/restaurantes/RestaurantesShell.tsx";
import { changeValue, click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
let fetchMock: ReturnType<typeof vi.fn>;
const CTX: RestaurantesShellContext = { apiBaseUrl: "https://api.test", token: "tok", propertyId: "prop-1", orgSlug: "demo", role: "owner", staffFullName: "Ana", staffEmail: "ana@example.com" };
const RUTA = "https://api.test/v1/restaurantes/prop-1/admin/avisos";

const EVENTOS = [
  { tipo: "restaurantes.pedido.nuevo", etiqueta: "Pedido nuevo", descripcion: "Entra un pedido.", sonidoAplica: true },
  { tipo: "restaurantes.pedido.entrega_tardia", etiqueta: "Entrega tardía", descripcion: "Un pedido pasó de su hora prometida.", sonidoAplica: false },
];
const pref = (tipo: string, enabled = true, sonido = true) => ({ tipo, enabled, sonido });
const MIAS = EVENTOS.map((e) => pref(e.tipo));
const OWNER_BODY = {
  disponible: true,
  eventos: EVENTOS,
  mias: MIAS,
  equipo: [
    { userId: "u-ana", fullName: "Ana", email: "ana@example.com", verticalRole: "owner", preferencias: MIAS },
    { userId: "u-beto", fullName: "Beto", email: "beto@example.com", verticalRole: "staff", preferencias: MIAS },
  ],
  umbrales: [
    { propertyId: "p1", nombre: "Centro", entregaTardiaMin: 30 },
    { propertyId: "p2", nombre: "Norte", entregaTardiaMin: null },
  ],
  umbralMin: 10,
  umbralMax: 240,
  umbralDefectoMin: 45,
};
const STAFF_BODY = { disponible: true, eventos: EVENTOS, mias: MIAS, equipo: null, umbrales: null, umbralDefectoMin: 45 };

function json(body: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) } as unknown as Response;
}
async function esperar(): Promise<void> {
  await act(async () => {
    await flushMicrotasks();
    await flushMicrotasks();
  });
}
function conGet(body: unknown) {
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => (init?.method === "PUT" ? json({ ok: true }) : json(body)));
}
const puts = () => fetchMock.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === "PUT");
const cuerpo = (call: unknown[]) => JSON.parse(String((call[1] as RequestInit).body)) as Record<string, unknown>;
const q = (sel: string) => rendered!.container.querySelector<HTMLElement>(sel);

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("AvisosStaffPage -- Lo que me llega", () => {
  it("el staff ve SOLO 'Lo que me llega' (sin matriz del equipo ni tiempo de gracia)", async () => {
    conGet(STAFF_BODY);
    rendered = renderComponent(<AvisosStaffPage {...CTX} role="staff" />);
    await esperar();
    const texto = rendered.container.textContent!;
    expect(texto).toContain("Lo que me llega");
    expect(texto).toContain("Pedido nuevo");
    expect(texto).not.toContain("Avisos del equipo");
    expect(texto).not.toContain("Minutos");
    expect(fetchMock.mock.calls[0]![0]).toBe(RUTA);
  });

  it("apagar un aviso manda la preferencia PROPIA (sin userId) y el interruptor cambia al confirmar el servidor", async () => {
    const aviso = vi.spyOn(notify, "success").mockImplementation(() => undefined as never);
    conGet(STAFF_BODY);
    rendered = renderComponent(<AvisosStaffPage {...CTX} role="staff" />);
    await esperar();
    const sw = q("button[role='switch'][aria-label='Avisarme: Entrega tardía']")!;
    expect(sw.getAttribute("aria-checked")).toBe("true");
    click(sw);
    await esperar();
    expect(puts()).toHaveLength(1);
    expect(String(puts()[0]![0])).toBe(`${RUTA}/preferencias`);
    expect(cuerpo(puts()[0]!)).toEqual({ tipo: "restaurantes.pedido.entrega_tardia", enabled: false, sonido: true });
    expect(q("button[role='switch'][aria-label='Avisarme: Entrega tardía']")!.getAttribute("aria-checked")).toBe("false");
    expect(aviso).toHaveBeenCalledWith("Cambio guardado.");
  });

  it("el sonido (solo del pedido nuevo) se guarda aparte y se deshabilita si el aviso esta apagado", async () => {
    conGet(STAFF_BODY);
    rendered = renderComponent(<AvisosStaffPage {...CTX} role="staff" />);
    await esperar();
    const sonido = Array.from(rendered.container.querySelectorAll<HTMLInputElement>("input[type='checkbox']")).find((i) => i.closest("label")?.textContent?.includes("Sonido en el navegador"))!;
    expect(rendered.container.textContent!.match(/Sonido en el navegador/g)).toHaveLength(1);
    click(sonido);
    await esperar();
    expect(cuerpo(puts()[0]!)).toEqual({ tipo: "restaurantes.pedido.nuevo", enabled: true, sonido: false });
    click(q("button[role='switch'][aria-label='Avisarme: Pedido nuevo']")!);
    await esperar();
    expect(cuerpo(puts()[1]!)).toMatchObject({ tipo: "restaurantes.pedido.nuevo", enabled: false });
    const despues = Array.from(rendered.container.querySelectorAll<HTMLInputElement>("input[type='checkbox']")).find((i) => i.closest("label")?.textContent?.includes("Sonido en el navegador"))!;
    expect(despues.disabled).toBe(true);
  });

  it("si el servidor rechaza el cambio muestra el error y NO cambia el interruptor", async () => {
    const aviso = vi.spyOn(notify, "error").mockImplementation(() => undefined as never);
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => (init?.method === "PUT" ? json({ error: "forbidden", message: "No tienes permiso." }, 403) : json(STAFF_BODY)));
    rendered = renderComponent(<AvisosStaffPage {...CTX} role="staff" />);
    await esperar();
    click(q("button[role='switch'][aria-label='Avisarme: Entrega tardía']")!);
    await esperar();
    expect(q("button[role='switch'][aria-label='Avisarme: Entrega tardía']")!.getAttribute("aria-checked")).toBe("true");
    expect(aviso).toHaveBeenCalledWith(expect.stringMatching(/permiso|No se pudo/));
  });

  it("base sin migrar: estado honesto 'no disponibles aun' y ningun control", async () => {
    conGet({ ...STAFF_BODY, disponible: false, mias: [] });
    rendered = renderComponent(<AvisosStaffPage {...CTX} role="staff" />);
    await esperar();
    expect(rendered.container.textContent).toContain("Avisos no disponibles aún");
    expect(q("button[role='switch']")).toBeNull();
  });

  it("error de carga: muestra el error y 'Reintentar' vuelve a pedir", async () => {
    fetchMock.mockImplementationOnce(async () => json({ error: "internal", message: "Falla del servidor." }, 500));
    rendered = renderComponent(<AvisosStaffPage {...CTX} role="staff" />);
    await esperar();
    const reintentar = Array.from(rendered.container.querySelectorAll("button")).find((b) => /reintentar/i.test(b.textContent ?? ""));
    expect(reintentar).toBeDefined();
    fetchMock.mockImplementation(async () => json(STAFF_BODY));
    click(reintentar!);
    await esperar();
    expect(rendered.container.textContent).toContain("Lo que me llega");
  });
});

describe("AvisosStaffPage -- owner/admin", () => {
  it("la matriz lista al equipo; apagar un aviso de OTRA persona manda su userId", async () => {
    conGet(OWNER_BODY);
    rendered = renderComponent(<AvisosStaffPage {...CTX} />);
    await esperar();
    expect(rendered.container.textContent).toContain("Avisos del equipo");
    click(q("input[aria-label='Entrega tardía para Beto']")!);
    await esperar();
    expect(cuerpo(puts()[0]!)).toEqual({ tipo: "restaurantes.pedido.entrega_tardia", enabled: false, sonido: true, userId: "u-beto" });
    expect((q("input[aria-label='Entrega tardía para Beto']") as HTMLInputElement).checked).toBe(false);
  });

  it("la fila propia se guarda como preferencia propia (sin userId) y refresca 'Lo que me llega'", async () => {
    conGet(OWNER_BODY);
    rendered = renderComponent(<AvisosStaffPage {...CTX} />);
    await esperar();
    click(q("input[aria-label='Entrega tardía para Ana']")!);
    await esperar();
    expect(cuerpo(puts()[0]!)).not.toHaveProperty("userId");
    expect(q("button[role='switch'][aria-label='Avisarme: Entrega tardía']")!.getAttribute("aria-checked")).toBe("false");
  });

  it("un administrador ve DESHABILITADA la fila de un dueño (el servidor lo rechazaria)", async () => {
    conGet(OWNER_BODY);
    rendered = renderComponent(<AvisosStaffPage {...CTX} role="admin" staffEmail="admin@example.com" />);
    await esperar();
    expect((q("input[aria-label='Entrega tardía para Ana']") as HTMLInputElement).disabled).toBe(true);
    expect((q("input[aria-label='Entrega tardía para Beto']") as HTMLInputElement).disabled).toBe(false);
  });

  const boton = (texto: string) => Array.from(rendered!.container.querySelectorAll("button")).find((b) => b.textContent === texto);

  it("entrega tardía: una regla para todas y aparte solo la distinta; un solo «Guardar» manda únicamente lo que cambió y recarga", async () => {
    const aviso = vi.spyOn(notify, "success").mockImplementation(() => undefined as never);
    conGet(OWNER_BODY);
    rendered = renderComponent(<AvisosStaffPage {...CTX} />);
    await esperar();
    // Centro avisa a los 30 y Norte a los de fábrica (45): la regla es 45 y Centro es la distinta.
    expect((q("input[aria-label='Minutos para avisar en todas las sucursales']") as HTMLInputElement).value).toBe("45");
    expect((q("input[aria-label='Minutos para avisar en Centro']") as HTMLInputElement).value).toBe("30");
    expect(q("input[aria-label='Minutos para avisar en Norte']")).toBeNull();
    expect(boton("Guardar")).toBeUndefined();
    changeValue(q("input[aria-label='Minutos para avisar en Centro']") as HTMLInputElement, "60");
    click(boton("Guardar")!);
    await esperar();
    expect(puts()).toHaveLength(1);
    expect(String(puts()[0]![0])).toBe(`${RUTA}/umbral`);
    expect(cuerpo(puts()[0]!)).toEqual({ propertyId: "p1", minutos: 60 });
    expect(aviso).toHaveBeenCalledWith("Cambio guardado.");
    expect(fetchMock.mock.calls.filter((c) => c[0] === RUTA)).toHaveLength(2);
  });

  it("un valor que no es entero o sale del rango no llega al servidor y «Descartar» vuelve a lo guardado", async () => {
    conGet(OWNER_BODY);
    rendered = renderComponent(<AvisosStaffPage {...CTX} />);
    await esperar();
    const todas = () => q("input[aria-label='Minutos para avisar en todas las sucursales']") as HTMLInputElement;
    changeValue(todas(), "");
    click(boton("Guardar")!);
    await esperar();
    expect(rendered.container.querySelector("#gracia-error-todas")?.textContent).toContain("número entero");
    changeValue(todas(), "5");
    click(boton("Guardar")!);
    await esperar();
    expect(rendered.container.querySelector("#gracia-error-todas")?.textContent).toBe("Escribe de 10 a 240 minutos.");
    expect(puts()).toHaveLength(0);
    click(boton("Descartar")!);
    expect(todas().value).toBe("45");
    expect(boton("Guardar")).toBeUndefined();
  });

  it("si falla a la mitad dice en qué sucursal se detuvo y conserva lo escrito", async () => {
    let n = 0;
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => (init?.method === "PUT" ? (n++ === 0 ? json({ ok: true }) : json({ error: "forbidden", message: "No tienes permiso." }, 403)) : json(OWNER_BODY)));
    rendered = renderComponent(<AvisosStaffPage {...CTX} />);
    await esperar();
    changeValue(q("input[aria-label='Minutos para avisar en todas las sucursales']") as HTMLInputElement, "50");
    changeValue(q("input[aria-label='Minutos para avisar en Centro']") as HTMLInputElement, "60");
    click(boton("Guardar")!);
    await esperar();
    expect(q("[data-testid='barra-guardar']")!.textContent).toMatch(/Norte: .*Guardadas 1 de 2\./);
    expect((q("input[aria-label='Minutos para avisar en Centro']") as HTMLInputElement).value).toBe("60");
  });

  it("la regla es la que más sucursales comparten y solo se mandan las que cambian", () => {
    const u = (propertyId: string, entregaTardiaMin: number | null) => ({ propertyId, nombre: propertyId, entregaTardiaMin });
    const siete = [u("a", 40), u("b", 40), u("c", 40), u("d", 40), u("e", null), u("f", 60), u("g", 40)];
    expect(reglaDe(siete, 45)).toEqual({ todas: "40", distintas: { e: "45", f: "60" } });
    expect(cambiosDe(siete, 45, reglaDe(siete, 45))).toEqual([]);
    expect(cambiosDe(siete, 45, { todas: "40", distintas: { f: "60" } })).toEqual([{ propertyId: "e", minutos: 40 }]);
    expect(reglaDe([], 45)).toEqual({ todas: "45", distintas: {} });
  });
});
