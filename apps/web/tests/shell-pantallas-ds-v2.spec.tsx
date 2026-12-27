// @vitest-environment jsdom
//
// PR-11 de diseno-ux: las pantallas de shell (aceptar invitacion, elegir organizacion, sin
// organizacion, selector de vertical) pasan a tokens y primitivos del DS v2. Esta prueba fija
// que el comportamiento NO cambio: validacion local, navegacion y textos.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { act } from "react";
import { AceptarInvitacionPage } from "../src/shell/AceptarInvitacion.tsx";
import { SeleccionarOrganizacionPage } from "../src/shell/SeleccionarOrganizacion.tsx";
import { SinOrganizacionPage } from "../src/shell/SinOrganizacion.tsx";
import { renderComponent, type RenderedComponent } from "./test-utils/render.tsx";
import { installMatchMediaStub, installMemoryLocalStorage } from "./test-utils/memory-storage.ts";
import { guardarInvitacionPendiente, leerInvitacionPendiente, persistSession, readPersistedSession } from "../src/lib/auth-client.ts";
import type { LoginSession } from "../src/lib/auth-client.ts";

let rendered: RenderedComponent | undefined;

beforeEach(() => {
  installMatchMediaStub();
  installMemoryLocalStorage();
});
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.restoreAllMocks();
});

function Ubicacion() {
  return <output data-testid="ruta">{useLocation().pathname}</output>;
}

function escribir(el: HTMLInputElement, valor: string) {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("AceptarInvitacionPage", () => {
  const NUEVA = { cuenta: "nueva", correo: "a***@x.mx", organizacion: "Los Taquitos de PM" };
  const EXISTENTE = { ...NUEVA, cuenta: "existente" };
  const SESION: LoginSession = { token: "t", refreshToken: "r", email: "ana@x.mx", organizations: [{ id: "o1", slug: "uno", nombre: "Uno", vertical: "restaurantes", rol: "owner" }] };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const boton = (texto: string) => [...rendered!.container.querySelectorAll("button")].find((b) => b.textContent === texto);
  const pulsar = async (texto: string) => {
    await act(async () => boton(texto)!.click());
    await act(async () => new Promise((r) => setTimeout(r, 0)));
  };

  /** Monta la pantalla con el token en la URL (o sin él) y espera la consulta. */
  async function montar(responder: (url: string, init: RequestInit) => Response, ruta = "/aceptar-invitacion?token=abc123") {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => responder(String(url), init ?? {}));
    const onAccepted = vi.fn();
    rendered = renderComponent(
      <MemoryRouter initialEntries={[ruta]}>
        <Ubicacion />
        <Routes>
          <Route path="/aceptar-invitacion" element={<AceptarInvitacionPage apiBaseUrl="http://api.test" onAccepted={onAccepted} />} />
          <Route path="*" element={null} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    const aceptaciones = () => fetchSpy.mock.calls.filter((c) => String(c[0]) === "http://api.test/auth/accept-invite");
    return { onAccepted, aceptaciones, fetchSpy, c: rendered.container };
  }

  it("cuenta nueva: consulta el token de la URL, pide nombre y contraseña y NO acepta si las contraseñas no coinciden", async () => {
    const { c, onAccepted, aceptaciones } = await montar(() => json(NUEVA));
    expect(c.textContent).toContain("Únete a Los Taquitos de PM");
    const campos = [...c.querySelectorAll("input")];
    expect(campos).toHaveLength(3);
    for (const input of campos) expect(c.querySelector(`label[for="${input.id}"]`)).not.toBeNull();
    escribir(campos[0]!, "Ana Prueba");
    escribir(campos[1]!, "contrasena-uno");
    escribir(campos[2]!, "contrasena-dos");
    await pulsar("Crear cuenta y entrar");
    expect(c.querySelector('[role="alert"]')?.textContent).toBe("Las contraseñas no coinciden.");
    expect(aceptaciones()).toHaveLength(0);
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it("dice a qué se está diciendo que sí: rol, sucursal y qué se podrá hacer; sin esos datos no lo inventa", async () => {
    const { c } = await montar(() => json({ ...NUEVA, rol: "repartidor", sucursales: ["Centro"] }));
    const detalle = c.querySelector('[data-testid="detalle-invitacion"]')!.textContent;
    expect(detalle).toContain("Repartidor · Centro");
    expect(detalle).toContain("abrir la ruta");
    expect(c.querySelector('[data-testid="imagen-pase"]')!.getAttribute("src")).toContain("moto");
    rendered!.unmount();
    const { c: sin } = await montar(() => json(NUEVA));
    expect(sin.querySelector('[data-testid="detalle-invitacion"]')).toBeNull();
  });

  it("sin código en el enlace lo pide, sin llamar al servidor", async () => {
    const { c, fetchSpy } = await montar(() => json(NUEVA), "/aceptar-invitacion");
    expect([...c.querySelectorAll("label")].map((l) => l.textContent)).toEqual([expect.stringContaining("Código de invitación")]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("cuenta existente sin sesión: no hay campos de contraseña; va a iniciar sesión y la invitación queda esperando", async () => {
    const { c, aceptaciones } = await montar(() => json(EXISTENTE));
    expect(c.querySelectorAll("input")).toHaveLength(0);
    expect(boton("Aceptar invitación")).toBeUndefined();
    await pulsar("Iniciar sesión");
    expect(c.querySelector('[data-testid="ruta"]')?.textContent).toBe("/restaurantes/login");
    expect(leerInvitacionPendiente(window.localStorage)).toBe("abc123");
    expect(aceptaciones()).toHaveLength(0);
  });

  it("de vuelta con sesión (sin token en la URL): acepta con ella, guarda la sesión nueva y olvida la invitación", async () => {
    guardarInvitacionPendiente(window.localStorage, "abc123");
    persistSession(window.localStorage, SESION);
    const { onAccepted, aceptaciones } = await montar((url) => json(url.endsWith("/consultar") ? EXISTENTE : { ...SESION, token: "t2" }), "/aceptar-invitacion");
    await pulsar("Aceptar invitación");
    expect(aceptaciones()).toHaveLength(1);
    expect((aceptaciones()[0]![1]!.headers as Record<string, string>)["authorization"]).toBe("Bearer t");
    expect(onAccepted).toHaveBeenCalledWith(expect.objectContaining({ token: "t2" }), "/restaurantes/uno");
    expect(leerInvitacionPendiente(window.localStorage)).toBeNull();
  });

  it("con la sesión de otra cuenta: lo explica y ofrece cambiar de cuenta, cerrando la abierta", async () => {
    persistSession(window.localStorage, SESION);
    const { c, onAccepted, fetchSpy } = await montar((url) => (url.endsWith("/consultar") ? json(EXISTENTE) : json({ code: "staff_invite_otra_cuenta", message: "Esta invitación es para b***@x.mx." }, 403)));
    await pulsar("Aceptar invitación");
    expect(c.querySelector('[role="alert"]')?.textContent).toContain("Esta invitación es para b***@x.mx.");
    expect(onAccepted).not.toHaveBeenCalled();
    await pulsar("Entrar con otra cuenta");
    expect(readPersistedSession(window.localStorage)).toBeNull();
    expect(fetchSpy.mock.calls.some((l) => String(l[0]).endsWith("/auth/logout"))).toBe(true);
    expect(c.querySelector('[data-testid="ruta"]')?.textContent).toBe("/restaurantes/login");
  });

  it("si ya es parte del equipo, ofrece ir a su panel", async () => {
    persistSession(window.localStorage, SESION);
    const { c } = await montar((url) => (url.endsWith("/consultar") ? json(EXISTENTE) : json({ code: "staff_invite_ya_miembro", message: "Ya eres parte de este equipo." }, 409)));
    await pulsar("Aceptar invitación");
    expect(boton("Aceptar invitación")).toBeUndefined();
    await pulsar("Ir a mi panel");
    expect(c.querySelector('[data-testid="ruta"]')?.textContent).toBe("/restaurantes/uno");
  });
});

describe("SeleccionarOrganizacionPage", () => {
  const session: LoginSession = {
    token: "t",
    refreshToken: "r",
    email: "ana@example.com",
    organizations: [
      { id: "o1", slug: "uno", nombre: "Restaurante Uno", vertical: "restaurantes", rol: "owner" },
      { id: "o2", slug: "dos", nombre: "Restaurante Dos", vertical: "restaurantes", rol: "repartidor" },
      { id: "o3", slug: "otra", nombre: "Otro giro", vertical: "otro_giro", rol: "owner" },
    ],
  };

  function montar(state: unknown) {
    return renderComponent(
      <MemoryRouter initialEntries={[{ pathname: "/elegir", state }]}>
        <Ubicacion />
        <Routes>
          <Route path="/elegir" element={<SeleccionarOrganizacionPage apiBaseUrl="http://api.test" />} />
          <Route path="*" element={null} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it("dice con qué correo se entró y deja cerrar la sesión para usar otro", async () => {
    const llamadas = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
    persistSession(window.localStorage, session);
    rendered = montar({ session, vertical: "restaurantes" });
    expect(rendered!.container.textContent).toContain("ana@example.com");
    await act(async () => [...rendered!.container.querySelectorAll("button")].find((b) => b.textContent === "Cerrar sesión y usar otro correo")!.click());
    expect(readPersistedSession(window.localStorage)).toBeNull();
    expect(String(llamadas.mock.calls[0]![0])).toBe("http://api.test/auth/logout");
  });

  it("lista solo las organizaciones de la vertical y navega a la elegida", () => {
    rendered = montar({ session, vertical: "restaurantes" });
    const botones = [...rendered.container.querySelectorAll("button")];
    expect(botones.map((b) => b.textContent)).toEqual(["RRestaurante UnoPropietario", "RRestaurante DosRepartidor", "Cerrar sesión y usar otro correo"]);
    act(() => botones[1]!.click());
    expect(rendered.container.querySelector('[data-testid="ruta"]')?.textContent).toBe("/restaurantes/dos/repartidor");
  });

  it("el último que se usó en este equipo queda arriba y marcado; un id que ya no está se ignora", () => {
    window.localStorage.setItem("atiende.negocio.ultimo", "o2");
    rendered = montar({ session: { ...session, organizations: session.organizations.map((o) => (o.id === "o2" ? { ...o, sucursales: 3, logoUrl: "https://logos.test/dos.png" } : o)) }, vertical: "restaurantes" });
    const primero = rendered.container.querySelector("li button")!;
    expect(primero.textContent).toBe("Restaurante DosRepartidor · 3 sucursalesEl último que usaste");
    expect(primero.querySelector("img")!.getAttribute("src")).toBe("https://logos.test/dos.png");
    expect(rendered.container.querySelectorAll("[data-ultimo]")).toHaveLength(1);
    rendered.unmount();
    window.localStorage.setItem("atiende.negocio.ultimo", "otra-cuenta");
    rendered = montar({ session, vertical: "restaurantes" });
    expect(rendered.container.querySelectorAll("[data-ultimo]")).toHaveLength(0);
    act(() => rendered!.container.querySelectorAll<HTMLElement>("li button")[1]!.click());
    expect(window.localStorage.getItem("atiende.negocio.ultimo")).toBe("o2");
    window.localStorage.removeItem("atiende.negocio.ultimo");
  });

  it("al recargar (sin estado) usa la sesión guardada en el navegador", () => {
    window.localStorage.setItem("atiende.restaurantes.session", JSON.stringify(session));
    try {
      rendered = montar(null);
      expect(rendered.container.querySelectorAll("button")).toHaveLength(3);
    } finally {
      window.localStorage.removeItem("atiende.restaurantes.session");
    }
  });

  it("sin sesión en ninguna parte lo dice y ofrece volver a entrar", () => {
    rendered = montar(null);
    expect(rendered.container.textContent).toContain("No pudimos recuperar tu sesión");
    expect(rendered.container.querySelector('a[href="/restaurantes/login"]')).not.toBeNull();
  });

  it("sin negocios en la cuenta lo dice", () => {
    rendered = montar({ session, vertical: "tercer_giro" });
    expect(rendered.container.textContent).toContain("todavía no tiene acceso a ningún negocio");
  });
});

describe("SinOrganizacionPage", () => {
  it("SinOrganizacion usa el correo del estado y deja entrar con otra cuenta", () => {
    rendered = renderComponent(
      <MemoryRouter initialEntries={[{ pathname: "/sin-organizacion", state: { email: "ana@example.com", vertical: "restaurantes" } }]}>
        <SinOrganizacionPage />
      </MemoryRouter>,
    );
    expect(rendered.container.textContent).toContain("ana@example.com");
    expect(rendered.container.querySelector("button")?.textContent).toBe("Entrar con otra cuenta");
  });
});
