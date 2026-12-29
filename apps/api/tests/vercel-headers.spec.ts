// Contrato de `vercel.json::headers` (cabeceras de la SPA estática). Solo lee el
// archivo: no despliega nada.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

interface Regla {
  readonly source: string;
  readonly headers: readonly { readonly key: string; readonly value: string }[];
}
const config = JSON.parse(readFileSync(resolve(__dirname, "../../../vercel.json"), "utf8")) as { headers?: Regla[]; redirects?: unknown; rewrites?: unknown };
const reglas = config.headers ?? [];
// Reglas globales (todas las rutas); sin excepciones por ruta.
const reglasGlobales = reglas.filter((r) => r.source === "/(.*)");
const todas = new Map(reglasGlobales.flatMap((r) => r.headers.map((h) => [h.key.toLowerCase(), h.value] as const)));

describe("vercel.json headers", () => {
  it("las de seguridad aplican a TODAS las rutas: las reglas por ruta son la cache de /assets y el enlace privado /seguir, y no tocan ninguna de ellas", () => {
    expect(reglasGlobales.length).toBeGreaterThan(0);
    const porRuta = reglas.filter((r) => r.source !== "/(.*)");
    expect(porRuta).toEqual([
      { source: "/assets/(.*)", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
      // Enlace de seguimiento de una persona: ni se guarda en cache ni lo indexa un buscador.
      { source: "/seguir/(.*)", headers: [{ key: "Cache-Control", value: "no-store" }, { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }] },
    ]);
    expect(todas.has("cache-control")).toBe(false); // nunca en la regla global: index.html y /menu-pdf deben revalidarse
  });

  it("cache inmutable y comodin van JUNTOS: un /assets que ya no existe da 404, nunca index.html guardado un anio como si fuera el chunk", () => {
    const rewrites = (config as { rewrites: { source: string; destination: string }[] }).rewrites;
    const cae = (ruta: string) => rewrites.filter((r) => /[(]/.test(r.source)).find((r) => new RegExp(`^${r.source}$`).test(ruta))?.destination;
    expect(cae("/assets/Pedidos-aB3dE5.js")).toBeUndefined();
    for (const pantalla of ["/", "/restaurantes/x/pedidos", "/assets-del-negocio", "/login"]) expect(cae(pantalla), pantalla).toBe("/index.html");
    expect(rewrites.at(-1)!.source).toBe("/((?!assets/).*)");
  });

  it("el microfono y la ubicacion son self en la regla global (una SPA no relee la cabecera al navegar): nunca *, y lo demas sigue denegado", () => {
    const valor = todas.get("permissions-policy")!;
    expect(valor).toBe("camera=(), microphone=(self), geolocation=(self), payment=(), usb=()");
    expect(valor).not.toContain("*");
    for (const d of ["camera=()", "payment=()", "usb=()"]) expect(valor).toContain(d);
  });

  it("geolocation es self (el repartidor comparte su ubicacion; autorizado el 27-dic-2026): nunca * ni otro origen", () => {
    expect(todas.get("permissions-policy")).toMatch(/(^|, )geolocation=\(self\)(,|$)/);
  });

  it("/pedir/* (tienda eliminada) redirige (permanent:true, Vercel responde 308) a la raiz y ya no se reescribe a la API", () => {
    const cfg = config as { redirects?: { source: string; destination: string; permanent?: boolean }[]; rewrites?: { source: string; destination: string }[] };
    expect(cfg.redirects).toEqual([{ source: "/pedir/:path*", destination: "/", permanent: true }]);
    expect((cfg.rewrites ?? []).filter((r) => r.source.startsWith("/pedir"))).toEqual([]);
  });

  it("HSTS, nosniff, anti-framing, Referrer-Policy, Permissions-Policy y COOP van enforcing", () => {
    expect(todas.get("strict-transport-security")).toMatch(/max-age=\d{8,}/);
    expect(todas.get("x-content-type-options")).toBe("nosniff");
    expect(todas.get("x-frame-options")).toBe("DENY");
    expect(todas.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(todas.get("permissions-policy")).toContain("camera=()");
    // La ventana de Meta que conecta WhatsApp necesita avisar al panel que terminó.
    expect(todas.get("cross-origin-opener-policy")).toBe("same-origin-allow-popups");
  });

  it("la CSP de la SPA se aplica de verdad (no solo avisa)", () => {
    // 28-dic-2026: 49 pantallas de dueño, repartidor y superadmin, mapas incluidos, cargan con esta politica y sin nada bloqueado.
    expect(todas.has("content-security-policy")).toBe(true);
    expect(todas.has("content-security-policy-report-only")).toBe(false);
  });

  it("la CSP cubre las fuentes reales de la SPA y no abre eval ni scripts inline", () => {
    const csp = todas.get("content-security-policy") ?? "";
    const directiva = (n: string) => csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(`${n} `)) ?? "";
    // connect.facebook.net: SDK de Meta del alta de WhatsApp (whatsapp-embedded-signup.ts), el unico script de terceros.
    expect(directiva("script-src")).toBe("script-src 'self' https://connect.facebook.net");
    expect(csp).not.toMatch(/unsafe-eval|unsafe-inline.*script-src/);
    expect(directiva("style-src")).toContain("https://fonts.googleapis.com");
    expect(directiva("font-src")).toContain("https://fonts.gstatic.com");
    expect(directiva("connect-src")).toContain("https://*.supabase.co");
    expect(directiva("connect-src")).toContain("wss://*.supabase.co");
    // Mapas (rediseño 14-dic): estilos y teselas de OpenFreeMap y satelite de EOX (CC-BY); el worker de maplibre se sirve del mismo origen.
    expect(directiva("connect-src")).toContain("https://tiles.openfreemap.org");
    expect(directiva("connect-src")).toContain("https://tiles.maps.eox.at");
    // Llamada de prueba del agente de voz: el navegador abre el WebSocket de Gemini Live (packages/voice-core/src/gemini-live-provider.ts).
    expect(directiva("connect-src")).toContain("wss://generativelanguage.googleapis.com");
    expect(directiva("connect-src")).toContain("https://graph.facebook.com");
    expect(directiva("frame-src")).toContain("https://www.facebook.com");
    expect(directiva("worker-src")).toBe("worker-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
  });
});

describe("la SPA no necesita blob: ni scripts en linea para activar la CSP", () => {
  const web = resolve(__dirname, "../../web");
  it("el worklet del microfono es un archivo del mismo origen", () => {
    const codigo = readFileSync(resolve(web, "src/lib/voz/entorno-navegador.ts"), "utf8");
    expect(codigo).not.toMatch(/createObjectURL|new Blob/);
    const ruta = /RUTA_WORKLET = `\$\{import\.meta\.env\.BASE_URL\}([^`]+)`/.exec(codigo)?.[1];
    expect(ruta).toBeDefined();
    expect(readFileSync(resolve(web, "public", ruta!), "utf8")).toContain('registerProcessor("captura-pcm"');
  });

  it("index.html no trae scripts en linea ni manejadores on*", () => {
    const html = readFileSync(resolve(web, "index.html"), "utf8").replace(/<!--[\s\S]*?-->/g, "");
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/);
    expect(html).not.toMatch(/\son[a-z]+=/);
  });
});
