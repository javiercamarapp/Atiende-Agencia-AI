// @vitest-environment jsdom
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleCallbackPage } from "../src/shell/GoogleCallback.tsx";
import { changeValue, click, renderComponent, submitForm, type RenderedComponent } from "./test-utils/render.tsx";
import { installMemoryLocalStorage } from "./test-utils/memory-storage.ts";

let r: RenderedComponent | undefined;
beforeEach(() => void installMemoryLocalStorage());
afterEach(() => {
  r?.unmount();
  r = undefined;
  vi.unstubAllGlobals();
});
const res = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const settle = () => act(async () => void (await new Promise((ok) => setTimeout(ok, 30))));
const boton = (t: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(t))!;

async function montar(segundo: (cuerpo: Record<string, unknown>) => Response) {
  const enviados: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string, i?: RequestInit) => {
    if (u.endsWith("/auth/exchange-code")) return res({ code: "second_factor_required", reto: "reto-1", message: "x" }, 403);
    if (u.endsWith("/auth/me")) return res({ email: "ana@example.com", organizations: [{ id: "o", slug: "demo", nombre: "Demo", vertical: "restaurantes", rol: "owner" }] });
    const cuerpo = JSON.parse(String(i!.body)) as Record<string, unknown>;
    enviados.push(cuerpo);
    return segundo(cuerpo);
  }));
  r = renderComponent(
    <MemoryRouter initialEntries={["/restaurantes/auth/google/callback?code=c"]}>
      <Routes>
        <Route path="/:vertical/auth/google/callback" element={<GoogleCallbackPage apiBaseUrl="https://api.test" />} />
        <Route path="/restaurantes/demo" element={<p>panel</p>} />
        <Route path="/restaurantes/login" element={<p>acceso</p>} />
      </Routes>
    </MemoryRouter>,
  );
  await settle();
  return enviados;
}
const escribir = async (v: string) => {
  changeValue(document.querySelector<HTMLInputElement>("#entrada-codigo")!, v);
  await submitForm(document.querySelector("form")!);
  await settle();
};

describe("entrar con la verificación en dos pasos", () => {
  it("no guarda sesión hasta que el código es correcto; luego entra al panel", async () => {
    const enviados = await montar((c) => (c["code"] === "123456" ? res({ token: "t", refreshToken: "rt" }) : res({}, 422)));
    expect(window.localStorage.getItem("atiende.restaurantes.session")).toBeNull();
    await escribir("000 000");
    expect(document.body.textContent).toContain("Ese código no es correcto o ya se usó");
    await escribir("123 456");
    expect(enviados).toEqual([{ reto: "reto-1", code: "000000" }, { reto: "reto-1", code: "123456" }]);
    expect(document.body.textContent).toContain("panel");
  });

  it("código de recuperación, y reto vencido vuelve al inicio de sesión", async () => {
    const enviados = await montar(() => res({}, 410));
    click(boton("Usar un código de recuperación"));
    await escribir("abcde-fghjk");
    expect(enviados).toEqual([{ reto: "reto-1", backupCode: "abcde-fghjk" }]);
    click(boton("Volver a iniciar sesión"));
    await settle();
    expect(document.body.textContent).toContain("acceso");
  });
});
