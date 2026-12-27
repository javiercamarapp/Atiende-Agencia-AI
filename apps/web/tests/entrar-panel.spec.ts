// Entrar al panel desde la consola: solo a cuentas propias, con un par de tokens nuevo del servidor y sin tocar la sesión de plataforma.
import { describe, expect, it, vi } from "vitest";
import { cuentaPropia, entrarAlPanel } from "../src/lib/entrar-panel.ts";
import { readPersistedSession } from "../src/lib/auth-client.ts";
import { persistSuperadminSession, readPersistedSuperadminSession } from "../src/superadmin/lib/auth-client.ts";

function almacen() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}
const jwt = (exp: number) => `a.${btoa(JSON.stringify({ exp }))}.c`;
const enSegundos = (s: number) => Math.floor(Date.now() / 1000) + s;
const PLATAFORMA = {
  token: jwt(enSegundos(900)),
  refreshToken: "ref-plataforma",
  email: "a@example.com",
  organizations: [
    { id: "org-1", slug: "grupo", nombre: "Grupo", vertical: "restaurantes", rol: "owner" },
    { id: "org-2", slug: "vieja", nombre: "Vieja", vertical: "otro_giro", rol: "owner" },
  ],
};
const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });

describe("entrarAlPanel", () => {
  it("cuenta propia: pide tokens nuevos y guarda la sesion del panel; la de plataforma no cambia", async () => {
    const s = almacen();
    persistSuperadminSession(s, PLATAFORMA);
    const f = vi.fn(async () => ok({ token: "t2", refreshToken: "r2" }));
    const sesion = await entrarAlPanel(f as unknown as typeof fetch, "https://api/", s, "grupo");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api/auth/select-org");
    expect(JSON.parse(String(init.body))).toEqual({ organizationId: "org-1", refreshToken: "ref-plataforma" });
    expect(sesion?.token).toBe("t2");
    expect(readPersistedSession(s)).toMatchObject({ token: "t2", refreshToken: "r2" });
    expect(readPersistedSuperadminSession(s)?.refreshToken).toBe("ref-plataforma");
  });

  it("cuenta ajena, de otro giro o sin sesion de plataforma: no llama al servidor", async () => {
    const s = almacen();
    const f = vi.fn();
    expect(await entrarAlPanel(f as unknown as typeof fetch, "https://api", s, "grupo")).toBeNull();
    persistSuperadminSession(s, PLATAFORMA);
    expect(cuentaPropia(s, "ajena")).toBeNull();
    expect(await entrarAlPanel(f as unknown as typeof fetch, "https://api", s, "ajena")).toBeNull();
    expect(await entrarAlPanel(f as unknown as typeof fetch, "https://api", s, "vieja")).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("rechazo del servidor o red caida: null y sin sesion guardada", async () => {
    const s = almacen();
    persistSuperadminSession(s, PLATAFORMA);
    expect(await entrarAlPanel((async () => new Response("{}", { status: 403 })) as typeof fetch, "https://api", s, "org-1")).toBeNull();
    expect(await entrarAlPanel((async () => Promise.reject(new Error("red"))) as typeof fetch, "https://api", s, "org-1")).toBeNull();
    expect(readPersistedSession(s)).toBeNull();
  });

  it("token por vencer: renueva y guarda primero la sesion de plataforma", async () => {
    const s = almacen();
    persistSuperadminSession(s, { ...PLATAFORMA, token: jwt(enSegundos(5)) });
    const nuevo = jwt(enSegundos(900));
    const f = vi.fn(async (u: unknown) => (String(u).endsWith("/auth/refresh") ? ok({ token: nuevo, refreshToken: "ref-2" }) : ok({ token: "t2", refreshToken: "r2" })));
    await entrarAlPanel(f as unknown as typeof fetch, "https://api", s, "grupo");
    expect(readPersistedSuperadminSession(s)?.refreshToken).toBe("ref-2");
    expect(readPersistedSession(s)?.refreshToken).toBe("r2");
  });
});
