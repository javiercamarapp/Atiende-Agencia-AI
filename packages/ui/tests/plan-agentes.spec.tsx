// @vitest-environment jsdom
// Piezas del plan que usan los agentes y ajustes: arco de espera, semana de guardias, escena de avance y vista del mensaje.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ArcoEspera, parteEspera } from "../src/plan/ArcoEspera";

import { VistaMensaje } from "../src/plan/VistaMensaje";
import { EscenaAvance } from "../src/plan/EscenaAvance";
import { SemanaGuardias, partesDelDia, type TramoGuardia } from "../src/plan/SemanaGuardias";

const tramo = (x: Partial<TramoGuardia>): TramoGuardia => ({ id: "a", dia: 0, desde: 1080, hasta: 1500, tipo: "turno", titulo: "Lucía Xool", aria: "Lunes, Cena", ...x });
const DIAS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"].map((largo) => ({ largo, corto: largo.slice(0, 3), letra: largo[0]! }));
const TEXTOS = { dia: "Día", horas: "Horas", quien: "Quién", ahora: "Ahora", nadie: "Sin cubrir" };

describe("SemanaGuardias", () => {
  it("lo que pasa de la medianoche sigue en el día siguiente, y el domingo pasa al lunes", () => {
    expect(partesDelDia([tramo({})], 0).map((p) => [p.desde, p.hasta, p.viene, p.sigue])).toEqual([[1080, 1440, false, true]]);
    expect(partesDelDia([tramo({})], 1).map((p) => [p.desde, p.hasta, p.viene, p.sigue])).toEqual([[0, 60, true, false]]);
    expect(partesDelDia([tramo({ dia: 6 })], 0)).toHaveLength(1);
  });
  it("dos turnos a la misma hora van en filas distintas", () => {
    expect(partesDelDia([tramo({ hasta: 1300 }), tramo({ id: "b", hasta: 1200 })], 0).map((p) => p.fila)).toEqual([0, 1]);
  });
  it("sin edición no hay botones en el dibujo y la tabla dice lo mismo", () => {
    const html = renderToStaticMarkup(<SemanaGuardias dias={DIAS} tramos={[tramo({}), tramo({ id: "h", dia: 6, tipo: "descubierto", titulo: "Sin cubrir" })]} ahora={null} aria="La semana" hora={(m) => `${m}`} textos={TEXTOS} />);
    expect(html).not.toContain("<button type=\"button\" aria-label");
    expect(html).toContain("<td>Lucía Xool</td>");
    expect(html).toContain("<td>Sin cubrir</td>");
    expect(html).not.toContain("guardia-ahora");
  });
});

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

describe("EscenaAvance", () => {
  it("enseña una capa por paso hecho, en su orden, y al abrir ninguna se anima", () => {
    const html = renderToStaticMarkup(<EscenaAvance hechas={["entregas", "menu"]} />);
    expect([...html.matchAll(/data-capa="(\w+)"/g)].map((m) => m[1])).toEqual(["menu", "entregas"]);
    expect(html).not.toContain("animate-");
    expect(html).toContain('aria-hidden="true"');
  });
  it("mientras se lee sale solo la base", () => {
    expect(renderToStaticMarkup(<EscenaAvance hechas={null} />)).not.toContain("data-capa");
  });
});

describe("VistaMensaje", () => {
  it("pinta el texto tal cual y, vacío, no inventa un mensaje", () => {
    expect(renderToStaticMarkup(<VistaMensaje aria="x" nombre="Mari" texto="Buenas, ¿qué le sirvo?" />)).toContain("Buenas, ¿qué le sirvo?");
    const vacio = renderToStaticMarkup(<VistaMensaje aria="x" nombre="Mari" texto="  " sinTexto="Sin saludo propio" />);
    expect(vacio).not.toContain("vista-mensaje-texto");
    expect(vacio).toContain("Sin saludo propio");
  });
});
