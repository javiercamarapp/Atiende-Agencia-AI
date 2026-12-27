import { describe, expect, it } from "vitest";
import { renglonDelPase } from "../../src/verticals/restaurantes/components/pedidos/PaseEnCurso.tsx";
import { numerosDeBarra, type EsperaPanel } from "../../src/verticals/restaurantes/lib/use-espera-panel.ts";
import type { PedidoVivo } from "../../src/verticals/restaurantes/mapas-client.ts";

const AHORA = Date.parse("2026-12-27T18:00:00Z");
const hace = (n: number) => new Date(AHORA - n * 60_000).toISOString();
const pedido = (mas: Partial<PedidoVivo>): PedidoVivo => ({ id: "a", numero: 1003, estado: "preparando", canal: "domicilio", cliente: "Lucía Xool", createdAt: hace(34), listoAt: null, salioAt: null, estimatedDeliveryAt: null, destino: null, repartidor: null, ...mas });
const renglon = (mas: Partial<PedidoVivo>, inicio: string | null | undefined = undefined) => {
  const p = pedido(mas);
  return renglonDelPase(p, new Map(inicio === undefined ? [["a", p.createdAt]] : inicio === null ? [] : [["a", inicio]]), AHORA);
};

describe("Pedidos en curso del Inicio", () => {
  it("lo transcurrido contra lo prometido, 65 a domicilio y 35 al recoger", () => {
    expect(renglon({})).toMatchObject({ fraccion: 34 / 65, tiempo: "34 de 65 min", tono: "normal", aviso: null, detalle: "Sin repartidor" });
    expect(renglon({ canal: "recoger" })).toMatchObject({ fraccion: 34 / 35, tiempo: "34 de 35 min", tono: "aviso", aviso: "Queda 1 min", detalle: "Recoger" });
    expect(renglon({}).aria).toBe("Pedido 1003, Lucía Xool, Preparando, 34 de 65 min, Sin repartidor");
  });

  it("pasado lo prometido va en rojo y dice cuánto", () => {
    expect(renglon({ createdAt: hace(70) })).toMatchObject({ tono: "peligro", aviso: "Va tarde, 5 min de más" });
  });

  it("en camino manda la salida, como en Pedidos y la Cola", () => {
    expect(renglon({ estado: "en_camino", createdAt: hace(60), salioAt: hace(9) })).toMatchObject({ tono: "normal", aviso: null });
    expect(renglon({ estado: "en_camino", createdAt: hace(80), salioAt: hace(9) })).toMatchObject({ tono: "aviso", aviso: "15 min de más" });
    expect(renglon({ estado: "en_camino", createdAt: hace(120), salioAt: hace(95) })).toMatchObject({ tono: "peligro", aviso: "Va tarde, 55 min de más" });
  });

  it("nuevo sin aceptar: la misma alarma de 3 y 5 minutos", () => {
    expect(renglon({ estado: "pending", createdAt: hace(2) })).toMatchObject({ tono: "normal", aviso: null });
    expect(renglon({ estado: "pending", createdAt: hace(6) })).toMatchObject({ tono: "peligro", aviso: "Sin aceptar" });
  });

  it("un programado cuenta desde que entró a cocina; si no se sabe, sale sin riel ni minutos", () => {
    expect(renglon({ createdAt: hace(900) }, hace(10))).toMatchObject({ tiempo: "10 de 65 min", tono: "normal" });
    expect(renglon({ createdAt: hace(900) }, null)).toMatchObject({ fraccion: null, tiempo: null, tono: "normal", aviso: null });
  });

  it("con problema o por aprobar espera a una persona, no al reloj", () => {
    expect(renglon({ estado: "problema" })).toMatchObject({ fraccion: null, tono: "peligro", aviso: "Hay que revisarlo" });
    expect(renglon({ estado: "por_aprobar" })).toMatchObject({ fraccion: null, tono: "aviso", aviso: "Falta tu aprobación" });
  });

  it("uno de hace días dice cuándo entró, no miles de minutos", () => {
    expect(renglon({ createdAt: hace(3 * 1440) })).toMatchObject({ tiempo: "Hace 3 días", aviso: "Va tarde" });
  });
});

describe("números de la barra del teléfono", () => {
  const cola = (pedidos: object[]) => ({ fase: "ok", datos: { pedidos }, recibidoAt: 0, fallo: false }) as unknown as EsperaPanel["cola"];
  const conv = (total: number, tarde: boolean) => ({ fase: "ok", datos: { total, tarde }, recibidoAt: 0, fallo: false }) as EsperaPanel["conversaciones"];

  it("cuenta lo que falta aceptar y lo que espera a una persona; rojo si algo ya pasó", () => {
    expect(numerosDeBarra({ cola: cola([{ estado: "pending", semaforo: "rojo" }, { estado: "pending", semaforo: "verde" }, { estado: "preparando", semaforo: "rojo" }]), conversaciones: conv(3, false) })).toEqual({
      pedidos: { n: 2, urgente: true },
      conversaciones: { n: 3, urgente: false },
    });
  });

  it("en cero, sin permiso o con error no hay número", () => {
    expect(numerosDeBarra({ cola: cola([]), conversaciones: { fase: "error", mensaje: "x" } })).toEqual({ pedidos: null, conversaciones: null });
    expect(numerosDeBarra({ cola: { fase: "no_disponible", motivo: null }, conversaciones: conv(0, false) })).toEqual({ pedidos: null, conversaciones: null });
  });
});
