import { describe, expect, it } from "vitest";
import { componerCorreo, correoEnlaceAcceso, correoEnlaceRegistro, correoResumenPlataforma, describirDispositivo, renderCorreo, renderCorreoTexto, textoVigencia } from "../src/index.ts";

const base = { titulo: "Título", preheader: "Avance", parrafosHtml: ["Hola"], piePorQueLlego: "Porque sí." };

describe("marco de los correos", () => {
  it("escapa titulo, preheader, etiqueta, filas, boton y pie", () => {
    const x = `<img src=x onerror="a()">`;
    const html = renderCorreo({ ...base, titulo: x, preheader: x, etiqueta: { texto: x, color: "#1D4ED8" }, tabla: { titulo: x, filas: [{ etiqueta: x, valor: x }] }, kpis: [{ etiqueta: x, valor: x }], boton: { texto: x, url: "https://app.useatiende.ai/a?b=1&c=2" }, enlaceVisible: true, piePorQueLlego: x });
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("https://app.useatiende.ai/a?b=1&amp;c=2");
  });

  it("un color de etiqueta fuera del catalogo no llega al estilo", () => {
    expect(renderCorreo({ ...base, etiqueta: { texto: "x", color: `red;"><script>` } })).not.toContain("<script>");
  });

  it("el boton solo acepta http(s)", () => {
    expect(() => renderCorreo({ ...base, boton: { texto: "x", url: "javascript:alert(1)" } })).toThrow();
  });

  it("el texto plano sale de la misma seccion, sin etiquetas y sin desescapar dos veces", () => {
    const t = renderCorreoTexto({ ...base, parrafosHtml: ["Hola <strong>Ana &amp;lt; B</strong><br>Adiós"], boton: { texto: "Entrar", url: "https://x.mx/?a=1&b=2" }, nota: "Nota" });
    expect(t).toContain("Hola Ana &lt; B\nAdiós");
    expect(t).toContain("Entrar:\nhttps://x.mx/?a=1&b=2");
    expect(t).toContain("Porque sí.");
  });

  it("el asunto queda en una linea y acotado", () => {
    const c = componerCorreo(`Hola\r\nBcc: otro@x.mx ${"a".repeat(400)}`, base);
    expect(c.asunto).not.toMatch(/[\r\n]/);
    expect(c.asunto.length).toBeLessThanOrEqual(200);
  });
});

describe("correos de cuenta", () => {
  const datos = { nombre: "atiende restaurantes", para: "ana@ejemplo.mx", url: "https://app.useatiende.ai/x?token=abc", solicitud: { fecha: new Date("2026-12-24T16:32:00Z") } };

  it("la vigencia escrita sale de los milisegundos del token", () => {
    expect([15, 1, 30, 60, 24 * 60, 7 * 24 * 60].map((m) => textoVigencia(m * 60_000))).toEqual(["15 minutos", "1 minuto", "30 minutos", "1 hora", "24 horas", "7 días"]);
    const c = correoEnlaceAcceso({ ...datos, vigenciaMs: 20 * 60_000 });
    expect(c.html).toContain("20 minutos");
    expect(c.texto).toContain("20 minutos");
    expect(c.html).toContain("10:32");
  });

  it("el User-Agent nunca entra tal cual: solo un vocabulario cerrado", () => {
    expect(describirDispositivo("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1")).toBe("Safari en iPhone");
    expect(describirDispositivo("Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36 Edg/140.0")).toBe("Edge en Windows");
    expect(describirDispositivo("Llame al 9990001111")).toBeNull();
    const c = correoEnlaceAcceso({ ...datos, vigenciaMs: 1, solicitud: { ...datos.solicitud, userAgent: "Llame al 9990001111" } });
    expect(c.html + c.texto).not.toContain("9990001111");
  });

  it("el nombre del negocio que escribio un tercero se escapa", () => {
    const c = correoEnlaceRegistro({ para: "a@b.mx", nombreNegocio: "<b>Tacos</b>", url: datos.url, vigenciaMs: 1_800_000 });
    expect(c.html).not.toContain("<b>Tacos");
    expect(c.texto).toContain("<b>Tacos</b>");
  });
});

describe("correos de plataforma y direcciones largas", () => {
  it("el resumen diario abre el parte diario y su asunto lleva la fecha legible", () => {
    const c = correoResumenPlataforma({ fecha: "2026-12-25", narrativa: "Todo en orden.", alertas: 0, kpis: [], filas: [] });
    expect(c.asunto).toContain("25 de diciembre de 2026");
    expect(c.html).toContain("/superadmin/parte-diario");
  });

  it("todo párrafo permite partir una dirección larga", () => {
    const html = renderCorreo({ ...base, parrafosHtml: ["una-direccion-larguisima@ejemplo.mx"] });
    const cuerpo = html.slice(html.indexOf("<body"));
    const parrafos = cuerpo.match(/<p class="t2" style="[^"]*"/g) ?? [];
    expect(parrafos.length).toBeGreaterThanOrEqual(3);
    for (const p of parrafos) expect(p).toContain("overflow-wrap:anywhere");
  });
});
