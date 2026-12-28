import { describe, expect, it } from "vitest";
import { componerCorreo, correoEnlaceAcceso, correoEnlaceRegistro, correoResumenPlataforma, describirDispositivo, logoParaCorreo, renderCorreo, renderCorreoTexto, textoVigencia } from "../src/index.ts";

const base = { portada: "aviso" as const, titulo: "Título", preheader: "Avance", parrafosHtml: ["Hola"], piePorQueLlego: "Porque sí." };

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

describe("marca del restaurante, ticket y barras", () => {
  it("con logo usable lo pone junto al nombre; un SVG, http o basura deja solo el nombre", () => {
    const con = renderCorreo({ ...base, marca: { nombre: "Tacos <Ana>", logoUrl: "https://cdn.ejemplo.mx/logo.png" } });
    expect(con).toContain(`src="https://cdn.ejemplo.mx/logo.png"`);
    expect(con).toContain("Tacos &lt;Ana&gt;");
    expect(con).not.toContain("atiende-logo.png");
    for (const malo of ["https://cdn.ejemplo.mx/logo.svg", "http://cdn.ejemplo.mx/logo.png", `x" onerror="a()`, "", null]) {
      expect(logoParaCorreo(malo)).toBeNull();
      expect(renderCorreo({ ...base, marca: { nombre: "Tacos", logoUrl: malo } })).not.toMatch(/<img [^>]*src="(?!https:\/\/app\.useatiende\.ai\/email\/portada-)/);
    }
  });

  it("el ticket escapa los nombres, muestra el total en 24 px y sale igual en texto", () => {
    const s = { ...base, ticket: { renglones: [{ cantidad: 2, nombre: "<b>Taco</b>", importe: "$56.00" }], total: { etiqueta: "Total", valor: "$56.00" } } };
    expect(renderCorreo(s)).toContain("&lt;b&gt;Taco&lt;/b&gt;");
    expect(renderCorreo(s)).toMatch(/font-size:24px[^>]*>\$56\.00/);
    expect(renderCorreoTexto(s)).toContain("2 × <b>Taco</b>: $56.00\nTotal: $56.00");
  });

  it("una barra sin peso no se pinta y el valor queda escrito", () => {
    const html = renderCorreo({ ...base, barras: { titulo: "Por sucursal", filas: [{ etiqueta: "Norte", valor: "$0", peso: 0 }, { etiqueta: "Centro", valor: "$10", peso: 1 }] } });
    expect(html).toContain("Norte");
    expect(html.match(/height="12" bgcolor/g)).toHaveLength(1);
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
