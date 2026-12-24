// @vitest-environment jsdom
// Alta y activación de sucursal en el panel: qué se pide al servidor en cada paso y qué ve quien no puede o a quien le falta algo.
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActivacionSucursal } from "../src/verticals/restaurantes/components/sucursales/ActivacionSucursal.tsx";
import { AsistenteSucursal } from "../src/verticals/restaurantes/components/sucursales/AsistenteSucursal.tsx";
import { changeValue, click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let r: RenderedComponent | undefined;
afterEach(() => {
  r?.unmount();
  r = undefined;
  vi.unstubAllGlobals();
});
const res = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as unknown as Response;
const esperar = () => act(async () => { for (let i = 0; i < 4; i++) await flushMicrotasks(); });
const boton = (texto: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(texto))!;
const base = { apiBaseUrl: "https://api.test", token: "t", orgSlug: "demo", propertyId: "p1" };
const llamadas = (f: ReturnType<typeof vi.fn>, metodo: string) => f.mock.calls.filter(([, i]) => (i as RequestInit | undefined)?.method === metodo).map(([u, i]) => [String(u).replace("https://api.test", ""), JSON.parse(String((i as RequestInit).body))]);

describe("AsistenteSucursal", () => {
  it("un fallo después de crear no la crea dos veces al reintentar", async () => {
    let fallos = 0;
    const f = vi.fn(async (u: string, i?: RequestInit) => {
      if (u.endsWith("/zona-horaria")) return res({ zonaHoraria: "America/Merida" });
      if (i?.method === "POST") return res({ propertyId: "n1", slug: "norte", status: "inactive" }, 201);
      if (i?.method === "PATCH") return fallos++ === 0 ? res({ message: "Sin conexión con la base." }, 503) : res({ branch: {} });
      return res({ branch: { address: null, lat: null, lng: null } });
    });
    vi.stubGlobal("fetch", f);
    r = renderComponent(<MemoryRouter><AsistenteSucursal {...base} origenes={[]} onCerrar={() => undefined} /></MemoryRouter>);
    await esperar();
    changeValue(document.querySelector<HTMLInputElement>("#alta-nombre")!, "Norte");
    changeValue(document.querySelector<HTMLInputElement>("#alta-telefono")!, "9990001122");
    const enviar = async () => { act(() => { document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await esperar(); };
    await enviar();
    expect(document.body.textContent).toContain("Sin conexión con la base.");
    await enviar();
    expect(llamadas(f, "POST")).toEqual([["/v1/restaurantes/demo/admin/alta-sucursal", { nombre: "Norte", zonaHoraria: "America/Merida" }]]);
    expect(document.querySelector("#alta-direccion")).not.toBeNull();
  });

  it("«solo para recoger» conserva la política y no toca las colonias", async () => {
    const politica = { horario: [{ dias: [1], abre: "12:00", cierra: "22:00" }], pedidoMinimoDomicilio: 80, pedidoMinimoRecoger: null, propinaPolitica: null, diasDomicilio: [1] };
    const f = vi.fn(async (u: string, i?: RequestInit) => (i?.method === "PUT" ? res({}) : u.endsWith("/politica") ? res(politica) : u.endsWith("/config/zonas") ? res({ zonas: [] }) : res({ zoneIds: [] })));
    vi.stubGlobal("fetch", f);
    const cerrar = vi.fn();
    r = renderComponent(<MemoryRouter><AsistenteSucursal {...base} sucursal={{ propertyId: "n1", nombre: "Norte" }} solo="zona_de_entrega" origenes={[]} onCerrar={cerrar} /></MemoryRouter>);
    await esperar();
    click(document.querySelector<HTMLInputElement>('input[type="radio"][value="recoger"]')!);
    act(() => { document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await esperar();
    expect(llamadas(f, "PUT")).toEqual([["/v1/restaurantes/p1/admin/config/sucursales/n1/politica", { ...politica, aceptaDomicilio: false }]]);
    expect(cerrar).toHaveBeenCalledWith(true);
  });
});

describe("ActivacionSucursal", () => {
  const pinta = (hecho: boolean, seActivaDesdeElPanel = true, onActivada = vi.fn()) => {
    r = renderComponent(
      <MemoryRouter>
        <ActivacionSucursal {...base} sucursal={{ propertyId: "n1", nombre: "Norte", seActivaDesdeElPanel, pasos: [{ id: "menu", hecho: true }, { id: "horario", hecho }, { id: "zona_de_entrega", hecho: true }] }} origenes={[]} onCambio={() => undefined} onActivada={onActivada} />
      </MemoryRouter>,
    );
    return onActivada;
  };

  it("con un pendiente no deja activar y dice cuántos faltan", () => {
    pinta(false);
    expect(boton("Activar sucursal").disabled).toBe(true);
    expect(document.body.textContent).toContain("Falta 1 paso");
    expect(document.querySelector('[aria-label="Completar Horario de Norte"]')).not.toBeNull();
  });

  it("completa: confirma y activa en el servidor", async () => {
    const f = vi.fn(async () => res({ status: "active" }));
    vi.stubGlobal("fetch", f);
    const lista = pinta(true);
    click(boton("Activar sucursal"));
    await esperar();
    expect(f).not.toHaveBeenCalled();
    click([...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button, [role="dialog"] button')].find((b) => b.textContent === "Activar sucursal")!);
    await esperar();
    expect(llamadas(f, "POST")[0]![0]).toBe("/v1/restaurantes/demo/admin/alta-sucursal/n1/activar");
    expect(lista).toHaveBeenCalled();
  });

  it("la que pausó la plataforma no se activa desde aquí", () => {
    pinta(true, false);
    expect(boton("Activar sucursal")).toBeUndefined();
    expect(document.body.textContent).toContain("Atiende dejó en pausa");
  });
});
