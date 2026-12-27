// Iconos del mapa dibujados en canvas (sin archivos ni dependencias), a doble densidad, con los colores de los tokens de Atiende
// (colorDeToken). Mismo lenguaje que los mapas de Skipper (src/ui/mapa/iconos.ts): marcador redondo con sombra suave y glifo blanco
// por tipo de punto (sucursal, pedido, repartidor, cliente) y la flecha de sentido de la ruta. Se registran tras cada cambio de estilo.
import type { Map as MapaML } from "maplibre-gl";
import type { ImagenLugar, NombreLugar } from "./imagenes.ts";

type G = CanvasRenderingContext2D;
type Color = (token: string, alfa?: number) => string;

function lienzo(w: number): G | null {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = w;
  return c.getContext("2d");
}

function marcador(color: Color, fondo: string, glifo: (g: G) => void): ImageData | null {
  const W = 64;
  const g = lienzo(W);
  if (!g) return null;
  g.translate(W / 2, W / 2 - 2);
  g.shadowColor = color("--foreground", 0.32);
  g.shadowBlur = 7;
  g.shadowOffsetY = 2;
  g.beginPath();
  g.arc(0, 0, 22, 0, Math.PI * 2);
  g.fillStyle = color("--card");
  g.fill();
  g.shadowColor = "transparent";
  g.beginPath();
  g.arc(0, 0, 18.5, 0, Math.PI * 2);
  g.fillStyle = fondo;
  g.fill();
  g.strokeStyle = color("--card");
  g.fillStyle = color("--card");
  g.lineCap = "round";
  g.lineJoin = "round";
  glifo(g);
  return g.getImageData(0, 0, W, W);
}

/** Tienda (sucursal). */
const tienda = (g: G) => {
  g.lineWidth = 2.4;
  g.beginPath();
  g.moveTo(-10, -3);
  g.lineTo(-8, -10);
  g.lineTo(8, -10);
  g.lineTo(10, -3);
  g.closePath();
  g.fill();
  g.beginPath();
  g.moveTo(-8, -1);
  g.lineTo(-8, 10);
  g.lineTo(8, 10);
  g.lineTo(8, -1);
  g.stroke();
  g.fillRect(-2.6, 3, 5.2, 7);
};
/** Bolsa (pedido). */
const bolsa = (g: G) => {
  g.lineWidth = 2.4;
  g.beginPath();
  g.moveTo(-9, -4);
  g.lineTo(9, -4);
  g.lineTo(8, 10);
  g.lineTo(-8, 10);
  g.closePath();
  g.stroke();
  g.beginPath();
  g.arc(0, -4, 5, Math.PI, 0);
  g.stroke();
};
/** Moto vista de lado (repartidor). */
const moto = (g: G) => {
  g.lineWidth = 2.4;
  g.beginPath();
  g.arc(-7, 5, 4, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.arc(8, 5, 4, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.moveTo(-7, 5);
  g.lineTo(-1, -2);
  g.lineTo(6, -2);
  g.lineTo(8, 5);
  g.moveTo(3, -2);
  g.lineTo(1, -8);
  g.lineTo(5, -8);
  g.stroke();
};
/** Persona (cliente). */
const persona = (g: G) => {
  g.beginPath();
  g.arc(0, -4, 4.5, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.arc(0, 10, 9, Math.PI, 0);
  g.fill();
};

function flecha(color: Color): ImageData | null {
  const W = 28;
  const g = lienzo(W);
  if (!g) return null;
  g.translate(W / 2, W / 2);
  g.strokeStyle = color("--card");
  g.lineWidth = 3.6;
  g.lineCap = "round";
  g.lineJoin = "round";
  g.beginPath();
  g.moveTo(-3.5, -6.5);
  g.lineTo(3.5, 0);
  g.lineTo(-3.5, 6.5);
  g.stroke();
  return g.getImageData(0, 0, W, W);
}

/** Registra en el mapa los iconos que falten (se llama al montar las capas propias, tambien despues de cada cambio de estilo). */
export function registrarIconos(map: MapaML, color: Color): void {
  const fabricas: Record<string, () => ImageData | null> = {
    "at-ico-sucursal": () => marcador(color, color("--marino"), tienda),
    "at-ico-pedido": () => marcador(color, color("--action"), bolsa),
    "at-ico-repartidor": () => marcador(color, color("--primary-ink"), moto),
    "at-ico-cliente": () => marcador(color, color("--chart-3"), persona),
    "at-flecha": () => flecha(color),
  };
  for (const [id, hacer] of Object.entries(fabricas)) {
    if (map.hasImage(id)) continue;
    const img = hacer();
    if (img) map.addImage(id, img, { pixelRatio: 2 });
  }
}

/** Lado con el que se guarda cada lugar (px reales) y con el que se dibuja a tamaño 1 (px de pantalla). */
const LADO = 128;
export const LADO_LUGAR = LADO / 2;

/** Local, casa y bolsa con su imagen. Se reducen en dos pasos: de 320 a 40 px de golpe se verían dentados. */
export function registrarLugares(map: MapaML, lugares: ReadonlyMap<NombreLugar, ImagenLugar>): void {
  for (const [nombre, l] of lugares) {
    const id = `at-lugar-${nombre}`;
    if (map.hasImage(id)) continue;
    const g = lienzo(LADO);
    if (!g) continue;
    g.imageSmoothingQuality = "high";
    g.drawImage(l.imagen, 0, 0, LADO, LADO);
    map.addImage(id, g.getImageData(0, 0, LADO, LADO), { pixelRatio: 2 });
  }
}
