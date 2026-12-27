// Enlace de seguimiento para el cliente (migracion 220). El codigo son 192 bits al azar en base64url (32 caracteres) y solo existe en el enlace: a la base
// llega su huella SHA-256. Quien puede crear, ver o revocar, y que se ve por el enlace, lo decide la base; aqui se arma la respuesta publica campo por
// campo (lista cerrada) para que un dato nuevo de la base nunca salga solo.
import { createHash, randomBytes } from "node:crypto";
import { destinoDemo, posicionDemo } from "./demostracion.ts";
import type { SeguimientoCrudo, SeguimientoPublico } from "./tipos.ts";

const CODIGO_RE = /^[A-Za-z0-9_-]{32}$/;

export function nuevoCodigoSeguimiento(): string {
  return randomBytes(24).toString("base64url");
}

export function esCodigoSeguimiento(v: unknown): v is string {
  return typeof v === "string" && CODIGO_RE.test(v);
}

export function huellaSeguimiento(codigo: string): string {
  return createHash("sha256").update(`seguimiento:${codigo}`).digest("hex");
}

export function presentarSeguimiento(c: SeguimientoCrudo, ahoraMs: number): SeguimientoPublico {
  const enCamino = c.paso === "en_camino" && !c.conProblema;
  // Falla cerrada: si la base no dijo expresamente que no hay otra entrega, la posicion no sale (y en la demostracion tampoco se calcula).
  const callada = c.otraEntrega !== false;
  const base: SeguimientoPublico = {
    restaurante: c.restaurante,
    sucursalNombre: c.sucursalNombre && c.sucursalNombre !== c.restaurante ? c.sucursalNombre : null,
    paso: c.paso,
    conProblema: c.conProblema,
    recibidoAt: c.recibidoAt,
    salioAt: c.salioAt,
    llegadaEstimadaAt: c.llegadaEstimadaAt,
    venceAt: c.venceAt,
    sucursal: c.sucursal ? { lat: c.sucursal.lat, lng: c.sucursal.lng } : null,
    destino: c.destino ? { lat: c.destino.lat, lng: c.destino.lng, aproximado: c.destino.aproximado } : null,
    otraEntrega: enCamino && callada,
    repartidor:
      enCamino && c.repartidor
        ? {
            nombre: c.repartidor.nombre,
            ubicacion: !callada && c.repartidor.ubicacion
              ? { lat: c.repartidor.ubicacion.lat, lng: c.repartidor.ubicacion.lng, rumbo: c.repartidor.ubicacion.rumbo, recordedAt: c.repartidor.ubicacion.recordedAt, antiguedadS: c.repartidor.ubicacion.antiguedadS }
              : null,
          }
        : null,
    demostracion: false,
  };
  // Cuenta marcada como demo y sin posicion real: la misma moto calculada que se ve en el panel.
  if (c.interno.esDemo !== true || !enCamino || base.repartidor?.ubicacion || !base.sucursal) return base;
  if (callada) return { ...base, demostracion: true };
  const destino = base.destino ?? { ...destinoDemo(base.sucursal, c.interno.orderId), aproximado: false };
  const p = posicionDemo(c.interno.orderId, base.sucursal, destino, ahoraMs);
  return {
    ...base,
    salioAt: new Date(p.salioMs).toISOString(),
    llegadaEstimadaAt: new Date(p.llegaMs).toISOString(),
    destino,
    repartidor: { nombre: base.repartidor?.nombre ?? null, ubicacion: { lat: p.lat, lng: p.lng, rumbo: p.rumbo, recordedAt: new Date(ahoraMs).toISOString(), antiguedadS: 0 } },
    demostracion: true,
  };
}
