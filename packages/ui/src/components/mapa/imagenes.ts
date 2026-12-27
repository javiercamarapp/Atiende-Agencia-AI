// Imágenes del mapa (apps/web/public/mapa): la moto en 36 rumbos con 0, 1, 2 o 3 bolsas a la vista, el local, la casa y la bolsa. Si no
// bajan, la moto se dibuja aquí con los colores de Atiende y los lugares conservan su marcador: el mapa nunca espera a una imagen.
export const RUTA_IMAGENES = "/mapa";
/** Hoja de 6 x 6 celdas de 160 px; celda i = i * 10 grados, en sentido horario desde el norte. */
export const HOJA = { columnas: 6, celda: 160 } as const;
export type NombreLugar = "local" | "casa" | "bolsa";
type Color = (token: string, alfa?: number) => string;

export interface ImagenLugar {
  readonly imagen: ImageBitmap | HTMLImageElement;
  readonly lado: number;
  /** Punto de contacto con el piso, de 0 a 1. */
  readonly ancla: readonly [number, number];
}

function bajar(url: string): Promise<HTMLImageElement> {
  return new Promise((si, no) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => si(img);
    img.onerror = () => no(new Error(url));
    img.src = url;
  });
}

/** Moto de respaldo vista desde arriba, ya girada en los 36 rumbos. */
function hojaDeRespaldo(color: Color): string | null {
  const { columnas, celda } = HOJA;
  const c = document.createElement("canvas");
  c.width = c.height = columnas * celda;
  const g = c.getContext("2d");
  if (!g) return null;
  const caja = (x: number, y: number, w: number, h: number, r: number, relleno: string) => {
    g.fillStyle = relleno;
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.fill();
  };
  for (let i = 0; i < 36; i++) {
    g.save();
    g.translate((i % columnas) * celda + celda / 2, Math.floor(i / columnas) * celda + celda / 2);
    // La sombra cae siempre hacia el mismo lado: se dibuja antes de girar.
    g.save();
    g.translate(4, 7);
    g.rotate((i * 10 * Math.PI) / 180);
    g.filter = "blur(4px)";
    caja(-15, -46, 30, 92, 14, color("--foreground", 0.28));
    g.restore();
    g.rotate((i * 10 * Math.PI) / 180);
    caja(-5, -52, 10, 26, 5, color("--foreground"));
    caja(-5, 28, 10, 24, 5, color("--foreground"));
    caja(-22, -31, 44, 6, 3, color("--foreground-2"));
    caja(-11, -42, 22, 74, 11, color("--action"));
    caja(-7, -47, 14, 12, 5, color("--card"));
    caja(-18, -18, 36, 24, 12, color("--marino"));
    caja(-19, 9, 38, 36, 7, color("--card"));
    caja(-16, 12, 32, 30, 5, color("--action"));
    g.fillStyle = color("--card");
    g.beginPath();
    g.arc(0, -8, 11.5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = color("--foreground");
    g.beginPath();
    g.arc(0, -8, 11.5, Math.PI * 1.18, Math.PI * 1.82);
    g.fill();
    g.restore();
  }
  return c.toDataURL("image/png");
}

let respaldo: string | null | undefined;
const hojas = new Map<number, Promise<string | null>>();
/** Dirección de la hoja de la moto con `bolsas` a la vista (3 = tres o más). */
export function hojaMoto(bolsas: number, color: Color): Promise<string | null> {
  const n = Math.max(0, Math.min(3, Math.floor(bolsas)));
  let p = hojas.get(n);
  if (!p) {
    const url = `${RUTA_IMAGENES}/moto-${n}.webp`;
    p = bajar(url).then(
      (img) => (img.naturalWidth === HOJA.columnas * HOJA.celda ? url : (respaldo ??= hojaDeRespaldo(color))),
      () => (respaldo ??= hojaDeRespaldo(color)),
    );
    hojas.set(n, p);
  }
  return p;
}

const CENTRO: readonly [number, number] = [0.5, 0.5];
/** Ancla de un lugar en imagenes.json, en fracciones; acepta píxeles o fracciones. */
export function anclaDe(ficha: unknown, nombre: NombreLugar, lado: number): readonly [number, number] {
  const buscar = (o: unknown): unknown => {
    if (!o || typeof o !== "object") return undefined;
    const r = o as Record<string, unknown>;
    const propia = r[nombre] ?? r[`${nombre}.webp`];
    if (propia) return propia;
    for (const v of Object.values(r)) {
      const h = v && typeof v === "object" ? buscar(v) : undefined;
      if (h) return h;
    }
    return undefined;
  };
  const a = (buscar(ficha) as { ancla?: unknown } | undefined)?.ancla;
  const xy = Array.isArray(a) ? a : a && typeof a === "object" ? [(a as { x?: unknown }).x, (a as { y?: unknown }).y] : [];
  const [x, y] = xy.map(Number);
  if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) return CENTRO;
  return x > 1 || y > 1 ? [x / lado, y / lado] : [x, y];
}

let lugares: Promise<ReadonlyMap<NombreLugar, ImagenLugar>> | null = null;
export function imagenesDeLugar(): Promise<ReadonlyMap<NombreLugar, ImagenLugar>> {
  lugares ??= (async () => {
    const ficha: unknown = await fetch(`${RUTA_IMAGENES}/imagenes.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const r = new Map<NombreLugar, ImagenLugar>();
    if (!ficha) return r;
    await Promise.all(
      (["local", "casa", "bolsa"] as const).map(async (n) => {
        const img = await bajar(`${RUTA_IMAGENES}/${n}.webp`).catch(() => null);
        if (img && img.naturalWidth > 0) r.set(n, { imagen: img, lado: img.naturalWidth, ancla: anclaDe(ficha, n, img.naturalWidth) });
      }),
    );
    return r;
  })();
  return lugares;
}
