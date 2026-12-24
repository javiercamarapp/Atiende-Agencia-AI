// @vitest-environment jsdom
//
// PR-2 de diseno-ux: Badge con tonos semanticos y StatusBadge (reemplaza los
// ~20 mapas *_BADGE con pares de colores crudos bg-green-100 text-green-800...).
import { afterEach, describe, expect, it } from "vitest";
import { StatusBadge, statusTone, type StatusTone } from "@atiende/ui";
import { renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
});

describe("Badge", () => {
});

describe("StatusBadge", () => {
  const ESPERADO: Record<StatusTone, [string, string]> = {
    neutral: ["bg-canvas", "text-muted-foreground"],
    info: ["bg-info-tint", "text-info"],
    success: ["bg-success-tint", "text-success"],
    warning: ["bg-warning-tint", "text-warning"],
    danger: ["bg-destructive-tint", "text-destructive"],
  };

  it("el tono por defecto es neutral", () => {
    rendered = renderComponent(<StatusBadge>Borrador</StatusBadge>);
    expect((rendered.container.firstElementChild as HTMLElement).dataset.tone).toBe("neutral");
  });

  it("acepta className y atributos del span", () => {
    rendered = renderComponent(
      <StatusBadge tone="warning" className="ml-2" title="Vence en 3 dias">
        Por vencer
      </StatusBadge>,
    );
    const el = rendered.container.firstElementChild as HTMLElement;
    expect(el.className).toContain("ml-2");
    expect(el.getAttribute("title")).toBe("Vence en 3 dias");
  });
});

describe("statusTone", () => {
  const TABLA = { pagado: "success", vencido: "danger", pendiente: "warning" } as const;
  it("devuelve el tono de la tabla de la vertical", () => {
    expect(statusTone(TABLA, "pagado")).toBe("success");
    expect(statusTone(TABLA, "vencido")).toBe("danger");
  });
  it("un estado desconocido, nulo o indefinido cae a neutral (o al fallback) sin lanzar", () => {
    expect(statusTone(TABLA, "inventado" as never)).toBe("neutral");
    expect(statusTone(TABLA, null)).toBe("neutral");
    expect(statusTone(TABLA, undefined, "info")).toBe("info");
  });
});
