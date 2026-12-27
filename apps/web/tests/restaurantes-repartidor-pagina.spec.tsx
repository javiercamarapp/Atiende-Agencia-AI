// @vitest-environment jsdom
//
// Ruta del repartidor: si no cargan sus sucursales (o no tiene ninguna) lo dice con «Reintentar», nunca una pantalla en blanco; y puede cerrar sesion.
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { persistSession, readPersistedSession } from "../src/lib/auth-client.ts";
import type { LoginSession } from "../src/lib/auth-client.ts";
import { claveCola, encolarEntrega, leerPendientes } from "../src/verticals/restaurantes/lib/cola-entrega-offline.ts";
import { RepartidorPedidosPage } from "../src/verticals/restaurantes/pages/Repartidor.tsx";
import { installMemoryLocalStorage } from "./test-utils/memory-storage.ts";
import { flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

const SESION = { token: "t", refreshToken: "r", email: "chofer@example.test", fullName: "Chofer de prueba", organizations: [{ id: "o", slug: "demo", nombre: "Demo", vertical: "restaurantes", rol: "repartidor" }] } as unknown as LoginSession;
const SUCURSAL = { propertyId: "prop-1", name: "Centro", slug: "centro" };
const json = (status: number, cuerpo: unknown) => new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json" } });

let rendered: RenderedComponent | undefined;
let sucursales: () => Response;
let llamadas: string[];

beforeEach(() => {
  installMemoryLocalStorage();
  persistSession(window.localStorage, SESION);
  llamadas = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
    const u = String(url);
    llamadas.push(u);
    if (u.endsWith("/admin/branches")) return sucursales();
    if (u.endsWith("/auth/logout")) return json(200, {});
    if (u.includes("/repartidor/orders")) return json(200, { orders: [] });
    return json(501, { code: "no_implementado", message: "sin ruta" });
  }));
});
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

const esperar = () => act(async () => { for (let i = 0; i < 6; i++) await flushMicrotasks(); });
const texto = () => document.body.textContent ?? "";
const boton = (t: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === t)!;
async function pulsar(el: HTMLElement) {
  await act(async () => { el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })); el.click(); });
  await esperar();
}
async function montar() {
  rendered = renderComponent(
    <MemoryRouter initialEntries={["/restaurantes/demo/repartidor"]}>
      <Routes>
        <Route path="/restaurantes/:orgSlug/repartidor" element={<RepartidorPedidosPage />} />
        <Route path="/restaurantes/login" element={<p>pantalla de acceso</p>} />
      </Routes>
    </MemoryRouter>,
  );
  await esperar();
}

describe("RepartidorPedidosPage", () => {
  it("si fallan las sucursales muestra el error y «Reintentar» las vuelve a pedir", async () => {
    sucursales = () => json(500, { message: "No se pudo" });
    await montar();
    expect(texto()).toContain("No se pudo");
    sucursales = () => json(200, { branches: [SUCURSAL] });
    await pulsar(boton("Reintentar"));
    expect(texto()).toContain("Mi perfil");
  });

  it("sin sucursal asignada lo dice", async () => {
    sucursales = () => json(200, { branches: [] });
    await montar();
    expect(texto()).toContain("sucursal");
    expect(boton("Reintentar")).toBeTruthy();
  });

  it("«Cerrar sesión» en Mi perfil borra la sesion y vuelve al acceso; con entregas sin enviar pregunta antes", async () => {
    sucursales = () => json(200, { branches: [SUCURSAL] });
    encolarEntrega(window.localStorage, claveCola("prop-1", SESION.email), { orderId: "o1", cobradoMonto: 100, llave: "k1", en: Date.now() });
    await montar();
    await pulsar(boton("Mi perfil"));
    await pulsar(boton("Cerrar sesión"));
    expect(document.querySelector("[role=alertdialog]")?.textContent).toContain("Tienes entregas sin enviar");
    await pulsar([...document.querySelectorAll<HTMLElement>("[role=alertdialog] button")].find((b) => b.textContent?.trim() === "Cerrar sesión")!);
    expect(texto()).toContain("pantalla de acceso");
    expect(readPersistedSession(window.localStorage)).toBeNull();
    expect(llamadas.some((u) => u.endsWith("/auth/logout"))).toBe(true);
    expect(leerPendientes(window.localStorage, claveCola("prop-1", SESION.email), Date.now())).toEqual([]);
  });
});
