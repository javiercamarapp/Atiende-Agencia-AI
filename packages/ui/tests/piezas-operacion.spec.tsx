// Piezas de las pantallas de operación: lugar de la foto cuando falta, bolsa sobre el riel en la última parada real, moto con su carga y comanda de papel.
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ComandaPapel, FotoPlatillo, iconoDePlatillo, LogoNegocio, MotoCarga, RielPedido, type HitoPedido } from "../src/index.ts";

const hito = (id: string, estado: HitoPedido["estado"]): HitoPedido => ({ id, etiqueta: id, hora: null, estado });

describe("FotoPlatillo sin foto", () => {
  it("el nombre manda sobre la categoría; sin coincidencia va la inicial", () => {
    expect(iconoDePlatillo("Limonada", "Desayunos")).toBe(iconoDePlatillo("Refresco"));
    expect(iconoDePlatillo("Victoria", "Cervezas")).toBe(iconoDePlatillo("Cerveza clara"));
    expect(iconoDePlatillo("Gringa", "Especialidades")).toBeNull();
    // «te» es la bebida, no una parte de otra palabra.
    expect(iconoDePlatillo("Taquitos de suadero")).toBeNull();
    expect(html(<FotoPlatillo src={null} nombre="Gringa" />)).toContain("<b>G</b>");
    expect(html(<FotoPlatillo src="/a.webp" nombre="Gringa" tamano={56} />)).toContain('data-con-foto=""');
  });
});

describe("RielPedido con bolsa", () => {
  const donde = (hitos: HitoPedido[]) => [...html(<RielPedido bolsa aria="x" hitos={hitos} />).split("<li").slice(1)].findIndex((li) => li.includes("riel-bolsa"));
  it("va en la última parada que de verdad pasó; detenido o sin pedirla, no sale", () => {
    expect(donde([hito("recibido", "hecho"), hito("listo", "falta"), hito("salio", "falta"), hito("entregado", "estimado")])).toBe(0);
    expect(donde([hito("recibido", "hecho"), hito("listo", "hecho"), hito("salio", "hecho"), hito("entregado", "estimado")])).toBe(2);
    expect(donde([hito("recibido", "hecho"), hito("detenido", "detenido")])).toBe(-1);
    expect(html(<RielPedido aria="x" hitos={[hito("recibido", "hecho")]} />)).not.toContain("riel-bolsa");
  });
});

describe("moto, comanda y logo", () => {
  it("la moto enseña de 0 a 3 bolsas (3 = tres o más)", () => {
    for (const [n, v] of [[0, 0], [2, 2], [6, 3], [-1, 0]] as const) expect(html(<MotoCarga bolsas={n} />)).toContain(`data-bolsas="${v}"`);
  });
  it("la comanda lleva el tiempo con su palabra, no solo color", () => {
    const h = html(<ComandaPapel titulo="#146" tiempo="48 min" tiempoNota="Atrasado" tono="tarde" renglones={[{ cantidad: "2", texto: "Tacos al pastor", nota: "maíz" }]} />);
    for (const x of ["#146", "48 min", "Atrasado", "Tacos al pastor", "maíz", 'data-tono="tarde"']) expect(h).toContain(x);
  });
  it("logo solo https; si no, la inicial", () => {
    expect(html(<LogoNegocio nombre="Centro" logoUrl="https://cdn.test/a.png" tamano={44} />)).toContain("<img");
    expect(html(<LogoNegocio nombre="Centro" logoUrl="javascript:alert(1)" />)).toContain(">C</b>");
  });
});
