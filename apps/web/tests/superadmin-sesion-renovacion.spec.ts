// La consola de superadmin renueva su sesion: con el token vencido, cada tarjeta mostraba "No se pudo cargar" (401)
// en vez de renovar o mandar a iniciar sesion.
import { describe, expect, it, vi } from "vitest";
import { renovarSesionSuperadmin, venceTokenEnMs } from "../src/superadmin/lib/auth-client.ts";

const jwt = (carga: object) => `x.${btoa(JSON.stringify(carga)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")}.y`;
const sesion = { token: jwt({ exp: 1 }), refreshToken: "r-viejo", email: "sa@atiende.test", fullName: "Super", organizations: [] };

describe("venceTokenEnMs", () => {
  it("lee el exp del JWT en milisegundos", () => {
    expect(venceTokenEnMs(jwt({ exp: 1_800_000_000 }))).toBe(1_800_000_000_000);
  });
  it("devuelve null si el token no es un JWT legible o no trae exp", () => {
    expect(venceTokenEnMs("no-es-jwt")).toBeNull();
    expect(venceTokenEnMs("a.%%%.b")).toBeNull();
    expect(venceTokenEnMs(jwt({ sub: "x" }))).toBeNull();
  });
});

describe("renovarSesionSuperadmin", () => {
  it("manda el refresh token y devuelve la sesion nueva conservando nombre y correo", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ token: "t-nuevo", refreshToken: "r-nuevo" }), { status: 200 }));
    const nueva = await renovarSesionSuperadmin(f as unknown as typeof fetch, "https://api.test/", sesion);
    expect(f).toHaveBeenCalledWith("https://api.test/auth/refresh", expect.objectContaining({ method: "POST", body: JSON.stringify({ refreshToken: "r-viejo" }) }));
    expect(nueva).toMatchObject({ token: "t-nuevo", refreshToken: "r-nuevo", email: "sa@atiende.test", fullName: "Super" });
  });
  it("devuelve null si el servidor rechaza, la respuesta no trae tokens o la red falla", async () => {
    expect(await renovarSesionSuperadmin((async () => new Response("{}", { status: 401 })) as unknown as typeof fetch, "", sesion)).toBeNull();
    expect(await renovarSesionSuperadmin((async () => new Response(JSON.stringify({ token: "t" }), { status: 200 })) as unknown as typeof fetch, "", sesion)).toBeNull();
    expect(
      await renovarSesionSuperadmin((async () => {
        throw new Error("sin red");
      }) as unknown as typeof fetch, "", sesion),
    ).toBeNull();
  });
});
