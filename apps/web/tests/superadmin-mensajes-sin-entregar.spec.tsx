// @vitest-environment jsdom
// Salud: mensajes sin entregar y su reintento con confirmacion.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SuperAdminSaludPage } from "../src/superadmin/pages/Salud.tsx";
import { installMatchMediaStub } from "./test-utils/memory-storage.ts";
import { click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
let posts: string[] = [];
const respuesta = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const esperar = () =>
  act(async () => {
    for (let i = 0; i < 6; i += 1) await flushMicrotasks();
  });
const boton = (texto: string, raiz: ParentNode = document) => [...raiz.querySelectorAll("button")].filter((b) => b.textContent?.trim() === texto);

const base = { organizacionId: "o", organizacion: "Taquería Demo", canal: "whatsapp", creadoEn: "2026-12-24T10:00:00Z" };
const MENSAJES = [
  { ...base, id: "m1", tipo: "respuesta", motivo: "Graph API respondió 500", incierto: false, bloqueo: null },
  { ...base, id: "m2", tipo: "acceso", motivo: null, incierto: false, bloqueo: "codigo_acceso" },
];

function montar(muertos: number, estadoPost = 200): void {
  posts = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts.push(`${url} ${String(init.body)}`);
      return respuesta(estadoPost === 200 ? { ok: true } : { code: "conflict", message: "El mensaje cambió." }, estadoPost);
    }
    if (url.endsWith("/mensajes-muertos")) return respuesta({ disponible: true, hayMas: false, mensajes: MENSAJES });
    if (url.endsWith("/crons")) return respuesta({ crons: [] });
    if (url.endsWith("/colas")) return respuesta({ colas: [] });
    return respuesta({ alertas: [], resumen: { crons: null, colas: { total: 1, muertos, pendientes: 0 } } });
  }));
  rendered = renderComponent(<SuperAdminSaludPage apiBaseUrl="https://api.test" token="tok" />);
}

beforeEach(() => installMatchMediaStub());
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

describe("Mensajes sin entregar", () => {
  it("sin mensajes muertos no se pide ni se muestra la lista", async () => {
    montar(0);
    await esperar();
    expect(document.getElementById("salud-sin-entregar")).toBeNull();
  });

  it("solo ofrece Reintentar en los que se puede y explica los demas; confirma antes de mandar nada", async () => {
    montar(2);
    await esperar();
    const seccion = document.getElementById("salud-sin-entregar")!;
    expect(boton("Reintentar", seccion)).toHaveLength(1);
    expect(seccion.textContent).toContain("El código ya venció");
    click(boton("Reintentar", seccion)[0]!);
    await esperar();
    expect(posts).toEqual([]);
    const dialogo = document.querySelector('[role="alertdialog"],[role="dialog"]')!;
    expect(dialogo.textContent).toContain("Taquería Demo");
    click(boton("Reintentar", dialogo)[0]!);
    await esperar();
    expect(posts).toEqual(['https://api.test/superadmin/salud/mensajes-muertos/m1/reintentar {"confirmado":true}']);
    expect(document.querySelector('[role="alertdialog"],[role="dialog"]')).toBeNull();
  });

  it("si el mensaje ya cambio (409) cierra el dialogo y vuelve a cargar la lista", async () => {
    montar(2, 409);
    await esperar();
    click(boton("Reintentar", document.getElementById("salud-sin-entregar")!)[0]!);
    await esperar();
    const antes = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    click(boton("Reintentar", document.querySelector('[role="alertdialog"],[role="dialog"]')!)[0]!);
    await esperar();
    expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(antes + 1);
    expect(document.querySelector('[role="alertdialog"],[role="dialog"]')).toBeNull();
  });
});
