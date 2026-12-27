// Avisa a la plataforma de que una pantalla fallo en el navegador (POST /v1/errores-navegador, ver apps/api/src/routes/errores-navegador.ts).
// Sin datos personales: clase del error, mensaje sin direcciones ni texto citado y la ruta sin consulta ni ids. El servidor vuelve a depurar todo.
// Nunca lanza, nunca espera respuesta y manda a lo mas MAX_POR_PAGINA reportes distintos por carga de pagina.

const MAX_POR_PAGINA = 5;
const enviados = new Set<string>();

export type TipoFalla = "carga" | "pantalla";

function rutaLimpia(camino: string): string {
  return camino
    .split("/")
    .map((s) => (/^\d+$/.test(s) || /^[0-9a-f-]{32,}$/i.test(s) || s.length >= 32 || (/\d/.test(s) && s.length >= 16) ? ":id" : s))
    .join("/")
    .slice(0, 200);
}

function mensajeLimpio(mensaje: string): string {
  return mensaje
    .replace(/https?:\/\/[^\s"'<>]+/gi, (u) => {
      try {
        return new URL(u).pathname;
      } catch {
        return "";
      }
    })
    .replace(/"[^"]*"/g, '"…"')
    .slice(0, 300);
}

export function reportarErrorNavegador(tipo: TipoFalla, error: unknown): void {
  try {
    // La misma base que usa App.tsx.
    const base = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "http://localhost:8787";
    const e = error instanceof Error ? error : new Error(typeof error === "string" ? error : "Error sin detalle");
    const ruta = rutaLimpia(window.location.pathname);
    const reporte = { tipo, nombre: e.name, mensaje: mensajeLimpio(e.message), ruta };
    const clave = `${tipo}|${reporte.nombre}|${reporte.mensaje}|${ruta}`;
    if (enviados.has(clave) || enviados.size >= MAX_POR_PAGINA) return;
    enviados.add(clave);
    const url = `${base.replace(/\/$/, "")}/v1/errores-navegador`;
    // text/plain: es peticion simple, sin preflight, y sendBeacon sobrevive a la recarga que sigue a un chunk perdido.
    const cuerpo = new Blob([JSON.stringify(reporte)], { type: "text/plain" });
    if (typeof navigator.sendBeacon === "function" && navigator.sendBeacon(url, cuerpo)) return;
    void fetch(url, { method: "POST", body: cuerpo, keepalive: true, credentials: "omit" }).catch(() => undefined);
  } catch {
    // Reportar nunca debe empeorar la falla.
  }
}

/** `RutaBoundary` (@atiende/ui) atrapa la mayoria de los errores de pantalla y los publica con este evento. */
export const EVENTO_ERROR_PANTALLA = "atiende:error-pantalla";
export function instalarReporteDePantallas(destino: Window = window): () => void {
  const oir = (ev: Event) => reportarErrorNavegador("pantalla", (ev as CustomEvent<unknown>).detail);
  destino.addEventListener(EVENTO_ERROR_PANTALLA, oir);
  return () => destino.removeEventListener(EVENTO_ERROR_PANTALLA, oir);
}

/** Solo pruebas. */
export function olvidarReportes(): void {
  enviados.clear();
}
