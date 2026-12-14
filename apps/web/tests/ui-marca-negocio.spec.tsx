// @vitest-environment jsdom
//
// Marca del negocio en la barra superior (113): logo https si existe; si falta, no es https o no carga, monograma con la inicial (nunca una
// imagen inventada ni un src arbitrario).
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { MarcaNegocio, inicialDe } from "@atiende/ui";
import { renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let r: RenderedComponent | undefined;
afterEach(() => {
  r?.unmount();
  r = undefined;
});

describe("MarcaNegocio", () => {
  it("inicial: primera letra o digito, en mayuscula; «·» sin letras", () => {
    expect(inicialDe("  ¡sandrito's")).toBe("S");
    expect(inicialDe("ñandú")).toBe("Ñ");
    expect(inicialDe("--")).toBe("·");
  });

  it("con logo https pinta la imagen; si falla al cargar cae al monograma", () => {
    r = renderComponent(<MarcaNegocio nombre="Centro" logoUrl="https://cdn.test/logo.png" />);
    const img = r.container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("https://cdn.test/logo.png");
    act(() => {
      img.dispatchEvent(new Event("error"));
    });
    expect(r.container.querySelector("img")).toBeNull();
    expect(r.container.querySelector('[data-testid="marca-monograma"]')!.textContent).toBe("C");
  });

  it("sin logo o con un src que no es https: monograma y nombre", () => {
    r = renderComponent(<MarcaNegocio nombre="Norte" logoUrl="javascript:alert(1)" />);
    expect(r.container.querySelector("img")).toBeNull();
    expect(r.container.textContent).toBe("NNorte");
  });
});
