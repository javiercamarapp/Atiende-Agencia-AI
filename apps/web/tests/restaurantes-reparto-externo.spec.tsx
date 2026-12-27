// @vitest-environment jsdom
//
// Reparto fase 1 en el detalle del pedido (RepartoExterno) y piezas puras de la pantalla Reparto. `fetch` mockeado por ruta y reloj inyectado.
// Cubre: copiar el mensaje (portapapeles), asignar con nombre y telefono capturados (cuerpo que viaja), asignacion vigente dentro y fuera de la
// ventana de desempate, liberar, 409 del servidor mostrado tal cual, base sin la 119 (aviso honesto) y error con reintento.
import { act } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RepartoExterno } from "../src/verticals/restaurantes/components/pedidos/RepartoExterno.tsx";
import { RepartoPage, numeroDeCampo, tonoVigilancia } from "../src/verticals/restaurantes/pages/Reparto.tsx";
import type { RestaurantesShellContext } from "../src/verticals/restaurantes/RestaurantesShell.tsx";
import { changeValue, click, flushMicrotasks, renderComponent, submitForm, type RenderedComponent } from "./test-utils/render.tsx";

import { elegirValor, prepararJsdomParaRadix } from "./test-utils/seleccionar.tsx";

beforeAll(prepararJsdomParaRadix);

let rendered: RenderedComponent | undefined;

afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

const json = (body: unknown, status = 200): Response => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response;
const AHORA = Date.parse("2026-12-14T18:00:30Z");
const MENSAJE = "TERRANORTE PARA CENTRO $250\nPedido #1042\nCobrar $250 en efectivo";
const ASIGNACION = { repartidorExternoId: null, nombre: "Juan Ficticio", telefono: "9990000010", primeraAsignacionAt: "2026-12-14T18:00:00Z", asignadoAt: "2026-12-14T18:00:00Z", desempateHasta: "2026-12-14T18:01:00Z" };

function stub(opts: { asignacion?: typeof ASIGNACION | null; sinMigrar?: boolean; falla?: boolean; asignar?: Response; lista?: unknown[] }) {
  const llamadas: Array<{ url: string; method: string; body: unknown }> = [];
  let intentos = 0;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    llamadas.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.endsWith("/repartidores-externos")) return json({ disponible: true, repartidores: opts.lista ?? [] });
    if (url.endsWith("/asignar")) return opts.asignar ?? json({ resultado: "asignado", asignacion: ASIGNACION });
    if (url.endsWith("/asignacion")) return json({ liberado: true });
    if (url.includes("/admin/reparto/pedidos/")) {
      intentos += 1;
      if (opts.falla && intentos === 1) return json({ message: "boom" }, 500);
      if (opts.sinMigrar) return json({ disponible: false, mensaje: null, datosCompletos: false, asignacion: null, admiteRepartidor: false });
      return json({ disponible: true, mensaje: MENSAJE, datosCompletos: false, asignacion: opts.asignacion ?? null, admiteRepartidor: true });
    }
    throw new Error(`fetch inesperado: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return llamadas;
}

function montar() {
  rendered = renderComponent(<RepartoExterno apiBaseUrl="https://api.test" token="tok" propertyId="prop-1" orderId="ord-1" ahora={() => AHORA} />);
}

async function esperar(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 6; i++) await flushMicrotasks();
  });
}

const porTestId = (id: string) => document.body.querySelector(`[data-testid="${id}"]`);

describe("RepartoExterno", () => {
  it("muestra el mensaje sin datos del cliente y lo copia al portapapeles", async () => {
    stub({});
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    montar();
    await esperar();
    expect(porTestId("reparto-mensaje")!.textContent).toBe(MENSAJE);
    expect(rendered!.container.textContent).toContain("Solo lleva colonia y referencia");
    click(porTestId("reparto-copiar")!);
    await esperar();
    expect(writeText).toHaveBeenCalledWith(MENSAJE);
  });

  it("asigna con nombre y telefono capturados (sin lista) y vuelve a leer", async () => {
    const llamadas = stub({});
    montar();
    await esperar();
    changeValue(porTestId("reparto-nombre") as HTMLInputElement, "Juan Ficticio");
    changeValue(porTestId("reparto-telefono") as HTMLInputElement, "999 000 0010");
    await submitForm(porTestId("reparto-asignar")!.closest("form")!);
    await esperar();
    const post = llamadas.find((l) => l.method === "POST")!;
    expect(post.url).toBe("https://api.test/v1/restaurantes/prop-1/admin/reparto/pedidos/ord-1/asignar");
    expect(post.body).toEqual({ nombre: "Juan Ficticio", telefono: "999 000 0010" });
    expect(llamadas.filter((l) => l.url.endsWith("/pedidos/ord-1")).length).toBe(2);
  });

  it("dentro de la ventana deja cambiar; fuera de ella pide liberar primero; liberar llama al DELETE", async () => {
    const llamadas = stub({ asignacion: ASIGNACION });
    montar();
    await esperar();
    expect(porTestId("reparto-asignacion")!.textContent).toContain("Asignado a Juan Ficticio");
    expect(porTestId("reparto-asignar")!.textContent).toBe("Cambiar repartidor");
    click(porTestId("reparto-liberar")!);
    await esperar();
    expect(llamadas.some((l) => l.method === "DELETE" && l.url.endsWith("/pedidos/ord-1/asignacion"))).toBe(true);
    rendered!.unmount();
    stub({ asignacion: { ...ASIGNACION, desempateHasta: "2026-12-14T18:00:10Z" } });
    montar();
    await esperar();
    expect(porTestId("reparto-asignar")).toBeNull();
    expect(porTestId("reparto-asignacion")!.textContent).toContain("libéralo primero");
  });

  it("el 409 del servidor no rompe la pantalla: vuelve a leer la asignacion vigente", async () => {
    const llamadas = stub({ asignar: json({ message: "El pedido ya tiene repartidor asignado" }, 409), lista: [{ id: "00000000-0000-0000-0000-00000000e001", nombre: "Pedro", telefono: "9990000001", proveedor: "Pegaso", activo: true }] });
    montar();
    await esperar();
    await submitForm(porTestId("reparto-asignar")!.closest("form")!);
    await esperar();
    expect(llamadas.find((l) => l.method === "POST")!.body).toEqual({ repartidorExternoId: "00000000-0000-0000-0000-00000000e001" });
    expect(porTestId("reparto-externo")).not.toBeNull();
  });

  it("un 400 conserva «Otro» y lo escrito para corregirlo: no salta a la primera persona de la lista", async () => {
    stub({ asignar: json({ message: "Teléfono inválido" }, 400), lista: [{ id: "00000000-0000-0000-0000-00000000e001", nombre: "Beto", telefono: "9990000001", proveedor: null, activo: true }] });
    montar();
    await esperar();
    elegirValor(porTestId("reparto-eleccion")!, "otro");
    await esperar();
    changeValue(porTestId("reparto-nombre") as HTMLInputElement, "Chuy");
    changeValue(porTestId("reparto-telefono") as HTMLInputElement, "999");
    await submitForm(porTestId("reparto-asignar")!.closest("form")!);
    await esperar();
    expect((porTestId("reparto-nombre") as HTMLInputElement).value).toBe("Chuy");
    expect((porTestId("reparto-telefono") as HTMLInputElement).value).toBe("999");
  });

  it("base sin la 119: aviso honesto sin controles; error de red: reintento", async () => {
    stub({ sinMigrar: true });
    montar();
    await esperar();
    expect(rendered!.container.textContent).toContain("aún no están activos en tu cuenta");
    expect(porTestId("reparto-copiar")).toBeNull();
    rendered!.unmount();
    stub({ falla: true });
    montar();
    await esperar();
    expect(rendered!.container.textContent).toContain("No se pudo cargar el reparto del pedido");
  });
});

describe("pantalla Reparto: piezas puras", () => {
  it("sin canal no es alarma; alerta es peligro", () => {
    expect(tonoVigilancia("sin_canal")).toBe("neutral");
    expect(tonoVigilancia("alerta")).toBe("danger");
    expect(tonoVigilancia("ok")).toBe("success");
  });
  it("campos numericos: vacio solo donde se admite, rango de la base", () => {
    expect(numeroDeCampo("", 1, 240, true)).toBeNull();
    expect(numeroDeCampo("", 0, 600, false)).toBeUndefined();
    expect(numeroDeCampo("601", 0, 600, false)).toBeUndefined();
    expect(numeroDeCampo(" 60 ", 0, 600, false)).toBe(60);
  });
});

describe("pantalla Reparto", () => {
  function stubPagina() {
    const llamadas: Array<{ url: string; method: string; body: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        llamadas.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (url.endsWith("/vigilancia")) return json({ disponible: true, estado: "sin_canal", pendientesAtrasados: 0, ultimoMensajeAt: null, ultimaRespuestaAt: null, ultimoPedidoAt: null, agenteSinRespuestaMin: 10 });
        if (url.includes("/metricas")) return json({ disponible: true, dias: 7, promedioAsignacionMin: 4.5, promedioSalidaMin: null, pedidos: [{ orderId: "o1", folio: 7, asignacionMin: 4.5, salidaMin: null }] });
        if (url.endsWith("/config")) return init?.method === "PUT" ? json({ disponible: true }) : json({ disponible: true, mensajeDatosCompletos: false, desempateSegundos: 60, sinRepartidorMin: 8, noSalioMin: 20, vigilanciaActiva: true, agenteSinRespuestaMin: 10, sinPedidosMin: 90, escalarTrasMin: null, escalarTrasIntentos: null });
        if (url.endsWith("/repartidores-externos")) return json({ disponible: true, repartidores: [] });
        throw new Error(`fetch inesperado: ${url}`);
      }),
    );
    return llamadas;
  }
  const ctx = (role: string) => ({ apiBaseUrl: "https://api.test", token: "tok", propertyId: "prop-1", role }) as unknown as RestaurantesShellContext;

  it("staff: ve «Sin canal conectado» (sin alarma), promedios y la configuracion en solo lectura", async () => {
    stubPagina();
    rendered = renderComponent(<RepartoPage {...ctx("staff")} />);
    await esperar();
    expect(porTestId("reparto-vigilancia-estado")!.textContent).toBe("Sin conectar");
    expect(porTestId("reparto-promedio-asignacion")!.textContent).toBe("4.5 min");
    expect(porTestId("reparto-promedio-salida")!.textContent).toBe("Sin dato");
    expect(porTestId("reparto-config-guardar")).toBeNull();
    expect(porTestId("reparto-externo-agregar")).toBeNull();
  });

  it("owner: guarda la configuracion con vacio = null en el plazo de escalacion", async () => {
    const llamadas = stubPagina();
    rendered = renderComponent(<RepartoPage {...ctx("owner")} />);
    await esperar();
    changeValue(porTestId("reparto-config-escalarTrasMin") as HTMLInputElement, "15");
    await submitForm(porTestId("reparto-config-guardar")!.closest("form")!);
    await esperar();
    const put = llamadas.find((l) => l.method === "PUT")!;
    expect(put.body).toMatchObject({ escalarTrasMin: 15, escalarTrasIntentos: null, desempateSegundos: 60, mensajeDatosCompletos: false });
  });
});
