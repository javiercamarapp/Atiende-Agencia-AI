// @vitest-environment jsdom
//
// PR-2 de diseno-ux: EstadoCargando (variantes), EstadoVacio/EstadoError
// (compactos), Callout y Skeleton. Regla de feedback 4.7: aviso persistente de
// negocio -> Callout; error que bloquea la pagina -> EstadoError; carga ->
// solo el logo (CargandoLogo), nunca un texto suelto "Cargando...".
import { afterEach, describe, expect, it, vi } from "vitest";
import { Callout, EstadoCargando, Skeleton } from "@atiende/ui";
import { click, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
});

function raiz(): HTMLElement {
  return rendered!.container.firstElementChild as HTMLElement;
}

// Diseno nuevo (el de todos): la carga pinta SOLO el logo (CargandoLogo); ni esqueletos, ni pulso, ni texto visible. La etiqueta
// queda para lectores de pantalla (aria-label + sr-only) y la region conserva su altura minima.
describe("EstadoCargando", () => {

  it("acepta etiqueta (el numero de lineas ya no dibuja nada)", () => {
    rendered = renderComponent(<EstadoCargando etiqueta="Cargando citas" lineas={5} />);
    expect(raiz().getAttribute("aria-label")).toBe("Cargando citas");
    expect(raiz().querySelectorAll(".ds-skeleton")).toHaveLength(0);
  });
});

describe("Skeleton", () => {
  it("ya no dibuja el barrido ni el pulso: hueco que conserva las medidas, oculto a lectores", () => {
    rendered = renderComponent(<Skeleton className="h-4 w-10" />);
    expect(raiz().className).not.toContain("ds-skeleton");
    expect(raiz().className).not.toContain("animate-pulse");
    expect(raiz().className).toContain("h-4");
    expect(raiz().getAttribute("aria-hidden")).toBe("true");
  });
});

describe("EstadoVacio y EstadoError", () => {
});

describe("Callout", () => {

  it("danger se anuncia como alert; los demas como status (no interrumpen)", () => {
    rendered = renderComponent(<Callout tone="danger">Fallo</Callout>);
    expect(raiz().getAttribute("role")).toBe("alert");
    for (const tone of ["info", "success", "warning", "neutral"] as const) {
      rendered.rerender(<Callout tone={tone}>x</Callout>);
      expect(raiz().getAttribute("role")).toBe("status");
    }
  });

  it("un role explicito del llamador gana", () => {
    rendered = renderComponent(
      <Callout tone="warning" role="alert">
        x
      </Callout>,
    );
    expect(raiz().getAttribute("role")).toBe("alert");
  });

  it("titulo, texto y accion se dibujan; la accion es clicable", () => {
    const onClick = vi.fn();
    rendered = renderComponent(
      <Callout tone="warning" titulo="Falta la constancia" accion={<button onClick={onClick}>Subir</button>}>
        Sin ella no se emite el CFDI.
      </Callout>,
    );
    expect(raiz().textContent).toContain("Falta la constancia");
    expect(raiz().textContent).toContain("Sin ella no se emite el CFDI.");
    click(rendered.container.querySelector("button")!);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("onDismiss muestra un boton con nombre accesible que cierra; sin handler no hay boton", () => {
    const onDismiss = vi.fn();
    rendered = renderComponent(<Callout onDismiss={onDismiss}>x</Callout>);
    const cerrar = rendered.container.querySelector<HTMLButtonElement>("button")!;
    expect(cerrar.getAttribute("aria-label")).toBe("Cerrar aviso");
    expect(cerrar.type).toBe("button");
    expect(cerrar.className).toContain("focus-visible:ring-2");
    click(cerrar);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    rendered.rerender(<Callout>x</Callout>);
    expect(rendered.container.querySelector("button")).toBeNull();
  });

  it("un icono propio reemplaza al del tono", () => {
    rendered = renderComponent(
      <Callout icon={<span data-testid="mi-icono">!</span>}>x</Callout>,
    );
    expect(rendered.container.querySelector('[data-testid="mi-icono"]')).not.toBeNull();
    expect(raiz().querySelector("svg")).toBeNull();
  });
});
