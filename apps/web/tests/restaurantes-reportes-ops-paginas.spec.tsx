// @vitest-environment jsdom
//
// Paginas «ops» (migracion 116): <IndicadoresOperacionPage />, <SolicitudesPage /> y <DisponibilidadSucursalesPage /> con `fetch` inyectado por ruta real
// (lib/reportes-ops-client.ts, catalog-client.ts, autopiloto-client.ts). Cubre cifras y «sin dato» honesto, metas del dueno con PUT real, filtro de
// solicitudes, base sin migrar, error con reintento, rol sin acceso, matriz en solo lectura y edicion real de una celda (PATCH con la sucursal de la celda).
import { act } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { IndicadoresOperacionPage } from "../src/verticals/restaurantes/pages/IndicadoresOperacion.tsx";
import { SolicitudesPage } from "../src/verticals/restaurantes/pages/Solicitudes.tsx";
import { DisponibilidadSucursalesPage, contarAgotados, filasDeMatriz } from "../src/verticals/restaurantes/pages/DisponibilidadSucursales.tsx";
import { leerMeta } from "../src/verticals/restaurantes/lib/reportes-ops-client.ts";
import { changeValue, click, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";
import { elegirValor, prepararJsdomParaRadix } from "./test-utils/seleccionar.tsx";

beforeAll(prepararJsdomParaRadix);

let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
});

const API = "https://api.test/v1/restaurantes/prop-1/admin";
type Respuesta = { status: number; body?: unknown };
const res = (r: Respuesta) => ({ ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body ?? {} }) as unknown as Response;

/** Rutas por prefijo `METODO url` (las de indicadores llevan fechas calculadas desde hoy). */
function stub(rutas: Record<string, Respuesta | ((init?: RequestInit) => Respuesta)>) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const clave = `${init?.method ?? "GET"} ${url}`;
    const encontrada = Object.keys(rutas).filter((k) => clave.startsWith(k)).sort((a, b) => b.length - a.length)[0];
    if (!encontrada) throw new Error(`fetch inesperado: ${clave}`);
    const r = rutas[encontrada]!;
    return res(typeof r === "function" ? r(init) : r);
  });
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}
const ctx = (role: string) => ({ apiBaseUrl: "https://api.test", token: "tok", propertyId: "prop-1", orgSlug: "demo", role, staffFullName: undefined, staffEmail: "a@b.c" });
const texto = () => document.body.textContent ?? "";
const boton = (nombre: string) => [...document.body.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes(nombre) || b.getAttribute("aria-label") === nombre);

const IND = {
  disponible: true,
  periodo: { desde: "2026-12-08", hasta: "2026-12-14" },
  anterior: { desde: "2026-12-01", hasta: "2026-12-07" },
  zonaHoraria: "America/Mexico_City",
  indicadores: [
    { clave: "cancelacion", valor: 0.2, numerador: 2, denominador: 10, anterior: 0.5, meta: 5, cumpleMeta: false },
    { clave: "queja", valor: 0.125, numerador: 1, denominador: 8, anterior: null, meta: null, cumpleMeta: null },
    { clave: "demora", valor: null, numerador: 0, denominador: 0, anterior: null, meta: null, cumpleMeta: null },
  ],
  canceladosSinProducto: 1,
  pedidos: 10,
  pedidosAnterior: 4,
  preparacion: { minutos: null, anterior: null, muestras: 0 },
  productos: { disponibles: 12, agotados: 2, agotadosHoy: 1 },
  metas: { metaCancelacionPct: 5, metaQuejaPct: null, metaDemoraPct: null },
  puedeEditarMetas: true,
};

describe("<IndicadoresOperacionPage />", () => {
  it("pinta cifras reales, «sin dato» cuando no hay denominador y si se cumple la meta", async () => {
    const f = stub({ [`GET ${API}/kpis/operacion?desde=`]: { status: 200, body: IND } });
    rendered = renderComponent(<IndicadoresOperacionPage {...ctx("owner")} fetchImpl={f as unknown as typeof fetch} />);
    await settle();
    expect(document.querySelector('[data-testid="indicador-cancelacion"]')?.getAttribute("data-cumple")).toBe("false");
    expect(texto()).toContain("2 de 10");
    expect(texto()).toContain("Meta: hasta 5 %");
    expect(texto()).toContain("15 puntos arriba de tu meta");
    // Cada indicador sale una sola vez.
    expect(texto().split("Pedidos cancelados").length - 1).toBe(1);
    expect(texto()).toContain("Sin dato: ninguna entrega tenía hora prometida");
    expect(texto()).toContain("Sin dato: ningún pedido se marcó como listo");
    expect(texto()).toContain("Cancelados por falta de producto");
  });

  it("cambiar el periodo vuelve a pedir con otras fechas; el dueno guarda metas con PUT real y recarga", async () => {
    const put = vi.fn((init?: RequestInit) => ({ status: 200, body: { metas: JSON.parse(String(init?.body)) } }));
    const f = stub({ [`GET ${API}/kpis/operacion?desde=`]: { status: 200, body: IND }, [`PUT ${API}/kpis/operacion/metas`]: put });
    rendered = renderComponent(<IndicadoresOperacionPage {...ctx("owner")} fetchImpl={f as unknown as typeof fetch} />);
    await settle();
    click(boton("Últimos 30 días")!);
    await settle();
    expect(f.mock.calls.filter(([u]) => String(u).includes("/kpis/operacion?")).length).toBe(2);
    click(boton("Editar metas")!);
    await settle();
    const inputs = [...document.body.querySelectorAll("input")];
    changeValue(inputs[1]!, "2,5");
    click(boton("Guardar metas")!);
    await settle();
    expect(put).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(put.mock.calls[0]![0]?.body))).toEqual({ metaCancelacionPct: 5, metaQuejaPct: 2.5, metaDemoraPct: null });
  });

  it("sin la migracion: mensaje honesto; error con reintento; staff no consulta", async () => {
    const f = stub({ [`GET ${API}/kpis/operacion?desde=`]: { status: 200, body: { disponible: false, motivo: "No disponible aún: falta aplicar la 116." } } });
    rendered = renderComponent(<IndicadoresOperacionPage {...ctx("owner")} fetchImpl={f as unknown as typeof fetch} />);
    await settle();
    expect(texto()).toContain("falta aplicar la 116");
    expect(boton("Editar metas")).toBeUndefined();
    rendered.unmount();
    const fallo = stub({ [`GET ${API}/kpis/operacion?desde=`]: { status: 500, body: { message: "boom" } } });
    rendered = renderComponent(<IndicadoresOperacionPage {...ctx("owner")} fetchImpl={fallo as unknown as typeof fetch} />);
    await settle();
    expect(texto()).toContain("No se pudieron cargar los indicadores");
    rendered.unmount();
    const nada = stub({});
    rendered = renderComponent(<IndicadoresOperacionPage {...ctx("staff")} fetchImpl={nada as unknown as typeof fetch} />);
    await settle();
    expect(nada).not.toHaveBeenCalled();
    expect(texto()).toContain("Solo el dueño o un administrador");
    // Un aviso de permiso, no «Sin datos aún».
    expect(texto()).toContain("Solo para dueño o administrador");
    expect(texto()).not.toContain("Sin datos aún");
  });
});

describe("<SolicitudesPage />", () => {
  const ITEMS = [
    { id: "s1", tipo: "importacion_clientes", accion: "clientes.importados", estado: "con_rechazos", origen: "staff", actorNombre: "Ana Dueña", propertyId: null, sucursal: null, detalle: "creados=3 rechazados=2", creadaAt: "2026-12-14T16:00:00.000Z" },
    { id: "s2", tipo: "cierre", accion: "cierre.dia_automatico", estado: "completada", origen: "sistema", actorNombre: null, propertyId: "prop-1", sucursal: "Centro", detalle: "dia 2026-12-13", creadaAt: "2026-12-14T06:00:00.000Z" },
  ];

  it("lista con tipo, estado, quien y sucursal; el filtro pide al servidor", async () => {
    const f = stub({ [`GET ${API}/solicitudes`]: { status: 200, body: { disponible: true, items: ITEMS } } });
    rendered = renderComponent(<SolicitudesPage {...ctx("admin")} fetchImpl={f as unknown as typeof fetch} />);
    await settle();
    expect(texto()).toContain("Importación de clientes");
    expect(texto()).toContain("Con rechazos");
    expect(texto()).toContain("Ana Dueña");
    expect(texto()).toContain("Automático");
    expect(texto()).toContain("Toda la cuenta");
    expect(texto()).toContain("Creados: 3 · Rechazados: 2");
    expect(texto()).toContain("Día 13 dic 2026");
    elegirValor(document.body.querySelector("#solicitudes-tipo"), "cierre");
    await settle();
    expect(f.mock.calls.some(([u]) => String(u).endsWith("/solicitudes?tipo=cierre"))).toBe(true);
  });

  it("el detalle se lee como texto para personas: sin «clave=valor», sin huella del archivo ni identificadores, fechas en es-MX", async () => {
    const detalles = [
      "archivo=0123456789ab creados=120 actualizados=4 sin_cambios=0 rechazados=3",
      "renglones=310;aceptados=310;rechazados=0;dias=7",
      "formato=xlsx",
      "2026-12-18",
      "semana 2026-12-07 a 2026-12-13",
      "5 productos nuevos (1 omitidos por repetidos), 2 categorías nuevas, sucursal 11111111-2222-3333-4444-555555555555",
    ];
    const items = detalles.map((detalle, i) => ({ ...ITEMS[0], id: `d${i}`, detalle }));
    const f = stub({ [`GET ${API}/solicitudes`]: { status: 200, body: { disponible: true, items } } });
    rendered = renderComponent(<SolicitudesPage {...ctx("owner")} fetchImpl={f as unknown as typeof fetch} />);
    await settle();
    const t = texto();
    expect(t).toContain("Creados: 120 · Actualizados: 4 · Sin cambios: 0 · Rechazados: 3");
    expect(t).toContain("Renglones: 310 · Aceptados: 310 · Rechazados: 0 · Días: 7");
    expect(t).toContain("Formato: XLSX");
    expect(t).toContain("18 dic 2026");
    expect(t).toContain("Semana del 7 dic 2026 al 13 dic 2026");
    expect(t).toContain("5 productos nuevos (1 omitidos por repetidos), 2 categorías nuevas");
    expect(t).not.toMatch(/=|0123456789ab|11111111-2222/);
  });

  it("vacio, base sin migrar y staff", async () => {
    const f = stub({ [`GET ${API}/solicitudes`]: { status: 200, body: { disponible: true, items: [] } } });
    rendered = renderComponent(<SolicitudesPage {...ctx("owner")} fetchImpl={f as unknown as typeof fetch} />);
    await settle();
    expect(texto()).toContain("Aún no hay solicitudes");
    rendered.unmount();
    const sin = stub({ [`GET ${API}/solicitudes`]: { status: 200, body: { disponible: false, motivo: "No disponible aún: 116.", items: [] } } });
    rendered = renderComponent(<SolicitudesPage {...ctx("owner")} fetchImpl={sin as unknown as typeof fetch} />);
    await settle();
    expect(texto()).toContain("No disponible aún: 116.");
    rendered.unmount();
    const nada = stub({});
    rendered = renderComponent(<SolicitudesPage {...ctx("staff")} fetchImpl={nada as unknown as typeof fetch} />);
    await settle();
    expect(nada).not.toHaveBeenCalled();
    expect(texto()).toContain("Solo para dueño o administrador");
  });
});

describe("<DisponibilidadSucursalesPage />", () => {
  const MATRIZ = {
    disponible: true,
    sucursales: [{ id: "suc-a", nombre: "Centro" }, { id: "suc-b", nombre: "Norte" }],
    productos: [{ id: "p1", nombre: "Taco al pastor", categoria: "Tacos", precioBase: 25 }],
    celdas: [{ productoId: "p1", sucursalId: "suc-a", precio: 27, disponible: false, agotadoHasta: "2026-12-15" }],
    puedeEditar: true,
  };

  it("contarAgotados: cada celda agotada y en cuántas sucursales; lo que no se vende no cuenta", () => {
    expect(contarAgotados([...MATRIZ.celdas, { productoId: "p2", sucursalId: "suc-a", precio: 1, disponible: false, agotadoHasta: null }, { productoId: "p2", sucursalId: "suc-b", precio: 1, disponible: true, agotadoHasta: null }])).toEqual({ agotados: 2, sucursales: 1 });
  });

  it("en dos toques: la celda y «Disponible»; solo viaja lo que cambió, y tocar la que ya está no escribe", async () => {
    const patch = vi.fn((_init?: RequestInit) => ({ status: 200, body: {} }));
    const f = stub({ [`GET ${API}/catalogo/matriz`]: { status: 200, body: MATRIZ }, [`PATCH https://api.test/v1/restaurantes/suc-a/admin/products/p1/branch-availability`]: patch });
    rendered = renderComponent(<DisponibilidadSucursalesPage {...ctx("owner")} fetchImpl={f as unknown as typeof fetch} />);
    await settle();
    expect(texto()).toContain("1 agotado en 1 sucursal");
    click(boton("Editar Taco al pastor en Centro")!);
    await settle();
    const opcion = (nombre: string) => [...document.body.querySelectorAll<HTMLButtonElement>("[data-testid='dialogo-celda'] button[aria-pressed]")].find((b) => b.textContent?.startsWith(nombre))!;
    expect(opcion("Agotado hasta mañana").getAttribute("aria-pressed")).toBe("true");
    click(opcion("Agotado hasta mañana"));
    await settle();
    expect(patch).not.toHaveBeenCalled();
    click(boton("Editar Taco al pastor en Centro")!);
    await settle();
    click(opcion("Disponible"));
    await settle();
    expect(JSON.parse(String(patch.mock.calls[0]![0]?.body))).toEqual({ isAvailable: true });
  });

  it("filasDeMatriz agrupa las celdas por producto", () => {
    const filas = filasDeMatriz(MATRIZ as never);
    expect(filas[0]?.celdas.get("suc-a")?.precio).toBe(27);
    expect(filas[0]?.celdas.has("suc-b")).toBe(false);
  });

  it("muestra precio, agotado y «no se vende»; editar una celda hace PATCH a la sucursal de la celda", async () => {
    const patch = vi.fn((init?: RequestInit) => ({ status: 200, body: { branch: { propertyId: "suc-b", productId: "p1", ...JSON.parse(String(init?.body)) } } }));
    const f = stub({ [`GET ${API}/catalogo/matriz`]: { status: 200, body: MATRIZ }, "PATCH https://api.test/v1/restaurantes/suc-b/admin/products/p1/branch-availability": patch });
    rendered = renderComponent(<DisponibilidadSucursalesPage {...ctx("owner")} fetchImpl={f as unknown as typeof fetch} />);
    await settle();
    expect(texto()).toContain("Agotado");
    expect(texto()).toContain("No se vende");
    click(boton("Editar Taco al pastor en Norte")!);
    await settle();
    click(boton("Cambiar precio")!);
    await settle();
    changeValue(document.body.querySelector("[data-testid='dialogo-celda'] input")!, "30");
    click(boton("Empezar a vender en Norte")!);
    await settle();
    expect(patch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(patch.mock.calls[0]![0]?.body))).toEqual({ price: 30, isAvailable: true });
  });

  it("staff: solo lectura (sin botones de edicion); error 403 del servidor se muestra", async () => {
    const f = stub({ [`GET ${API}/catalogo/matriz`]: { status: 200, body: { ...MATRIZ, puedeEditar: false } } });
    rendered = renderComponent(<DisponibilidadSucursalesPage {...ctx("staff")} fetchImpl={f as unknown as typeof fetch} />);
    await settle();
    expect(texto()).toContain("Solo lectura");
    expect(boton("Editar Taco al pastor en Norte")).toBeUndefined();
    rendered.unmount();
    const prohibido = stub({ [`GET ${API}/catalogo/matriz`]: { status: 403, body: { message: "Tu acceso está limitado a algunas sucursales." } } });
    rendered = renderComponent(<DisponibilidadSucursalesPage {...ctx("staff")} fetchImpl={prohibido as unknown as typeof fetch} />);
    await settle();
    expect(texto()).toContain("No se pudo cargar la disponibilidad");
  });
});

describe("leerMeta", () => {
  it("acepta 0-100 con un decimal (coma o punto) y vacio; rechaza lo demas", () => {
    expect(leerMeta("")).toBeNull();
    expect(leerMeta("2,5")).toBe(2.5);
    expect(leerMeta("100")).toBe(100);
    expect(leerMeta("101")).toBeUndefined();
    expect(leerMeta("1.25")).toBeUndefined();
    expect(leerMeta("abc")).toBeUndefined();
  });
});
