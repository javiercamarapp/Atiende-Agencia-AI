// API simulada del enlace de seguimiento (migracion 220). La lectura publica no lleva sesion y cada codigo ficticio cuenta un momento del pedido.
import type { Ruta } from "../tipos.ts";
import { errorApi } from "./operacion-comun.ts";

const EQUIPO = "/v1/restaurantes/:id/admin/mapas/pedidos/:orderId/seguimiento";
const GESTION = ["owner", "admin", "staff"] as const;
const enMinutos = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
export const codigoDePrueba = (momento: "recibido" | "preparando" | "camino" | "singps" | "retraso" | "problema" | "demo" | "otra"): string => momento.padEnd(32, "0");
export const CODIGO_NUEVO = codigoDePrueba("camino");

function publico(momento: string) {
  const enCamino = !["recibido", "preparando", "problema"].includes(momento);
  return {
    restaurante: "Restaurante de prueba",
    sucursalNombre: "Centro",
    paso: momento === "recibido" ? "recibido" : momento === "preparando" ? "preparando" : "en_camino",
    conProblema: momento === "problema",
    recibidoAt: enMinutos(-34),
    salioAt: enCamino || momento === "problema" ? enMinutos(-9) : null,
    llegadaEstimadaAt: momento === "retraso" ? enMinutos(-6) : momento === "singps" || momento === "recibido" ? null : enMinutos(12),
    venceAt: enMinutos(300),
    sucursal: { lat: 20.9671, lng: -89.6237 },
    destino: { lat: 20.9815, lng: -89.6071, aproximado: false },
    otraEntrega: momento === "otra",
    repartidor: enCamino ? { nombre: "Ramón", ubicacion: ["singps", "otra"].includes(momento) ? null : { lat: 20.9742, lng: -89.6155, rumbo: 40, recordedAt: enMinutos(-0.2), antiguedadS: 12 } } : null,
    demostracion: momento === "demo",
  };
}

export const rutasSeguimiento: readonly Ruta[] = [
  { metodo: "POST", patron: "/v1/seguimiento", publica: true, manejador: (p) => {
      const momento = String((p.cuerpo as { codigo?: unknown } | null)?.codigo ?? "").replace(/0+$/, "");
      if (!["recibido", "preparando", "camino", "singps", "retraso", "problema", "demo", "otra"].includes(momento)) return errorApi(404, "not_found", "Este enlace de seguimiento no está disponible.");
      return publico(momento);
    } },
  { metodo: "GET", patron: EQUIPO, roles: GESTION, manejador: (p) => {
      const n = p.estado.obtener<number[]>("seguimiento.vigentes", () => []).length;
      return { disponible: true, vigentes: n, venceAt: n > 0 ? enMinutos(360) : null };
    } },
  { metodo: "POST", patron: EQUIPO, roles: GESTION, manejador: (p) => {
      const vigentes = p.estado.obtener<number[]>("seguimiento.vigentes", () => []);
      vigentes.push(1);
      return { codigo: CODIGO_NUEVO, venceAt: enMinutos(360), vigentes: vigentes.length };
    } },
  { metodo: "DELETE", patron: EQUIPO, roles: GESTION, manejador: (p) => {
      const vigentes = p.estado.obtener<number[]>("seguimiento.vigentes", () => []);
      return { revocados: vigentes.splice(0).length };
    } },
];
