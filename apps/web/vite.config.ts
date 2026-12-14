import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";

const aqui = dirname(fileURLToPath(import.meta.url));

// R-37: el presupuesto de bundle (scripts/verify-bundle-budget) lee el manifiesto de Vite para calcular, por ruta, el JS
// que el navegador realmente descarga. Vite lo escribe en dist/.vite/manifest.json y `outputDirectory` (vercel.json) es
// dist, o sea que se publicaría como estático con el mapa de rutas fuente. Este plugin lo mueve a
// apps/web/bundle-manifest.json (gitignoreado) al cerrar el bundle, para que no quede dentro de lo que se sirve.
function manifiestoFueraDeDist(): Plugin {
  return {
    name: "manifiesto-fuera-de-dist",
    apply: "build",
    closeBundle: {
      order: "post",
      handler() {
        const origen = resolve(aqui, "dist/.vite/manifest.json");
        if (!existsSync(origen)) return;
        mkdirSync(aqui, { recursive: true });
        renameSync(origen, resolve(aqui, "bundle-manifest.json"));
        rmSync(resolve(aqui, "dist/.vite"), { recursive: true, force: true });
      },
    },
  };
}

// Diseno: el nuevo (ds3) es el de todos. Interruptor de emergencia de build (apagado por omision): VITE_DISENO_LEGADO=1 inyecta
// <meta name="atiende-diseno-legado"> ANTES de /theme-boot.js para que el script no ponga html[data-diseno="ds3"] desde el
// primer pintado; el mismo valor apaga DISENO_DS3 en el JS (@atiende/ui, lib/diseno.ts). Solo el valor exacto «1» cuenta.
export function interruptorDisenoLegado(valor: string | undefined): Plugin {
  const legado = (valor ?? "").trim() === "1";
  return {
    name: "interruptor-diseno-legado",
    transformIndexHtml: (html) =>
      legado ? html.replace('<script src="/theme-boot.js"></script>', '<meta name="atiende-diseno-legado" content="1" />\n    <script src="/theme-boot.js"></script>') : html,
  };
}

// Rediseño estilo Skipper (mapas): maplibre corre sus calculos en un worker. Se sirve desde el mismo origen en RUTA_MOTOR_MAPA
// (asi la CSP solo necesita worker-src 'self', sin blob:) y se toma del paquete instalado (misma version que la libreria, sin copia
// versionada en public/). En dev lo sirve un middleware; en build se emite como archivo estatico.
export const RUTA_MOTOR_MAPA = "/mapa/maplibre-gl-worker.mjs";
function motorDeMapa(): Plugin {
  const leer = () => readFileSync(createRequire(resolve(aqui, "../../packages/ui/package.json")).resolve("maplibre-gl/dist/maplibre-gl-worker.mjs"));
  return {
    name: "motor-de-mapa",
    configureServer(server) {
      server.middlewares.use(RUTA_MOTOR_MAPA, (_req, res) => {
        res.setHeader("Content-Type", "text/javascript; charset=utf-8");
        res.end(leer());
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: RUTA_MOTOR_MAPA.slice(1), source: leer() });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), manifiestoFueraDeDist(), motorDeMapa(), interruptorDisenoLegado(process.env.VITE_DISENO_LEGADO ?? loadEnv(mode, aqui, "VITE_").VITE_DISENO_LEGADO)],
  server: { port: 5173 },
  build: { manifest: true },
}));
