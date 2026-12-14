// @vitest-environment jsdom
// Acciones sobre las filas de una tabla del Copiloto: el boton abre el dialogo de confirmacion con el efecto exacto; cancelar NO ejecuta
// nada; solo «Confirmar» llama a `ejecutar` (el endpoint real de la vertical), y el resultado o el error quedan a la vista.
import { afterEach, describe, expect, it, vi } from "vitest";
import { CopilotoAccionesBloque } from "../src/components/copiloto/CopilotoAccionesBloque";
import type { CopilotoAccionFila, CopilotoBloque } from "../src/components/copiloto/tipos";
import { clic, limpiarDom, microtareas, montar, porTexto, transporteFalso, type Montado } from "./copiloto-utils";

let montado: Montado | undefined;
afterEach(() => {
  montado?.unmount();
  montado = undefined;
  limpiarDom();
});

const BLOQUE: CopilotoBloque = {
  tool: "promociones",
  title: "Promociones",
  columns: [{ key: "codigo", label: "Código", kind: "text" }],
  rows: [{ codigo: "2X1" }],
  truncated: false,
};

function accion(ejecutar: CopilotoAccionFila["ejecutar"]): CopilotoAccionFila {
  return { id: "promocion:pausar:2X1", etiqueta: "Pausar 2X1", titulo: "¿Pausar la promoción 2X1?", descripcion: "Tus clientes dejarán de poder usar el código 2X1.", confirmar: "Pausar promoción", tono: "danger", ejecutar };
}

const dialogo = () => document.querySelector("[role=alertdialog]") as HTMLElement | null;

describe("CopilotoAccionesBloque", () => {
  it("cancelar el dialogo NO ejecuta; confirmar ejecuta UNA vez y muestra el resultado; el boton queda deshabilitado", async () => {
    const ejecutar = vi.fn(async () => "Promoción 2X1 pausada.");
    const { t } = transporteFalso({ accionesDeBloque: () => [accion(ejecutar)] });
    montado = montar(<CopilotoAccionesBloque bloque={BLOQUE} transporte={t} />);
    const c = montado.container;
    const boton = porTexto<HTMLButtonElement>(c, "button", "Pausar 2X1");
    clic(boton);
    await microtareas();
    expect(dialogo()?.textContent).toContain("¿Pausar la promoción 2X1?");
    expect(dialogo()?.textContent).toContain("Tus clientes dejarán de poder usar el código 2X1.");
    expect(ejecutar).not.toHaveBeenCalled();
    clic(porTexto(dialogo()!, "button", "Cancelar"));
    await microtareas();
    expect(ejecutar).not.toHaveBeenCalled();

    clic(boton);
    await microtareas();
    clic(porTexto(dialogo()!, "button", "Pausar promoción"));
    await microtareas();
    await microtareas();
    expect(ejecutar).toHaveBeenCalledTimes(1);
    expect(c.querySelector("[role=status]")?.textContent).toBe("Promoción 2X1 pausada.");
    expect(boton.disabled).toBe(true);
  });

  it("si ejecutar falla, muestra el error legible en un role=alert y se puede reintentar", async () => {
    const ejecutar = vi.fn().mockRejectedValueOnce(new Error("Tu rol no puede editar promociones.")).mockResolvedValueOnce("Promoción 2X1 pausada.");
    const { t } = transporteFalso({ accionesDeBloque: () => [accion(ejecutar)] });
    montado = montar(<CopilotoAccionesBloque bloque={BLOQUE} transporte={t} />);
    const c = montado.container;
    clic(porTexto(c, "button", "Pausar 2X1"));
    await microtareas();
    clic(porTexto(dialogo()!, "button", "Pausar promoción"));
    await microtareas();
    await microtareas();
    expect(c.querySelector("[role=alert]")?.textContent).toBe("Tu rol no puede editar promociones.");
    expect(porTexto<HTMLButtonElement>(c, "button", "Pausar 2X1").disabled).toBe(false);
  });

  it("sin accionesDeBloque en el transporte, o sin acciones para la tabla, no pinta nada", () => {
    montado = montar(<CopilotoAccionesBloque bloque={BLOQUE} transporte={transporteFalso().t} />);
    expect(montado.container.querySelector("[data-testid=copiloto-acciones-bloque]")).toBeNull();
    montado.unmount();
    montado = montar(<CopilotoAccionesBloque bloque={BLOQUE} transporte={transporteFalso({ accionesDeBloque: () => [] }).t} />);
    expect(montado.container.querySelector("[data-testid=copiloto-acciones-bloque]")).toBeNull();
  });
});
