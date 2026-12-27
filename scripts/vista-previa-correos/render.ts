// Vista previa local de TODOS los correos: HTML y texto en una carpeta, con capturas a 600 y 390 px, en modo oscuro y con imagenes bloqueadas.
// No envia nada ni toca la red: las imagenes y la fuente se sirven desde apps/web/public y cualquier otra peticion se corta.
//   node --experimental-strip-types scripts/vista-previa-correos/render.ts [carpeta] [--solo-html]
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CORREOS } from "./correos.ts";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const salida = path.resolve(args.find((a) => !a.startsWith("--")) ?? mkdtempSync(path.join(tmpdir(), "atiende-correos-")));
const PUBLICO = path.join(RAIZ, "apps", "web", "public");
const ORIGEN = "https://app.useatiende.ai/";
mkdirSync(salida, { recursive: true });

for (const [id, c] of Object.entries(CORREOS)) {
  // Al abrir el archivo a mano se ven las imagenes de este repositorio, no las publicadas.
  writeFileSync(path.join(salida, `${id}.html`), c.html.replaceAll(`${ORIGEN}email/`, `file://${PUBLICO}/email/`).replaceAll(`${ORIGEN}iconos/`, `file://${PUBLICO}/iconos/`).replaceAll(`${ORIGEN}fonts/`, `file://${PUBLICO}/fonts/`));
  writeFileSync(path.join(salida, `${id}.txt`), `Asunto: ${c.asunto}\n\n${c.texto}\n`);
}

if (!args.includes("--solo-html")) {
  // Playwright es dependencia de apps/web, no de la raiz.
  const { chromium } = createRequire(path.join(RAIZ, "apps", "web", "package.json"))("@playwright/test") as typeof import("@playwright/test");
  const navegador = await chromium.launch();
  const variantes = [
    { nombre: "600", ancho: 700, oscuro: false, imagenes: true },
    { nombre: "390", ancho: 390, oscuro: false, imagenes: true },
    { nombre: "390-oscuro", ancho: 390, oscuro: true, imagenes: true },
    { nombre: "600-sin-imagenes", ancho: 700, oscuro: false, imagenes: false },
  ];
  try {
    for (const v of variantes) {
      const pagina = await navegador.newPage({ viewport: { width: v.ancho, height: 900 }, colorScheme: v.oscuro ? "dark" : "light" });
      await pagina.route("**/*", (ruta) => {
        const url = ruta.request().url();
        if (!url.startsWith(ORIGEN) || (!v.imagenes && ruta.request().resourceType() === "image")) return ruta.abort();
        return ruta.fulfill({ body: readFileSync(path.join(PUBLICO, new URL(url).pathname)), headers: { "access-control-allow-origin": "*" } });
      });
      for (const [id, c] of Object.entries(CORREOS)) {
        await pagina.setContent(c.html, { waitUntil: "load" });
        await pagina.evaluate("document.fonts.ready");
        const desborde = await pagina.evaluate<number>("document.documentElement.scrollWidth - window.innerWidth");
        if (desborde > 0) console.warn(`${id} (${v.nombre}): desborda ${desborde} px`);
        await pagina.screenshot({ path: path.join(salida, `${id}-${v.nombre}.png`), fullPage: true });
      }
      await pagina.close();
    }
  } finally {
    await navegador.close();
  }
}
console.log(`${Object.keys(CORREOS).length} correos en ${salida}`);
