// @vitest-environment jsdom
//
// Cobros y conciliacion (N4) y Automatizaciones (N8), migracion 117: <CobrosPage /> y <AutomatizacionesPage /> contra el contrato real de
// admin-cobros.ts y admin-propuestas.ts con `fetch` mockeado por ruta. Se afirma lo que decide que ve el usuario: estados de carga, no disponible
// y error; «—» (nunca 0) cuando no hay cierre ni SoftRestaurant; «sin liquidaciones importadas»; solo owner/admin ven cobros; aprobar un aviso de
// retraso dice ANTES que no se enviara y solo llama al servidor tras confirmar; el nivel C no ofrece aprobar.
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Propuesta } from "@atiende/domain-restaurantes";
import { CobrosPage, diferencia } from "../src/verticals/restaurantes/pages/Cobros.tsx";
import { AutomatizacionesPage, textoQueda, textoResultado } from "../src/verticals/restaurantes/pages/Automatizaciones.tsx";
import type { RestaurantesShellContext } from "../src/verticals/restaurantes/RestaurantesShell.tsx";
import { click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
let fetchMock: ReturnType<typeof vi.fn>;

afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

function respuesta(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

const CTX: RestaurantesShellContext = { apiBaseUrl: "https://api.test", token: "tok-123", propertyId: "prop-1", orgSlug: "demo", role: "owner", staffFullName: "Manager Demo", staffEmail: "manager@example.com" };

async function esperar(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 8; i++) await flushMicrotasks();
  });
}

const RESUMEN = {
  disponible: true,
  alcance: "sucursal",
  sucursales: [{ propertyId: "prop-1", nombre: "Centro" }],
  desde: "2026-12-08",
  hasta: "2026-12-14",
  totales: { pedidos: 3, cobradoCentavos: 45000, propinaCentavos: 0, porMetodo: { efectivo: 30000, tarjeta: 10000, transferencia: 5000, sin_dato: 0 } },
  dias: [
    { dia: "2026-12-14", propertyId: "prop-1", pedidos: 3, porMetodo: { efectivo: 30000, tarjeta: 10000, transferencia: 5000, sin_dato: 0 }, cobradoCentavos: 45000, propinaCentavos: 0, cierreCentavos: null, diferenciaCierreCentavos: null, softrestaurantCentavos: null, diferenciaSrCentavos: null, plataformasBrutoCentavos: null },
  ],
  plataformas: [],
  canales: { directoCentavos: 45000, appsCentavos: null, appsFuente: null, pctApps: null },
  lotesImportados: 0,
};

function stubCobros(resumen: () => Response) {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "GET" && url.startsWith("https://api.test/v1/restaurantes/prop-1/admin/cobros?")) return resumen();
    if (method === "GET" && url === "https://api.test/v1/restaurantes/prop-1/admin/cobros/liquidaciones") return respuesta({ disponible: true, lotes: [] });
    throw new Error(`fetch inesperado en el test: ${method} ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
}

describe("CobrosPage", () => {
  it("muestra lo cobrado por metodo, «—» donde no hay cierre ni SoftRestaurant y «sin liquidaciones importadas»", async () => {
    stubCobros(() => respuesta(RESUMEN));
    rendered = renderComponent(<CobrosPage {...CTX} />);
    await esperar();
    const texto = rendered.container.textContent ?? "";
    expect(texto).toContain("$450.00");
    expect(texto).toContain("$300.00");
    expect(texto).toContain("Sin liquidaciones importadas");
    expect(texto).toContain("Centro");
    expect(texto).toContain("—");
    const url = String((fetchMock.mock.calls[0] as unknown[])[0]);
    expect(url).toContain("alcance=sucursal");
    expect(texto).toContain("Importar liquidación");
  });

  it("cobrado se parte por método y cada día se mide contra el cierre y SoftRestaurant, con lo que sobra en palabras", async () => {
    const dia = { ...RESUMEN.dias[0]!, cierreCentavos: 40000, diferenciaCierreCentavos: 5000, softrestaurantCentavos: 60000, diferenciaSrCentavos: -15000 };
    stubCobros(() => respuesta({ ...RESUMEN, dias: [dia, { ...dia, dia: "2026-12-13", cierreCentavos: 45000, diferenciaCierreCentavos: 0 }] }));
    rendered = renderComponent(<CobrosPage {...CTX} />);
    await esperar();
    const c = rendered.container;
    expect(c.querySelector("[data-testid=barra-partes]")!.getAttribute("aria-label")).toBe("Cobrado por método: Efectivo $300.00, Tarjeta $100.00, Transferencia $50.00");
    expect(c.querySelector("[data-testid=cobros-cuadre]")!.textContent).toContain("1 de 2");
    const [uno, dos] = [...c.querySelectorAll("[data-testid=cobros-dia]")];
    expect(uno!.querySelector("[data-fila=cierre]")!.textContent).toContain("No cuadra: $50.00 de menos");
    expect(uno!.querySelector("[data-fila=sr]")!.textContent).toContain("Distinto: $150.00 de más");
    expect(dos!.querySelector("[data-fila=cierre]")!.textContent).toContain("Cuadra");
  });

  it("si los métodos no suman lo cobrado no se dibuja la barra: quedan escritos", async () => {
    stubCobros(() => respuesta({ ...RESUMEN, totales: { ...RESUMEN.totales, cobradoCentavos: 50000 } }));
    rendered = renderComponent(<CobrosPage {...CTX} />);
    await esperar();
    expect(rendered.container.querySelector("[data-testid=barra-partes]")).toBeNull();
    expect(rendered.container.querySelector("[data-testid=cobros-cobrado]")!.textContent).toContain("Efectivo $300.00 · Tarjeta $100.00");
  });

  it("base sin la 117: estado honesto; error: reintentar", async () => {
    stubCobros(() => respuesta({ disponible: false }));
    rendered = renderComponent(<CobrosPage {...CTX} />);
    await esperar();
    expect(rendered.container.textContent).toContain("Cobros no disponible aún");
    rendered.unmount();
    stubCobros(() => respuesta({ message: "falla" }, 500));
    rendered = renderComponent(<CobrosPage {...CTX} />);
    await esperar();
    expect(rendered.container.textContent).toContain("falla");
  });

  it("un 503 de la lectura es una caida pasajera: error con Reintentar, no «falta la migracion 117»", async () => {
    stubCobros(() => respuesta({ error: "upstream" }, 503));
    rendered = renderComponent(<CobrosPage {...CTX} />);
    await esperar();
    const texto = rendered.container.textContent ?? "";
    expect(texto).toContain("No se pudieron cargar los cobros.");
    expect(texto).not.toContain("Cobros no disponible aún");
    expect([...rendered.container.querySelectorAll("button")].some((b) => b.textContent?.includes("Reintentar"))).toBe(true);
  });

  it("el staff no ve cobros ni llama al servidor", async () => {
    stubCobros(() => respuesta(RESUMEN));
    rendered = renderComponent(<CobrosPage {...CTX} role="staff" />);
    await esperar();
    expect(rendered.container.textContent).toContain("Solo el dueño o un administrador");
    expect(rendered.container.textContent).toContain("Solo para dueño o administrador");
    expect(rendered.container.textContent).not.toContain("Sin datos aún");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("importar: un segundo archivo demasiado grande suelta al primero; no queda nada que enviar", async () => {
    stubCobros(() => respuesta(RESUMEN));
    rendered = renderComponent(<CobrosPage {...CTX} />);
    await esperar();
    const boton = (t: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === t)!;
    click(boton("Importar liquidación"));
    await esperar();
    const campo = document.querySelector<HTMLInputElement>("#cobros-archivo")!;
    const elegir = async (nombre: string, tamano: number) => {
      const archivo = new File(["fecha,pedido"], nombre, { type: "text/csv" });
      Object.defineProperty(archivo, "size", { value: tamano });
      Object.defineProperty(archivo, "text", { value: async () => "fecha,pedido" });
      Object.defineProperty(campo, "files", { value: [archivo], configurable: true });
      await act(async () => void campo.dispatchEvent(new Event("change", { bubbles: true })));
      await esperar();
    };
    await elegir("bueno.csv", 100);
    expect(boton("Ver vista previa").disabled).toBe(false);
    await elegir("GRANDE.csv", 3 * 1024 * 1024);
    expect(boton("Ver vista previa").disabled).toBe(true);
    expect(document.querySelector("[data-testid=cobros-importar-error]")?.textContent).toContain("más de 2.5 MB");
  });

  it("diferencia: con signo, y «—» sin dato", () => {
    expect(diferencia(null)).toBe("—");
    expect(diferencia(1500)).toBe("+$15.00");
    expect(diferencia(-1500)).toBe("−$15.00");
  });
});

const RETRASO: Propuesta = {
  id: "pr-1",
  propertyId: "prop-1",
  tipo: "aviso_retraso",
  nivel: "A",
  estado: "pendiente",
  titulo: "Avisar retraso del pedido #12",
  payload: { order_number: 12, borrador: "Hola, tu pedido #12 viene con unos 25 minutos de retraso." },
  evidencia: { minutos_tarde: 25 },
  resultado: null,
  propuestaAt: "2026-12-14T15:00:00Z",
  venceAt: "2026-12-14T16:00:00Z",
  decididaAt: null,
  motivo: null,
};
const NIVEL_C: Propuesta = { ...RETRASO, id: "pr-2", tipo: "diferencia_conciliacion", nivel: "C", titulo: "Mueve dinero", payload: {}, evidencia: {} };

function stubPropuestas(lista: readonly Propuesta[], decidir = () => respuesta({ id: "pr-1", estado: "aprobada", resultado: { envio: "no_disponible" } })) {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "GET" && url.startsWith("https://api.test/v1/restaurantes/prop-1/admin/propuestas?vista=")) return respuesta({ disponible: true, propuestas: lista });
    if (method === "POST" && url.endsWith("/decidir")) return decidir();
    throw new Error(`fetch inesperado en el test: ${method} ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
}

const dialogo = (): HTMLElement | null => document.body.querySelector('[role="alertdialog"]');

async function pulsar(boton: Element): Promise<void> {
  await act(async () => {
    boton.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    for (let i = 0; i < 8; i++) await flushMicrotasks();
  });
}

describe("AutomatizacionesPage", () => {
  it("aprobar un aviso de retraso avisa ANTES que no se enviara y solo llama al servidor tras confirmar", async () => {
    stubPropuestas([RETRASO]);
    rendered = renderComponent(<AutomatizacionesPage {...CTX} role="staff" />);
    await esperar();
    const texto = rendered.container.textContent ?? "";
    expect(texto).toContain("Nada le escribe a un cliente ni mueve dinero sin tu aprobación");
    expect(texto).toContain("Hola, tu pedido #12 viene con unos 25 minutos de retraso.");
    expect(texto).toContain("25 min tarde");
    expect(texto).toContain("Este mensaje no se envía desde aquí");
    await pulsar(rendered.container.querySelector('button[aria-label="Guardar como revisado: Avisar retraso del pedido #12"]')!);
    expect(dialogo()?.textContent).toContain("El aviso no se enviará solo");
    expect(fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toHaveLength(0);
    await pulsar([...dialogo()!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Guardar como revisado")!);
    const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "POST")!;
    expect(String(post[0])).toBe("https://api.test/v1/restaurantes/prop-1/admin/propuestas/pr-1/decidir");
    expect(JSON.parse((post[1] as RequestInit).body as string)).toEqual({ decision: "aprobar", motivo: null });
  });

  it("nivel C: no ofrece aprobar (dos pasos); vacio y no disponible son honestos", async () => {
    stubPropuestas([NIVEL_C]);
    rendered = renderComponent(<AutomatizacionesPage {...CTX} />);
    await esperar();
    expect(rendered.container.textContent).toContain("Requiere verificación en dos pasos");
    expect(rendered.container.querySelector('.decision-a button')).toBeNull();
    rendered.unmount();
    stubPropuestas([]);
    rendered = renderComponent(<AutomatizacionesPage {...CTX} />);
    await esperar();
    expect(rendered.container.textContent).toContain("Nada por decidir");
    rendered.unmount();
    fetchMock = vi.fn(async () => respuesta({ disponible: false }));
    vi.stubGlobal("fetch", fetchMock);
    rendered = renderComponent(<AutomatizacionesPage {...CTX} />);
    await esperar();
    expect(rendered.container.textContent).toContain("Automatizaciones no disponible aún");
    rendered.unmount();
    fetchMock = vi.fn(async () => respuesta({ error: "upstream" }, 503));
    vi.stubGlobal("fetch", fetchMock);
    rendered = renderComponent(<AutomatizacionesPage {...CTX} />);
    await esperar();
    expect(rendered.container.textContent).toContain("No se pudieron cargar las propuestas.");
    expect(rendered.container.textContent).not.toContain("Automatizaciones no disponible aún");
  });

  it("textoQueda: ámbar solo en la última hora", () => {
    const t = (clave: string, p?: Record<string, string | number>) => `${clave.split(".").pop()}:${p?.count}`;
    const ahora = Date.parse("2026-12-27T12:00:00.000Z");
    expect(textoQueda("2026-12-27T12:40:00.000Z", ahora, t)).toEqual({ texto: "minutos:40", urge: true });
    expect(textoQueda("2026-12-27T13:05:00.000Z", ahora, t)).toEqual({ texto: "horas:1", urge: false });
    expect(textoQueda("2026-12-30T12:00:00.000Z", ahora, t)).toEqual({ texto: "dias:3", urge: false });
    expect(textoQueda("2026-12-27T11:00:00.000Z", ahora, t).texto).toBe("minutos:0");
  });

  it("textoResultado: el aviso aprobado dice que no se envio; el agotado su fecha", () => {
    const t = (clave: string, p?: Record<string, string | number>) => (p ? `${clave}${JSON.stringify(p)}` : clave);
    expect(textoResultado({ ...RETRASO, estado: "aprobada", resultado: { envio: "no_disponible" } }, t)).toBe("restaurantes.automatizaciones.resultado.envioNoDisponible");
    expect(textoResultado({ ...RETRASO, tipo: "agotado", estado: "aplicada", resultado: { marcado: true, agotado_hasta: "2026-12-15" } }, t)).toBe('restaurantes.automatizaciones.resultado.agotado{"fecha":"2026-12-15"}');
    expect(textoResultado(RETRASO, t)).toBeNull();
  });
});
