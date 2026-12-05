// Endurecimiento del freno de intentos: además del par IP+correo, hay un tope independiente por IP (sin importar el
// correo) y un contador de fallos independiente por cuenta (sin importar la IP), con demora acotada. Las rutas que
// canjean un token (invitación, restablecer contraseña) frenan por IP sola: el token lo elige quien llama.
import { describe, expect, it } from "vitest";
import { InMemoryStaffSecurityRepository } from "@atiende/db";
import type { InMemoryCoreRepository } from "@atiende/db";
import { buildApp } from "../src/app.ts";
import { ACCEPT_INVITE_RATE_LIMIT, LOGIN_IP_RATE_LIMIT } from "../src/routes/auth.ts";
import { buildTestDeps, jsonRequestInit, TEST_ENV } from "./fixtures.ts";
import { claveFicticia } from "./support/credenciales-ficticias.ts";

// Valores de prueba construidos en ejecución (ver credenciales-ficticias.ts): nunca una credencial real.
const CUALQUIERA = claveFicticia("cualquiera");
const NUEVA = claveFicticia("nueva-larga-123");

const desde = (ip: string) => ({ "x-forwarded-for": ip });

describe("POST /auth/login — tope por IP (cualquier correo)", () => {
  it("una misma IP probando correos distintos queda frenada al pasar el tope, aunque cada par IP+correo sea nuevo", async () => {
    const { deps } = await buildTestDeps();
    const app = buildApp(deps);
    for (let i = 0; i < LOGIN_IP_RATE_LIMIT.max; i++) {
      const res = await app.request("/auth/login", jsonRequestInit({ email: `persona-${i}@ejemplo.mx`, password: CUALQUIERA }, desde("203.0.113.7")));
      expect(res.status, `intento ${i}`).toBe(401);
    }
    const frenado = await app.request("/auth/login", jsonRequestInit({ email: "otra-mas@ejemplo.mx", password: CUALQUIERA }, desde("203.0.113.7")));
    expect(frenado.status).toBe(429);
    // Otra IP no queda afectada.
    const otraIp = await app.request("/auth/login", jsonRequestInit({ email: "otra-mas@ejemplo.mx", password: CUALQUIERA }, desde("203.0.113.8")));
    expect(otraIp.status).toBe(401);
  }, 60_000);
});

describe("POST /auth/login — contador de fallos por cuenta (cualquier IP)", () => {
  it("fallos contra la MISMA cuenta desde IPs distintas terminan en una demora acotada, incluso con la contraseña correcta", async () => {
    const { deps, ownerEmail, ownerPassword } = await buildTestDeps();
    const app = buildApp(deps);
    let frenadoEn = -1;
    for (let i = 0; i < 40 && frenadoEn < 0; i++) {
      const res = await app.request("/auth/login", jsonRequestInit({ email: ownerEmail, password: claveFicticia(`incorrecta-${i}`) }, desde(`198.51.100.${i + 1}`)));
      if (res.status === 429) frenadoEn = i;
      else expect(res.status, `intento ${i}`).toBe(401);
    }
    expect(frenadoEn).toBe(20);

    const conLaCorrecta = await app.request("/auth/login", jsonRequestInit({ email: ownerEmail, password: ownerPassword }, desde("198.51.100.200")));
    expect(conLaCorrecta.status).toBe(429);
    const espera = Number(conLaCorrecta.headers.get("retry-after"));
    expect(espera).toBeGreaterThan(0);
    expect(espera).toBeLessThanOrEqual(60);
  }, 60_000);

  it("el freno por cuenta no revela si la cuenta existe: un correo inexistente se frena igual", async () => {
    const { deps } = await buildTestDeps();
    const app = buildApp(deps);
    const estados: number[] = [];
    for (let i = 0; i < 21; i++) {
      estados.push((await app.request("/auth/login", jsonRequestInit({ email: "no-existe@ejemplo.mx", password: claveFicticia(`x-${i}`) }, desde(`198.51.100.${i + 1}`)))).status);
    }
    expect(estados.slice(0, 20).every((s) => s === 401)).toBe(true);
    expect(estados[20]).toBe(429);
  }, 60_000);

  it("un inicio de sesión correcto borra el contador de la cuenta", async () => {
    const { deps, ownerEmail, ownerPassword } = await buildTestDeps();
    const app = buildApp(deps);
    for (let ronda = 0; ronda < 3; ronda++) {
      for (let i = 0; i < 15; i++) {
        expect((await app.request("/auth/login", jsonRequestInit({ email: ownerEmail, password: claveFicticia("incorrecta") }, desde(`192.0.2.${ronda * 20 + i + 1}`)))).status).toBe(401);
      }
      expect((await app.request("/auth/login", jsonRequestInit({ email: ownerEmail, password: ownerPassword }, desde(`192.0.2.${ronda * 20 + 19}`)))).status).toBe(200);
    }
  }, 60_000);
});

describe("rutas que canjean un token — freno por IP sola", () => {
  it("POST /auth/accept-invite: tokens distintos desde la misma IP comparten el mismo tope", async () => {
    const { deps } = await buildTestDeps();
    const app = buildApp(deps);
    for (let i = 0; i < ACCEPT_INVITE_RATE_LIMIT.max; i++) {
      const res = await app.request("/auth/accept-invite", jsonRequestInit({ token: `token-inventado-${i}`, fullName: "X", password: NUEVA }, desde("203.0.113.9")));
      expect(res.status, `intento ${i}`).toBe(400);
    }
    const frenado = await app.request("/auth/accept-invite", jsonRequestInit({ token: "token-inventado-nuevo", fullName: "X", password: NUEVA }, desde("203.0.113.9")));
    expect(frenado.status).toBe(429);
  }, 60_000);

  it("POST /auth/password-reset/confirmar: tokens distintos desde la misma IP comparten el mismo tope", async () => {
    const base = await buildTestDeps();
    const deps = { ...base.deps, staffSecurityRepo: new InMemoryStaffSecurityRepository(base.deps.coreRepo as InMemoryCoreRepository), env: { ...TEST_ENV } };
    const app = buildApp(deps);
    const estados: number[] = [];
    for (let i = 0; i < 11; i++) {
      estados.push((await app.request("/auth/password-reset/confirmar", jsonRequestInit({ token: `token-inventado-${i}`, newPassword: NUEVA }, desde("203.0.113.10")))).status);
    }
    expect(estados.slice(0, 10).every((s) => s === 400)).toBe(true);
    expect(estados[10]).toBe(429);
  }, 60_000);
});
