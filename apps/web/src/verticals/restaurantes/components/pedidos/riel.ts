// Paradas de un pedido para `RielPedido` (puro: con test). Las usan el detalle de Pedidos y el recorrido de En vivo. Solo horas que llegaron del
// servidor: una parada que ya pasó sin hora guardada se dice «sin hora», y la estimada nunca se pinta como cumplida.
import { traductorActivo } from "@atiende/ui";
import type { HitoPedido } from "@atiende/ui";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import { textoMinutos } from "../../lib/semaforo.ts";

const t = traductorActivo(restaurantesComun);

export interface TiemposPedido {
  readonly status: string;
  readonly canal?: string | null;
  readonly createdAt: string;
  readonly listoAt?: string | null;
  readonly salioAt?: string | null;
  readonly deliveredAt?: string | null;
  readonly estimatedDeliveryAt?: string | null;
  readonly horaRecogida?: string | null;
}

const TERMINADO = ["entregado", "completado"];
/** Aquí el pedido dejó de avanzar. */
const DETENIDO = ["cancelado", "problema", "no_recogido"];

export function hitosDePedido(p: TiemposPedido, hora: (iso: string) => string, etiquetaEstado: (estado: string) => string): readonly HitoPedido[] {
  const recoger = p.canal === "recoger";
  const terminado = TERMINADO.includes(p.status) || Boolean(p.deliveredAt);
  const detenido = DETENIDO.includes(p.status) && !p.deliveredAt;
  const salio = !recoger && (Boolean(p.salioAt) || p.status === "en_camino" || terminado);
  const listo = Boolean(p.listoAt) || p.status === "listo_para_recoger" || p.status === "no_recogido" || salio || terminado;
  const paradas = [
    { id: "recibido", iso: p.createdAt, hecho: true },
    { id: "listo", iso: p.listoAt, hecho: listo },
    ...(recoger ? [] : [{ id: "salio", iso: p.salioAt, hecho: salio } as const]),
    { id: recoger ? "recogido" : "entregado", iso: p.deliveredAt, hecho: terminado },
  ] as const;

  const hitos: HitoPedido[] = [];
  let previa: string | null | undefined = null;
  for (const x of paradas) {
    if (!x.hecho) {
      if (detenido) break;
      const ultima = x.id === "entregado" || x.id === "recogido";
      const estimada = ultima ? (recoger ? p.horaRecogida : p.estimatedDeliveryAt) : null;
      const clave = ultima ? (recoger ? "recoge" : "entrega") : x.id;
      hitos.push({ id: x.id, etiqueta: t(`restaurantes.riel.${clave}`), hora: estimada ? hora(estimada) : null, ...(estimada ? { iso: estimada } : {}), estado: estimada ? "estimado" : "falta" });
      continue;
    }
    const min = previa && x.iso ? Math.floor((Date.parse(x.iso) - Date.parse(previa)) / 60_000) : NaN;
    hitos.push({
      id: x.id,
      etiqueta: t(`restaurantes.riel.${x.id}`),
      hora: x.iso ? hora(x.iso) : null,
      ...(x.iso ? { iso: x.iso } : {}),
      estado: "hecho",
      ...(min >= 1 ? { desdeAnterior: t("restaurantes.riel.despues", { tiempo: textoMinutos(min) }) } : {}),
    });
    previa = x.iso;
  }
  if (detenido) hitos.push({ id: "detenido", etiqueta: etiquetaEstado(p.status), hora: null, estado: "detenido" });
  return hitos;
}
