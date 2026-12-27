// @vitest-environment jsdom
//
// Smoke tests reales de <PromocionesPage /> (códigos de descuento — dinero
// real, afecta el total de cada pedido). `fetch` global mockeado por ruta
// real contra apps/api/src/routes/verticals/restaurantes/admin-promotions.ts,
// TZ fija (America/Mexico_City) porque
// `dateInputToIso` construye la fecha con el constructor local de `Date`. Los
// dos formularios viven en un `<Dialog>` real (Portal a `document.body`), así
// que sus campos se consultan ahí, no en `rendered.container`.
import { act } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { PromocionesPage } from "../src/verticals/restaurantes/pages/Promociones.tsx";
import type { RestaurantesShellContext } from "../src/verticals/restaurantes/RestaurantesShell.tsx";
import type { Promotion } from "../src/verticals/restaurantes/lib/promotions-client.ts";
import { changeValue, click, flushMicrotasks, renderComponent, submitForm, type RenderedComponent } from "./test-utils/render.tsx";
import { elegirFechas } from "./test-utils/fechas.ts";
import { elegirValor, prepararJsdomParaRadix } from "./test-utils/seleccionar.tsx";

beforeAll(prepararJsdomParaRadix);

let rendered: RenderedComponent | undefined;
let fetchMock: ReturnType<typeof vi.fn>;
const TZ_ORIGINAL = process.env.TZ;

beforeAll(() => {
  process.env.TZ = "America/Mexico_City";
});

afterAll(() => {
  if (TZ_ORIGINAL === undefined) delete process.env.TZ;
  else process.env.TZ = TZ_ORIGINAL;
});

afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, ok = true): Response {
  return { ok, status: ok ? 200 : 500, json: async () => body } as unknown as Response;
}

const CTX: RestaurantesShellContext = {
  apiBaseUrl: "https://api.test",
  token: "tok-123",
  propertyId: "prop-1",
  orgSlug: "demo",
  role: "owner",
  staffFullName: "Gaby Demo",
  staffEmail: "gaby@example.com",
};

const PROMO_1: Promotion = {
  id: "promo-1",
  code: "BIENVENIDA10",
  name: "Bienvenida 10%",
  description: null,
  type: "percentage",
  value: 10,
  minOrderTotal: 200,
  // Valores REALES que produciría `dateInputToIso` para "vigente del 1 al 30 de
  // septiembre" en CDMX (`new Date("2026-09-01T00:00:00")`/
  // `new Date("2026-09-30T23:59:59")`, ambos interpretados en zona LOCAL) --
  // nunca un valor que la página misma jamás generaría. Antes de la corrección de
  // esta ronda, `endsAt` aquí era "2026-09-30T05:59:59.000Z" (29-sep 23:59:59
  // CDMX): un valor que `dateInputToIso` no produce para "hasta 30-sep", que
  // ocultaba el bug real de fecha corrida (ver comentario de `formatDateInput` en
  // Promociones.tsx) porque coincidía por casualidad con lo que el `.slice(0, 10)`
  // buggy devolvía.
  startsAt: "2026-09-01T06:00:00.000Z",
  endsAt: "2026-10-01T05:59:59.000Z",
  daysOfWeek: [1, 2, 3],
  startTime: "12:00",
  endTime: "18:00",
  maxUses: 100,
  timesUsed: 37,
  isActive: true,
  createdAt: "2026-08-25T10:00:00.000Z",
  updatedAt: "2026-08-25T10:00:00.000Z",
};

interface Handlers {
  promotions?: readonly Promotion[] | (() => readonly Promotion[]);
  promotionsOk?: boolean;
}

function stubFetch(handlers: Handlers) {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "GET" && url === "https://api.test/v1/restaurantes/prop-1/admin/promotions") {
      const promotions = typeof handlers.promotions === "function" ? handlers.promotions() : (handlers.promotions ?? [PROMO_1]);
      return jsonResponse({ promotions }, handlers.promotionsOk ?? true);
    }
    if (method === "POST" && url === "https://api.test/v1/restaurantes/prop-1/admin/promotions") {
      const input = JSON.parse(init!.body as string) as Record<string, unknown>;
      return jsonResponse({ promotion: { ...PROMO_1, id: "promo-nuevo", timesUsed: 0, ...input } });
    }
    if (method === "PATCH" && url === "https://api.test/v1/restaurantes/prop-1/admin/promotions/promo-1") {
      const patch = JSON.parse(init!.body as string) as Record<string, unknown>;
      return jsonResponse({ promotion: { ...PROMO_1, ...patch } });
    }
    throw new Error(`fetch inesperado en el test: ${method} ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
}

function renderPage(): RenderedComponent {
  return renderComponent(
    <MemoryRouter>
      <PromocionesPage {...CTX} />
    </MemoryRouter>,
  );
}

async function esperarCarga(): Promise<void> {
  await act(async () => {
    await flushMicrotasks();
    await flushMicrotasks();
  });
}

describe("PromocionesPage (restaurantes)", () => {
  it("muestra el estado de carga primero", async () => {
    stubFetch({});
    rendered = renderPage();
    expect(rendered.container.textContent).toContain("Cargando promociones");
  });

  it("estado vacío honesto cuando no hay ninguna promoción", async () => {
    stubFetch({ promotions: [] });
    rendered = renderPage();
    await esperarCarga();
    expect(rendered.container.textContent).toContain("Todavía no hay promociones. Crea la primera con «Nueva promoción».");
  });

  it("estado de error real con reintentar — nunca se queda atorado en 'Cargando'", async () => {
    stubFetch({ promotionsOk: false });
    rendered = renderPage();
    await esperarCarga();
    expect(rendered.container.textContent).not.toContain("Cargando promociones");
    expect(rendered.container.textContent).toContain("No disponible ahora");
  });

  it("reintentar tras un error vuelve a pedir las promociones", async () => {
    let ok = false;
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "GET" && url === "https://api.test/v1/restaurantes/prop-1/admin/promotions") {
        return jsonResponse({ promotions: [PROMO_1] }, ok);
      }
      throw new Error(`fetch inesperado en el test: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    rendered = renderPage();
    await esperarCarga();
    expect(rendered.container.textContent).toContain("No disponible ahora");

    ok = true;
    const retryBtn = [...rendered.container.querySelectorAll("button")].find((b) => b.textContent === "Reintentar")!;
    await act(async () => {
      click(retryBtn);
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(rendered.container.textContent).toContain("BIENVENIDA10");
  });

  it("según sus fechas dice Vigente, Vencida o Por empezar, aunque siga activa", async () => {
    for (const [hoy, espera] of [["2026-08-15T18:00:00Z", "Por empezar"], ["2026-10-15T18:00:00Z", "Venció el 30 sep 2026"]] as const) {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date(hoy) });
      try {
        stubFetch({});
        rendered = renderPage();
        await esperarCarga();
        expect(rendered.container.textContent).toContain(espera);
        expect(rendered.container.textContent).not.toContain("Vigente:");
        rendered.unmount();
      } finally {
        vi.useRealTimers();
      }
    }
    rendered = undefined;
  });

  it("renderiza la promoción real: código, valor, pedido mínimo, uso real/tope, días/horario y vigencia", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-09-15T18:00:00Z") });
    stubFetch({});
    rendered = renderPage();
    await esperarCarga();
    const text = rendered.container.textContent!;
    expect(text).toContain("BIENVENIDA10");
    expect(text).toContain("Bienvenida 10%");
    expect(text).toContain("10 % de descuento");
    expect(text).toContain("pedido mín. $200.00");
    expect(text).toContain("37 de 100 usos");
    expect(rendered.container.querySelector("[role=progressbar]")!.getAttribute("aria-valuenow")).toBe("37");
    expect(text).toContain("Lun, Mar, Mié");
    // L M M J V S D: lunes primero aunque el dato use 0 = domingo.
    expect([...rendered.container.querySelectorAll("[data-corre]")].map((d) => `${d.textContent}${d.getAttribute("data-corre")}`).join("")).toBe("L1M1M1J0V0S0D0");
    expect(text).toContain("12 p.m. – 6 p.m.");
    // Fechas reales, no solo la etiqueta -- `new Date(...).toLocaleDateString("es-MX")`
    // sobre startsAt/endsAt en TZ America/Mexico_City (fijada arriba).
    expect(text).toContain("Vigente: del 1 sep 2026 al 30 sep 2026");
    vi.useRealTimers();
  });

  it("promoción inactiva muestra la etiqueta 'Inactiva' y el botón para reactivar", async () => {
    stubFetch({ promotions: [{ ...PROMO_1, isActive: false }] });
    rendered = renderPage();
    await esperarCarga();
    expect(rendered.container.textContent).toContain("Inactiva");
    expect([...rendered.container.querySelectorAll("button")].some((b) => b.textContent === "Activar")).toBe(true);
  });

  it("desactivar una promoción activa: PATCH .../promotions/promo-1 con isActive:false y recarga", async () => {
    let promoActual = PROMO_1;
    stubFetch({ promotions: () => [promoActual] });
    rendered = renderPage();
    await esperarCarga();

    const toggleBtn = [...rendered.container.querySelectorAll("button")].find((b) => b.textContent === "Desactivar")!;
    promoActual = { ...PROMO_1, isActive: false };
    await act(async () => {
      click(toggleBtn);
      await flushMicrotasks();
      await flushMicrotasks();
    });

    const call = fetchMock.mock.calls.find(([url, init]) => url === "https://api.test/v1/restaurantes/prop-1/admin/promotions/promo-1" && init?.method === "PATCH");
    expect(call).toBeDefined();
    expect(JSON.parse(call![1].body as string)).toEqual({ isActive: false });
    expect(rendered.container.textContent).toContain("Inactiva");
  });

  it("editar vigencia: el modal precarga las fechas reales y guarda con las fechas convertidas a ISO real", async () => {
    stubFetch({});
    rendered = renderPage();
    await esperarCarga();

    const editBtn = [...rendered.container.querySelectorAll("button")].find((b) => b.textContent?.includes("Cambiar fechas"))!;
    await act(async () => { click(editBtn); });

    const desdeInput = document.body.querySelector("#promocion-edit-desde") as HTMLElement;
    const hastaInput = document.body.querySelector("#promocion-edit-hasta") as HTMLElement;
    // Regresión del bug de "fecha corrida" (revisión de PR #170): `endsAt` real es
    // "2026-10-01T05:59:59.000Z" (30-sep 23:59:59 CDMX). Con el bug viejo
    // (`.slice(0, 10)` sobre el ISO, día UTC) esto precargaba "2026-10-01" -- un día
    // DESPUÉS del real -- y cada "Guardar" sin tocar nada corría `endsAt` un día más
    // en cada edición, dejando el descuento vigente días extra para todo usuario en
    // CDMX. Con el fix (getters locales de `Date`) precarga el día real.
    expect(desdeInput.dataset.valor).toBe("2026-09-01");
    expect(hastaInput.dataset.valor).toBe("2026-09-30");

    await elegirFechas(hastaInput, "2026-10-15");
    const guardarBtn = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Guardar")!;
    await act(async () => {
      click(guardarBtn);
      await flushMicrotasks();
      await flushMicrotasks();
    });

    const call = fetchMock.mock.calls.find(([url, init]) => url === "https://api.test/v1/restaurantes/prop-1/admin/promotions/promo-1" && init?.method === "PATCH");
    expect(call).toBeDefined();
    const body = JSON.parse(call![1].body as string);
    // Literales, no `new Date(...).toISOString()` (sería tautológico: reproduciría
    // el mismo constructor local que usa la implementación). 2026-09-01T00:00:00 y
    // 2026-10-15T23:59:59 en CDMX (UTC-6) son estos instantes UTC.
    expect(body.startsAt).toBe("2026-09-01T06:00:00.000Z");
    expect(body.endsAt).toBe("2026-10-16T05:59:59.000Z");
  });

  it("crear código nuevo: valida código/nombre/valor y NUNCA llama a la API con datos inválidos", async () => {
    stubFetch({});
    rendered = renderPage();
    await esperarCarga();

    const abrirBtn = [...rendered.container.querySelectorAll("button")].find((b) => b.textContent?.includes("Nueva promoción"))!;
    await act(async () => { click(abrirBtn); });

    changeValue(document.body.querySelector("#promocion-codigo") as HTMLInputElement, "PRUEBA");
    changeValue(document.body.querySelector("#promocion-nombre") as HTMLInputElement, "Prueba");
    changeValue(document.body.querySelector("#promocion-valor") as HTMLInputElement, "0"); // inválido: value <= 0

    const callsAntes = fetchMock.mock.calls.length;
    const form = document.body.querySelector("#restaurantes-promocion-nueva") as HTMLFormElement;
    await submitForm(form);

    expect(fetchMock.mock.calls.length).toBe(callsAntes);
  });

  it("crear código nuevo real: POST .../promotions con el cuerpo exacto (código en mayúsculas, tipo/valor/vigencia/tope), cierra el modal y recarga", async () => {
    let promotionsActuales: readonly Promotion[] = [PROMO_1];
    stubFetch({ promotions: () => promotionsActuales });
    rendered = renderPage();
    await esperarCarga();

    const abrirBtn = [...rendered.container.querySelectorAll("button")].find((b) => b.textContent?.includes("Nueva promoción"))!;
    await act(async () => { click(abrirBtn); });

    changeValue(document.body.querySelector("#promocion-codigo") as HTMLInputElement, "verano25");
    changeValue(document.body.querySelector("#promocion-nombre") as HTMLInputElement, "Promo de verano");
    elegirValor(document.body.querySelector("#promocion-tipo") as HTMLElement, "fixed");
    await esperarCarga();
    changeValue(document.body.querySelector("#promocion-valor") as HTMLInputElement, "50");
    changeValue(document.body.querySelector("#promocion-minimo") as HTMLInputElement, "300");
    changeValue(document.body.querySelector("#promocion-tope") as HTMLInputElement, "20");
    await elegirFechas(document.body.querySelector("#promocion-desde")!, "2026-10-01");
    await esperarCarga(); // el primer calendario termina de cerrarse
    await elegirFechas(document.body.querySelector("#promocion-hasta")!, "2026-10-31");
    // El cupón se fue llenando con lo escrito.
    const cupon = document.body.querySelector("[data-testid=cupon-dibujo]:has([data-testid=cupon-en-curso])")!.textContent!;
    expect(cupon).toContain("$50.00");
    expect(cupon).toContain("Promo de verano");

    const nuevaPromo: Promotion = { ...PROMO_1, id: "promo-nuevo", code: "VERANO25", name: "Promo de verano", type: "fixed", value: 50, minOrderTotal: 300, maxUses: 20, timesUsed: 0 };
    promotionsActuales = [PROMO_1, nuevaPromo];

    const form = document.body.querySelector("#restaurantes-promocion-nueva") as HTMLFormElement;
    await submitForm(form);
    await esperarCarga();

    const call = fetchMock.mock.calls.find(([url, init]) => url === "https://api.test/v1/restaurantes/prop-1/admin/promotions" && init?.method === "POST");
    expect(call).toBeDefined();
    const body = JSON.parse(call![1].body as string);
    // Literales (ver comentario del test de "editar vigencia" de arriba): 2026-10-01T00:00:00
    // y 2026-10-31T23:59:59 en CDMX (UTC-6) son estos instantes UTC.
    expect(body).toEqual({
      code: "VERANO25",
      name: "Promo de verano",
      type: "fixed",
      value: 50,
      minOrderTotal: 300,
      maxUses: 20,
      startsAt: "2026-10-01T06:00:00.000Z",
      endsAt: "2026-11-01T05:59:59.000Z",
    });
    // El modal se cierra y la promoción nueva ya aparece en la lista.
    expect(document.body.querySelector("#promocion-codigo")).toBeNull();
    expect(rendered.container.textContent).toContain("VERANO25");
  });
});
