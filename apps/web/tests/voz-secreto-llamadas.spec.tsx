// @vitest-environment jsdom
//
// <SecretoLlamadas />: genera el secreto de la sucursal activa con la ruta real, lo enseña una sola vez y no deja cerrar sin guardarlo.
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SecretoLlamadas } from "../src/verticals/restaurantes/voz/SecretoLlamadas.tsx";
import { click, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

const VALOR = "vbs_ejemplo-de-prueba";
const asentar = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
const boton = (texto: string, raiz: ParentNode = document) => [...raiz.querySelectorAll("button")].find((b) => b.textContent?.trim() === texto)!;

async function abrir(respuesta: { status: number; body: unknown }) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: respuesta.status < 400, status: respuesta.status, json: async () => respuesta.body }) as unknown as Response);
  vi.stubGlobal("fetch", fetchMock);
  rendered = renderComponent(<SecretoLlamadas apiBaseUrl="https://api.test" token="tok" propertyId="prop-1" nombreSucursal="Sucursal Centro" />);
  click(boton("Generar secreto nuevo"));
  await asentar();
  const confirmacion = document.querySelector('[role="alertdialog"]')!;
  expect(confirmacion.textContent).toContain("Sucursal Centro");
  expect(fetchMock).not.toHaveBeenCalled();
  click(boton("Generar secreto nuevo", confirmacion));
  await asentar();
  return fetchMock;
}

describe("Secreto de las llamadas", () => {
  it("pide confirmación, lo genera una vez, lo copia y al cerrar desaparece", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    const fetchMock = await abrir({ status: 200, body: { secret: VALOR, previous_valid_for_seconds: 3600 } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe("https://api.test/v1/restaurantes/prop-1/admin/config/sucursales/prop-1/voz/secreto");
    expect(fetchMock.mock.calls[0]![1]!.method).toBe("POST");
    expect(document.querySelector('[data-testid="secreto-valor"]')!.textContent).toBe(VALOR);
    expect(document.body.textContent).toContain("sirve 60 minutos más");

    click(boton("Copiar"));
    await asentar();
    expect(writeText).toHaveBeenCalledWith(VALOR);

    expect(boton("Listo").disabled).toBe(true);
    click(document.querySelector<HTMLElement>('[role="dialog"] input[type="checkbox"]')!);
    await asentar();
    click(boton("Listo"));
    await asentar();
    expect(document.body.innerHTML).not.toContain(VALOR);
  });

  it("si la base aún no lo admite no enseña nada y deja la confirmación abierta", async () => {
    await abrir({ status: 503, body: {} });
    expect(document.querySelector('[data-testid="secreto-valor"]')).toBeNull();
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
  });
});
