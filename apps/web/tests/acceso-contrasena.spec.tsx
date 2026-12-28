// @vitest-environment jsdom
//
// Entrada con contraseña: usa POST /auth/login, guarda la sesión, no deja la contraseña escrita tras un fallo y respeta el segundo factor.
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { AccesoContrasenaPage } from "../src/verticals/restaurantes/pages/AccesoContrasena.tsx";
import { changeValue, flushMicrotasks, renderComponent, submitForm, type RenderedComponent } from "./test-utils/render.tsx";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const SESION = { token: "t", refreshToken: "r", email: "revisor@example.test", fullName: "Revisor", organizations: [{ organizationId: "o1", slug: "demo", name: "Demo", vertical: "restaurantes", verticalRole: "admin", platformRole: "admin", propertyIds: null }] };
let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
});

async function entrar(respuesta: () => Response | Promise<Response>) {
  const datos = new Map<string, string>();
  const storage = { getItem: (k: string) => datos.get(k) ?? null, setItem: (k: string, v: string) => void datos.set(k, v), removeItem: (k: string) => void datos.delete(k) };
  const f = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => respuesta());
  const onLoggedIn = vi.fn();
  rendered = renderComponent(
    <MemoryRouter>
      <AccesoContrasenaPage apiBaseUrl="https://api.test" onLoggedIn={onLoggedIn} fetchImpl={f as unknown as typeof fetch} storage={storage} />
    </MemoryRouter>,
  );
  const campo = (tipo: string) => rendered!.container.querySelector<HTMLInputElement>(`input[type=${tipo}]`)!;
  changeValue(campo("email"), "Revisor@Example.test");
  changeValue(campo("password"), "clave-de-prueba");
  submitForm(rendered.container.querySelector("form")!);
  await flushMicrotasks();
  await flushMicrotasks();
  return { f, onLoggedIn, datos, campo, texto: () => rendered!.container.textContent ?? "" };
}

describe("AccesoContrasenaPage", () => {
  it("entra con POST /auth/login y guarda la sesión", async () => {
    const r = await entrar(() => json(SESION));
    expect(String(r.f.mock.calls[0]![0])).toBe("https://api.test/auth/login");
    expect(JSON.parse(String(r.f.mock.calls[0]![1]!.body))).toEqual({ email: "revisor@example.test", password: "clave-de-prueba" });
    expect(r.onLoggedIn).toHaveBeenCalledOnce();
    expect(r.datos.size).toBeGreaterThan(0);
  });

  it("credenciales incorrectas: mensaje genérico, sin sesión y sin dejar la contraseña escrita", async () => {
    const r = await entrar(() => json({ message: "x" }, 401));
    expect(r.texto()).toContain("Correo o contraseña incorrectos.");
    expect(r.campo("password").value).toBe("");
    expect(r.onLoggedIn).not.toHaveBeenCalled();
    expect(r.datos.size).toBe(0);
  });

  it("si la cuenta pide segundo factor, no entra hasta darlo", async () => {
    const r = await entrar(() => json({ code: "second_factor_required", reto: "reto-1" }, 403));
    for (let i = 0; i < 20 && r.campo("password"); i++) await act(async () => new Promise((ok) => setTimeout(ok, 10)));
    expect(r.campo("password")).toBeNull(); // ya se ve el paso del código
    expect(r.onLoggedIn).not.toHaveBeenCalled();
    expect(r.datos.size).toBe(0);
  });

  it("sin red explica el fallo", async () => {
    const r = await entrar(() => Promise.reject(new TypeError("fetch failed")));
    expect(r.texto()).toContain("Revisa tu conexión");
  });
});
