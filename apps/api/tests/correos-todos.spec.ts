// Contrato de TODOS los correos de la plataforma (los de scripts/vista-previa-correos/correos.ts) y guarda de que no haya otro armado a mano.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CORREOS } from "../../../scripts/vista-previa-correos/correos.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

describe.each(Object.entries(CORREOS))("%s", (_id, c) => {
  it("pesa menos de 100 KB, sin data:, SVG, scripts ni formularios", () => {
    expect(Buffer.byteLength(c.html, "utf8")).toBeLessThan(100_000);
    expect(c.html).not.toMatch(/data:|<svg|\.svg|<script|<form|<iframe/i);
  });

  it("lleva texto plano con el mismo enlace del boton y sin HTML", () => {
    expect(c.texto.length).toBeGreaterThan(80);
    expect(c.texto).not.toMatch(/<\/?(p|strong|br|table|a)\b|&(amp|lt|nbsp);/);
    const href = c.html.match(/<a href="([^"]+)"/)?.[1];
    if (href) expect(c.texto).toContain(href.replace(/&amp;/g, "&"));
  });

  it("enlaces e imagenes por https; cada imagen con medidas, texto alternativo y archivo en el repositorio", () => {
    for (const [, u] of c.html.matchAll(/(?:href|src)="([^"]+)"/g)) expect(u).toMatch(/^https:\/\//);
    const imagenes = [...c.html.matchAll(/<img [^>]+>/g)].map((m) => m[0]);
    // El logotipo de atiende, salvo al cliente final: ahí firma el restaurante (su logo, o su nombre sin imagen). Y la portada, en todos.
    expect(c.html.match(/\/email\/portada-[a-z]+\.jpg"/g)).toHaveLength(1);
    for (const enlace of ["/privacidad", "/terminos"]) for (const cuerpo of [c.html, c.texto]) expect(cuerpo).toContain(`https://app.useatiende.ai${enlace}`);
    const encabezado = _id.includes("-pedido") ? (_id.includes("con-logo") ? 1 : 0) : 1;
    expect(imagenes).toHaveLength(encabezado + 1);
    for (const i of imagenes) {
      expect(i).toMatch(/width="\d+" height="\d+" alt="[^"]*"/);
      const archivo = i.match(/app\.useatiende\.ai\/((?:email|iconos)\/[^"]+)"/)![1]!;
      const ruta = path.join(REPO, "apps", "web", "public", archivo);
      expect(existsSync(ruta), archivo).toBe(true);
      expect(statSync(ruta).size).toBeLessThan(120_000);
    }
  });

  it("al cliente final de «usted»; a quien usa el panel, de «tú»", () => {
    if (_id.includes("-pedido")) expect(c.texto).not.toMatch(/\b(tu|tus|recibes|dejaste|escribe)\b/i);
    else expect(c.texto).not.toMatch(/\b(usted|revise|elija|recibe este|administra este|su (prueba|plan|cuenta|panel))\b|(?:ábra|revíse|márque|tóme)l[ao]\b/i);
  });

  it("un solo boton, preheader util y asunto sin datos personales", () => {
    expect((c.html.match(/class="boton-a"/g) ?? []).length).toBeLessThanOrEqual(1);
    expect(c.html).toMatch(/mso-hide:all[^>]*>[^&<]{15,}/);
    expect(c.asunto.length).toBeGreaterThan(5);
    expect(c.asunto).not.toMatch(/@|\d{7,}|Ana|Calle|token/i);
  });
});

it("todo envio por Resend usa las plantillas: ningun archivo de apps/api arma HTML de correo a mano", () => {
  const ts = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? ts(path.join(d, e.name)) : e.name.endsWith(".ts") ? [path.join(d, e.name)] : []));
  const envian = ts(path.join(REPO, "apps", "api", "src")).filter((f) => readFileSync(f, "utf8").includes("api.resend.com/emails"));
  expect(envian.length).toBeGreaterThan(0);
  for (const f of envian) {
    const fuente = readFileSync(f, "utf8");
    expect(fuente, f).toContain("@atiende/core-email");
    expect(fuente, f).not.toMatch(/<table|<p[ >]|<a href/);
  }
});
