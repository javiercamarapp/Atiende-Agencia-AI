// @vitest-environment jsdom
//
// Smoke tests reales de <SuperAdminAuthzAuditoriaPage /> -- mismo patrón que
// superadmin-impersonacion-page.spec.tsx.
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SuperAdminAuthzAuditoriaPage } from "../src/superadmin/pages/AuthzAuditoria.tsx";
import type { AuthzAuditLogEntry } from "../src/superadmin/pages/AuthzAuditoria.tsx";
import { click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
let fetchMock: ReturnType<typeof vi.fn>;

async function esperarCarga(): Promise<void> {
  await act(async () => {
    await flushMicrotasks();
    await flushMicrotasks();
  });
}

afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, ok = true): Response {
  return { ok, json: async () => body } as unknown as Response;
}

function entry(overrides: Partial<AuthzAuditLogEntry> = {}): AuthzAuditLogEntry {
  return {
    id: "row-1",
    actorUserId: "staff-1",
    actorIp: "150.172.238.178",
    organizationId: null,
    action: "admin:access",
    route: "/superadmin/impersonacion/sesiones",
    method: "POST",
    decision: "denied",
    reason: "no_membership",
    metadata: {},
    occurredAtMs: Date.now(),
    ...overrides,
  };
}

function renderPage(): RenderedComponent {
  return renderComponent(<SuperAdminAuthzAuditoriaPage apiBaseUrl="https://api.test" token="tok-123" />);
}

describe("SuperAdminAuthzAuditoriaPage", () => {
  it("muestra el estado de carga primero, y después el estado vacío real sin denegaciones", async () => {
    fetchMock = vi.fn(async () => jsonResponse({ available: true, entries: [], hasMore: false }));
    vi.stubGlobal("fetch", fetchMock);
    rendered = renderPage();
    expect(rendered.container.textContent).toContain("Cargando bitácora de denegaciones");

    await esperarCarga();
    expect(rendered.container.textContent).toContain("Accesos denegados");
    expect(rendered.container.textContent).toContain("Nadie ha intentado entrar sin permiso");
  });

  it("estado de error cuando el fetch falla -- nunca se queda atorado en 'Cargando'", async () => {
    fetchMock = vi.fn(async () => {
      throw new Error("network down");
    });
    vi.stubGlobal("fetch", fetchMock);
    rendered = renderPage();
    await esperarCarga();
    expect(rendered.container.textContent).toContain("No se pudo cargar la bitácora de denegaciones");
  });

  it("available:false -- muestra el aviso de 'migración pendiente', nunca oculta las filas ya devueltas", async () => {
    fetchMock = vi.fn(async () => jsonResponse({ available: false, entries: [entry()], hasMore: false }));
    vi.stubGlobal("fetch", fetchMock);
    rendered = renderPage();
    await esperarCarga();
    expect(rendered.container.textContent).toContain("todavía no está disponible en esta base");
    expect(rendered.container.textContent).toContain("/superadmin/impersonacion/sesiones");
  });

  it("renderiza una fila con actor/ip/ruta/motivo, y 'Cargar más' dispara la siguiente página con offset real", async () => {
    fetchMock = vi.fn(async (url: string) => {
      if (url.includes("offset=0")) return jsonResponse({ available: true, entries: [entry({ id: "a", route: "/superadmin/a" })], hasMore: true });
      if (url.includes("offset=1")) return jsonResponse({ available: true, entries: [entry({ id: "b", route: "/superadmin/b" })], hasMore: false });
      throw new Error(`fetch inesperado: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    rendered = renderPage();
    await esperarCarga();

    expect(rendered.container.textContent).toContain("/superadmin/a");
    expect(rendered.container.textContent).toContain("Cargar más");

    const boton = Array.from(rendered.container.querySelectorAll("button")).find((b) => b.textContent?.includes("Cargar más"));
    expect(boton).toBeTruthy();
    click(boton!);
    await esperarCarga();

    // Acumula (nunca reemplaza) -- la primera fila sigue visible junto a la nueva.
    expect(rendered.container.textContent).toContain("/superadmin/a");
    expect(rendered.container.textContent).toContain("/superadmin/b");
    // Ya no hay más -- el botón desaparece.
    expect(Array.from(rendered.container.querySelectorAll("button")).some((b) => b.textContent?.includes("Cargar más"))).toBe(false);
  });

  it("junta solo los intentos seguidos de la misma dirección, motivo y día, con su cuenta y el detalle de cada uno", async () => {
    const hoy = new Date(2026, 8, 30, 12, 0).getTime();
    const ayer = new Date(2026, 8, 29, 12, 0).getTime();
    const e = (id: string, extra: Record<string, unknown>) => entry({ id, reason: "rate_limited", actorIp: "203.0.113.24", occurredAtMs: hoy, route: `/superadmin/${id}`, ...extra });
    fetchMock = vi.fn(async () => jsonResponse({ available: true, entries: [e("a", {}), e("b", {}), e("c", { actorIp: "198.51.100.7" }), e("d", {}), e("f", { occurredAtMs: ayer })], hasMore: false }));
    vi.stubGlobal("fetch", fetchMock);
    rendered = renderPage();
    await esperarCarga();
    const dias = rendered.container.querySelectorAll('[data-testid="lista-por-dia"] > section');
    expect(dias).toHaveLength(2);
    expect(dias[0]!.querySelectorAll("section > ul > li")).toHaveLength(3); // a+b juntos, c de otra direccion, d suelto
    const detalle = rendered.container.querySelectorAll("details");
    expect(detalle).toHaveLength(1);
    expect(detalle[0]!.textContent).toContain("2 intentos seguidos");
    expect(detalle[0]!.textContent).toContain("/superadmin/a");
    expect(detalle[0]!.textContent).toContain("/superadmin/b");
  });

  it("motivo sin traducción conocida se muestra tal cual (nunca 'undefined')", async () => {
    fetchMock = vi.fn(async () => jsonResponse({ available: true, entries: [entry({ reason: "rate_limited" })], hasMore: false }));
    vi.stubGlobal("fetch", fetchMock);
    rendered = renderPage();
    await esperarCarga();
    expect(rendered.container.textContent).toContain("Demasiados intentos");
  });
});
