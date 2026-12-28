// @vitest-environment jsdom
// Pagina "Plan y uso" y banner de plan con un servidor falso: datos reales, boton del portal DESHABILITADO con su explicacion cuando
// el servidor dice que no esta disponible (nunca un boton que no hace nada), apertura real del portal, errores y vacio honestos.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { BannerPlan } from "../src/components/BannerPlan.tsx";
import { diaDelPeriodo, PlanYUsoPagina, PlanYUsoRestaurantes } from "../src/components/PlanYUsoPagina.tsx";
import { planHrefDe } from "../src/components/VerticalShellConectado.tsx";
import { click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | null = null;
let doc: Record<string, unknown> | { status: number };
let portalRespuesta: { status: number; cuerpo: unknown } = { status: 200, cuerpo: { url: "https://billing.stripe.com/p/session/x" } };
let llamadas: Array<{ metodo: string; url: string }> = [];

const json = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json" } });

const BASE = {
  disponible: true,
  periodo: "2026-10-01",
  zonaHoraria: "America/Merida",
  mensajes: { usado: 801, limite: 1000, accion: "pausar", excedente: 0, proactivosOmitidos: 2 },
  plan: { id: "p1", nombre: "Plan Estandar" },
  prueba: { activa: true, terminaEn: "2026-11-10T18:00:00.000Z", diasRestantes: 7 },
  portal: { disponible: true, motivo: null, explicacion: null },
};

async function esperar() {
  await act(async () => {
    await flushMicrotasks();
    await flushMicrotasks();
    await flushMicrotasks();
  });
}

const boton = (texto: string) => [...rendered!.container.querySelectorAll("button")].find((b) => b.textContent?.includes(texto));

beforeEach(() => {
  llamadas = [];
  doc = BASE;
  portalRespuesta = { status: 200, cuerpo: { url: "https://billing.stripe.com/p/session/x" } };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const metodo = init?.method ?? "GET";
      llamadas.push({ metodo, url });
      const u = new URL(url);
      if (u.pathname === "/billing/uso") return "status" in doc ? json({}, doc.status as number) : json(doc);
      if (u.pathname === "/billing/portal" && metodo === "POST") return json(portalRespuesta.cuerpo, portalRespuesta.status);
      return json({}, 404);
    }),
  );
});
afterEach(() => {
  rendered?.unmount();
  rendered = null;
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

async function montarPagina() {
  rendered = renderComponent(
    <MemoryRouter>
      <PlanYUsoPagina apiBaseUrl="https://api.test" token="tok" />
    </MemoryRouter>,
  );
  await esperar();
}

describe("PlanYUsoPagina", () => {
  it("pinta consumo real: 801 de 1000, plan, accion del tope, omitidos, zona horaria y fin de prueba", async () => {
    await montarPagina();
    const t = rendered!.container.textContent ?? "";
    expect(t).toContain("Mensajes de octubre de 2026");
    expect(t).toContain("801");
    expect(t).toContain("801 de 1,000");
    expect(t).toContain("Plan Estandar");
    expect(t).toContain("se dejan de enviar los avisos automáticos menos importantes");
    expect(t).toContain("2 avisos automáticos no enviados");
    expect(t).toContain("hora local de tu negocio");
    expect(t).toContain("en 7 días");
    const barra = rendered!.container.querySelector('[data-testid="barra-partes"]')!;
    expect(barra.getAttribute("aria-label")).toBe("Mensajes del mes: 80 por ciento del tope");
    expect(barra.textContent).toContain("801Usados, 80 %");
    expect(barra.textContent).toContain("199Quedan");
  });

  it("en el mes en curso la barra lleva además el día de hoy, en la hora del negocio; en otro mes no", async () => {
    // 1 de noviembre 03:00 UTC sigue siendo 31 de octubre en Mérida.
    expect(diaDelPeriodo("2026-10-01", "America/Merida", new Date("2026-11-01T03:00:00Z"))).toEqual({ dia: 31, dias: 31 });
    expect(diaDelPeriodo("2026-10-01", "America/Merida", new Date("2026-11-01T18:00:00Z"))).toBeNull();
    expect(diaDelPeriodo("2026-02-01", "America/Merida", new Date("2026-02-14T18:00:00Z"))).toEqual({ dia: 14, dias: 28 });
    expect(diaDelPeriodo("2026-02-01", "Zona/Rara", new Date("2026-02-14T18:00:00Z"))).toBeNull();
    vi.useFakeTimers({ now: new Date("2026-10-27T18:00:00Z"), toFake: ["Date"] });
    await montarPagina();
    vi.useRealTimers();
    expect(rendered!.container.querySelector('[data-testid="barra-partes"]')!.textContent).toContain("Hoy, día 27 de 31");
  });

  it("sin llave de Stripe el boton de facturacion esta DESHABILITADO y lo dice sin nombrar la llave; no llama al portal", async () => {
    doc = { ...BASE, portal: { disponible: false, motivo: "sin_llave_stripe", explicacion: "El portal no está disponible: falta STRIPE_SECRET_KEY." } };
    await montarPagina();
    const b = boton("Administrar facturación") as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(rendered!.container.textContent).not.toContain("STRIPE_SECRET_KEY");
    expect(rendered!.container.textContent).toContain("Todavía no disponible");
    click(b);
    await esperar();
    expect(llamadas.filter((l) => l.url.endsWith("/billing/portal"))).toHaveLength(0);
  });

  it("con el portal disponible el boton llama a POST /billing/portal y redirige a la URL de Stripe", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    await montarPagina();
    const b = boton("Administrar facturación") as HTMLButtonElement;
    expect(b.disabled).toBe(false);
    click(b);
    await esperar();
    expect(llamadas.some((l) => l.metodo === "POST" && l.url === "https://api.test/billing/portal")).toBe(true);
    expect(assign).toHaveBeenCalledWith("https://billing.stripe.com/p/session/x");
  });

  it("si el portal falla muestra el error y deja el boton usable de nuevo", async () => {
    portalRespuesta = { status: 502, cuerpo: { code: "bad_gateway" } };
    await montarPagina();
    click(boton("Administrar facturación")!);
    await esperar();
    expect(rendered!.container.querySelector('[role="alert"]')?.textContent).toContain("servidor");
    expect((boton("Administrar facturación") as HTMLButtonElement).disabled).toBe(false);
  });

  it("sin plan ni tope: lo dice (sin cifras inventadas) y sin barra de avance", async () => {
    doc = { ...BASE, mensajes: { usado: 5, limite: null, accion: null, excedente: 0, proactivosOmitidos: 0 }, plan: null, prueba: { activa: false, terminaEn: null, diasRestantes: null } };
    await montarPagina();
    const t = rendered!.container.textContent ?? "";
    expect(t).toContain("Sin plan asignado");
    expect(t).toContain("sin tope configurado");
    expect(rendered!.container.querySelector("[data-testid=plan-prueba]")).toBeNull();
    expect(t).toContain("Lo activa el equipo de Atiende");
    expect(rendered!.container.querySelector('[data-testid="barra-partes"]')).toBeNull();
  });

  it("tope superado: avisa el excedente y la accion del plan (cobrar)", async () => {
    doc = { ...BASE, mensajes: { usado: 1003, limite: 1000, accion: "cobrar", excedente: 3, proactivosOmitidos: 0 } };
    await montarPagina();
    expect(rendered!.container.textContent).toContain("3 mensajes por encima del tope");
    expect(rendered!.container.querySelector('[data-testid="barra-partes"]')!.textContent).toContain("Arriba del tope");
    expect(rendered!.container.textContent).toContain("se registran como excedente a cobrar");
  });

  it("base sin migrar: estado 'Todavia no disponible' sin el motivo técnico; error del servidor: estado de error con reintento", async () => {
    doc = { disponible: false, motivo: "Falta aplicar la migracion 0045." };
    await montarPagina();
    expect(rendered!.container.textContent).toContain("Todavía no disponible");
    expect(rendered!.container.textContent).not.toContain("migracion");
    rendered!.unmount();
    doc = { status: 500 };
    await montarPagina();
    expect(rendered!.container.textContent).toContain("No se pudo cargar el plan");
    expect(boton("Reintentar")).toBeDefined();
  });
});

describe("BannerPlan", () => {
  // El banner recuerda por sesión lo último leído: cada montaje de la prueba es otra sesión.
  let sesion = 0;
  async function montarBanner(ruta = "/restaurantes/resto-a/inicio") {
    rendered = renderComponent(
      <MemoryRouter initialEntries={[ruta]}>
        <BannerPlan apiBaseUrl="https://api.test" token={`tok-${++sesion}`} planHref="/restaurantes/resto-a/plan" />
      </MemoryRouter>,
    );
    await esperar();
  }

  it("con 801 de 1000 y fin de prueba a 7 dias muestra los dos avisos con enlace a Plan y uso", async () => {
    await montarBanner();
    const t = rendered!.container.textContent ?? "";
    expect(t).toContain("Ya usaste el 80 % de los mensajes de tu plan");
    expect(t).toContain("Tu prueba termina en 7 días");
    expect(rendered!.container.querySelector('a[href="/restaurantes/resto-a/plan"]')).not.toBeNull();
  });

  it("sin nada que avisar, con la base sin migrar o con un error NO muestra nada (nunca un aviso de adorno)", async () => {
    doc = { ...BASE, mensajes: { usado: 10, limite: 1000, accion: null, excedente: 0, proactivosOmitidos: 0 }, prueba: { activa: false, terminaEn: null, diasRestantes: null } };
    await montarBanner();
    expect(rendered!.container.querySelector('[data-testid="banner-plan"]')).toBeNull();
    rendered!.unmount();
    doc = { disponible: false, motivo: "x" };
    await montarBanner();
    expect(rendered!.container.querySelector('[data-testid="banner-plan"]')).toBeNull();
    rendered!.unmount();
    doc = { status: 500 };
    await montarBanner();
    expect(rendered!.container.querySelector('[data-testid="banner-plan"]')).toBeNull();
  });

  it("cerrar un aviso lo oculta por la sesion", async () => {
    await montarBanner();
    const cerrar = rendered!.container.querySelector('button[aria-label]');
    expect(cerrar).not.toBeNull();
    click(cerrar!);
    await esperar();
    expect((rendered!.container.textContent ?? "").split("Ya usaste el 80").length - 1 + (rendered!.container.textContent ?? "").split("Tu prueba termina").length - 1).toBe(1);
  });

  it("dentro de la propia pagina Plan y uso el banner sobra", async () => {
    await montarBanner("/restaurantes/resto-a/plan");
    expect(rendered!.container.querySelector('[data-testid="banner-plan"]')).toBeNull();
  });
});

describe("Plan y uso por rol", () => {
  const abrir = async (role: string) => {
    rendered = renderComponent(
      <MemoryRouter>
        <PlanYUsoRestaurantes role={role} apiBaseUrl="https://api.test" token="tok" />
      </MemoryRouter>,
    );
    await esperar();
    return rendered.container.textContent ?? "";
  };
  it.each(["owner", "admin"])("%s ve el plan", async (role) => {
    expect(await abrir(role)).toContain("Plan Estandar");
  });
  it.each(["staff", "encargado"])("%s no lo ve ni lo pide al servidor", async (role) => {
    expect(await abrir(role)).toContain("No tienes acceso a Plan y uso");
    expect(llamadas).toEqual([]);
  });
  it("el aviso del plan sale sin botón para quien no administra", async () => {
    rendered = renderComponent(
      <MemoryRouter>
        <BannerPlan apiBaseUrl="https://api.test" token="tok-staff" planHref="/restaurantes/resto-a/plan" conEnlace={false} />
      </MemoryRouter>,
    );
    await esperar();
    expect(rendered.container.querySelector('[data-testid="banner-plan"]')).not.toBeNull();
    expect(rendered.container.querySelector("a")).toBeNull();
  });
});

describe("planHrefDe", () => {
  it("deriva la ruta de Plan y uso de la de notificaciones de la vertical", () => {
    expect(planHrefDe("/restaurantes/resto-a/notificaciones")).toBe("/restaurantes/resto-a/plan");
    expect(planHrefDe("/restaurantes/mi-negocio/notificaciones/")).toBe("/restaurantes/mi-negocio/plan");
  });
});
