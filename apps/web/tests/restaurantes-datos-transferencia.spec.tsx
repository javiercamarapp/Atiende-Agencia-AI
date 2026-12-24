// @vitest-environment jsdom
//
// Configuración → «Datos para transferencia»: guardar y quitar por alcance, solo lectura para quien no es dueño, y los casos no disponible y error.
// Textos claramente ficticios: ninguna cuenta real.
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatosTransferenciaTarjeta } from "../src/verticals/restaurantes/components/DatosTransferenciaTarjeta.tsx";
import { changeValue, click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

const URL_DATOS = "https://api.test/v1/restaurantes/prop-1/admin/whatsapp/datos-transferencia";
const FICTICIO = "Beneficiario de prueba, Banco Ficticio, CLABE 000000000000000000";
let rendered: RenderedComponent | undefined;

function json(body: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) } as unknown as Response;
}
const lado = (texto: string | null) => ({ configurado: texto !== null, texto });

function servidor(inicial: { cuenta: string | null; sucursal: string | null }, opts: { disponible?: boolean; putStatus?: number } = {}) {
  const estado = { ...inicial };
  const vista = () => ({ disponible: opts.disponible ?? true, cuenta: lado(estado.cuenta), sucursal: lado(estado.sucursal) });
  const mock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== "PUT") return json(vista());
    if (opts.putStatus) return json({ message: "Solo el dueño de toda la organización guarda los datos para transferir." }, opts.putStatus);
    const { alcance, texto } = JSON.parse(String(init.body)) as { alcance: "cuenta" | "sucursal"; texto: string | null };
    estado[alcance] = texto;
    return json(vista());
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}
async function esperar() {
  await act(async () => {
    await flushMicrotasks();
    await flushMicrotasks();
  });
}
async function montar(puedeEditar = true) {
  rendered = renderComponent(<DatosTransferenciaTarjeta apiBaseUrl="https://api.test" token="tok" propertyId="prop-1" puedeEditar={puedeEditar} />);
  await esperar();
}
const area = () => rendered!.container.querySelector("textarea")!;
const boton = (texto: string, raiz: ParentNode = rendered!.container) => Array.from(raiz.querySelectorAll("button")).find((b) => b.textContent?.trim() === texto);
const puts = (m: ReturnType<typeof servidor>) => m.mock.calls.filter((c) => c[1]?.method === "PUT").map((c) => ({ url: c[0], cuerpo: JSON.parse(String(c[1]!.body)) }));

afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

describe("Datos para transferencia", () => {
  it("empieza vacío (sin cuenta precargada) y guarda el texto para todas las sucursales", async () => {
    const mock = servidor({ cuenta: null, sucursal: null });
    await montar();
    expect(area().value).toBe("");
    expect(boton("Guardar")!.disabled).toBe(true);
    expect(boton("Quitar datos")).toBeUndefined();
    changeValue(area(), `  ${FICTICIO} `);
    click(boton("Guardar")!);
    await esperar();
    expect(puts(mock)).toEqual([{ url: URL_DATOS, cuerpo: { alcance: "cuenta", texto: FICTICIO } }]);
    expect(rendered!.container.textContent).toContain("Datos guardados.");
    expect(area().value).toBe(FICTICIO);
  });

  it("«Solo esta sucursal» guarda con ese alcance sin tocar el de la cuenta", async () => {
    const mock = servidor({ cuenta: FICTICIO, sucursal: null });
    await montar();
    changeValue(rendered!.container.querySelector("select")!, "sucursal");
    await esperar();
    expect(area().value).toBe("");
    expect(rendered!.container.textContent).toContain("se envían los de todas las sucursales");
    changeValue(area(), "Texto ficticio de sucursal");
    click(boton("Guardar")!);
    await esperar();
    expect(puts(mock)).toEqual([{ url: URL_DATOS, cuerpo: { alcance: "sucursal", texto: "Texto ficticio de sucursal" } }]);
  });

  it("quitar pide confirmación: cancelar no llama al servidor y confirmar manda texto null", async () => {
    const mock = servidor({ cuenta: FICTICIO, sucursal: null });
    await montar();
    click(boton("Quitar datos")!);
    await esperar();
    click(boton("Cancelar", document.body)!);
    await esperar();
    expect(puts(mock)).toEqual([]);
    click(boton("Quitar datos")!);
    await esperar();
    click(boton("Quitar datos", document.body.querySelector('[role="alertdialog"],[role="dialog"]')!)!);
    await esperar();
    expect(puts(mock)).toEqual([{ url: URL_DATOS, cuerpo: { alcance: "cuenta", texto: null } }]);
    expect(area().value).toBe("");
    expect(rendered!.container.textContent).toContain("Datos quitados.");
  });

  it("sin permiso: se ve en lectura, sin botones de guardar ni quitar", async () => {
    servidor({ cuenta: FICTICIO, sucursal: null });
    await montar(false);
    expect(area().readOnly).toBe(true);
    expect(area().value).toBe(FICTICIO);
    expect(boton("Guardar")).toBeUndefined();
    expect(boton("Quitar datos")).toBeUndefined();
    expect(rendered!.container.textContent).toContain("Solo el dueño puede cambiar estos datos.");
  });

  it("si el servidor rechaza al guardar, muestra su motivo y conserva lo escrito", async () => {
    servidor({ cuenta: null, sucursal: null }, { putStatus: 403 });
    await montar();
    changeValue(area(), FICTICIO);
    click(boton("Guardar")!);
    await esperar();
    expect(rendered!.container.querySelector('[role="alert"]')?.textContent).toContain("Solo el dueño");
    expect(area().value).toBe(FICTICIO);
  });

  it("no disponible: lo dice y no ofrece el formulario", async () => {
    servidor({ cuenta: null, sucursal: null }, { disponible: false });
    await montar();
    expect(rendered!.container.textContent).toContain("todavía no están activos en tu cuenta");
    expect(rendered!.container.querySelector("textarea")).toBeNull();
  });
});
