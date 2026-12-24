// @vitest-environment jsdom
//
// PR-2 de diseno-ux (Atiende DS v2): Button con tamanos por token, `loading`,
// iconos y variantes limpias. Afirma comportamiento (clics, aria, bloqueo
// durante la carga), no snapshots.
import { afterEach, describe, expect, it, vi } from "vitest";
import { Plus } from "lucide-react";
import { Button, buttonVariants } from "@atiende/ui";
import { click, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
});

function boton(): HTMLButtonElement {
  const el = rendered!.container.querySelector("button");
  if (!el) throw new Error("sin <button>");
  return el;
}

describe("Button", () => {
  it("dispara onClick y es un <button> nativo alcanzable con Tab", () => {
    const onClick = vi.fn();
    rendered = renderComponent(<Button onClick={onClick}>Guardar</Button>);
    expect(boton().tagName).toBe("BUTTON");
    expect(boton().tabIndex).toBe(0);
    click(boton());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("un h-* pasado por className gana sobre el del tamano (las 32 sobreescrituras actuales siguen funcionando)", () => {
    rendered = renderComponent(<Button className="h-9">Compacto</Button>);
    expect(boton().className).toContain("h-9");
    expect(boton().className).not.toContain("h-[var(--control-md)]");
  });

  it("las variantes sin uso (hero, terracotta, gold) y el tamano xl ya no generan clases", () => {
    const html = [
      buttonVariants({ variant: "hero" as never }),
      buttonVariants({ variant: "terracotta" as never }),
      buttonVariants({ variant: "gold" as never }),
      buttonVariants({ size: "xl" as never }),
    ].join(" ");
    expect(html).not.toMatch(/terracotta|gold|gradient|glow|h-14/);
  });

  it("loading: logo de linea decorativo (sin spinner), aria-busy, bloqueado y un doble clic no duplica el envio", () => {
    const onClick = vi.fn();
    rendered = renderComponent(
      <Button loading onClick={onClick}>
        Guardando
      </Button>,
    );
    const b = boton();
    expect(b.disabled).toBe(true);
    expect(b.getAttribute("aria-busy")).toBe("true");
    expect(b.querySelector("svg.animate-spin")).toBeNull();
    expect(b.querySelector('[data-carga-tamano="linea"]')?.getAttribute("aria-hidden")).toBe("true");
    expect(b.textContent).toBe("Guardando");
    click(b);
    click(b);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("sin loading no hay aria-busy ni spinner, y al terminar la carga vuelve a responder", () => {
    const onClick = vi.fn();
    rendered = renderComponent(
      <Button loading onClick={onClick}>
        Enviar
      </Button>,
    );
    rendered.rerender(<Button onClick={onClick}>Enviar</Button>);
    expect(boton().hasAttribute("aria-busy")).toBe(false);
    expect(boton().querySelector("svg")).toBeNull();
    click(boton());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("loading reemplaza a iconLeft pero conserva iconRight; sin loading ambos se dibujan", () => {
    rendered = renderComponent(
      <Button iconLeft={<Plus data-testid="izq" />} iconRight={<Plus data-testid="der" />}>
        Nuevo
      </Button>,
    );
    expect(rendered.container.querySelector('[data-testid="izq"]')).not.toBeNull();
    expect(rendered.container.querySelector('[data-testid="der"]')).not.toBeNull();
    rendered.rerender(
      <Button loading iconLeft={<Plus data-testid="izq" />} iconRight={<Plus data-testid="der" />}>
        Nuevo
      </Button>,
    );
    expect(rendered.container.querySelector('[data-testid="izq"]')).toBeNull();
    expect(rendered.container.querySelector('[data-testid="der"]')).not.toBeNull();
  });

  it("disabled explicito bloquea el clic", () => {
    const onClick = vi.fn();
    rendered = renderComponent(
      <Button disabled onClick={onClick}>
        No
      </Button>,
    );
    click(boton());
    expect(onClick).not.toHaveBeenCalled();
  });
});
