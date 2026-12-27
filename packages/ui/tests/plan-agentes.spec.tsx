// @vitest-environment jsdom
// Piezas del plan que usan los agentes y ajustes: arco de espera, semana de guardias, escena de avance y vista del mensaje.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ArcoEspera, parteEspera } from "../src/plan/ArcoEspera";

describe("ArcoEspera", () => {
  it("se llena con los minutos y nunca pasa de la vuelta completa", () => {
    expect(parteEspera(5, 10)).toBe(0.5);
    expect(parteEspera(90, 10)).toBe(1);
  });
  it("sin minutos o sin tope no hay arco: solo el ícono", () => {
    expect(parteEspera(null, 10)).toBeNull();
    expect(parteEspera(3, null)).toBeNull();
    const html = renderToStaticMarkup(<ArcoEspera minutos={null} tope={10} nivel={2} icono={<b>i</b>} />);
    expect(html).not.toContain("arco-lleno");
    expect(html).toContain("<b>i</b>");
  });
  it("el color sale del nivel que manda el servidor, no de los minutos", () => {
    expect(renderToStaticMarkup(<ArcoEspera minutos={1} tope={10} nivel={2} icono={null} />)).toContain("stroke-destructive");
  });
});
