// «Pedidos en curso» del Inicio como el pase de la cocina: cada pedido es una línea de tiempo, lo que lleva contra lo prometido. El color lo decide
// `semaforoPedido`, la misma regla de Pedidos y de la Cola.
import { Bike, CookingPot, Hourglass } from "lucide-react";
import { CircleAlert, ClipboardList, ShoppingBag } from "@atiende/ui/iconos";
import { traductorActivo, useEntradaUnica, useT } from "@atiende/ui";
import { restaurantesResumen } from "@atiende/ui/i18n/restaurantes/resumen";
import { RielTiempo, type RielTiempoProps, type TonoRiel } from "@atiende/ui/plan/RielTiempo";
import type { CanalPedidoOperacion, EstadoPanel, Semaforo } from "@atiende/domain-restaurantes/operacion";
import { etiquetaEstado } from "../../lib/en-vivo-presentacion.ts";
import { MINUTOS_PROMETIDOS, minutosDesde, semaforoPedido, textoMinutos } from "../../lib/semaforo.ts";
import type { PedidoVivo } from "../../mapas-client.ts";
import { haceTexto } from "./formato.ts";

const tr = traductorActivo(restaurantesResumen);
const TONO: Readonly<Record<Semaforo, TonoRiel>> = { verde: "normal", amarillo: "aviso", rojo: "peligro" };
/** Más allá de esto «780 de 65 min» ya no se lee: se dice hace cuánto entró. */
const MAX_MINUTOS_CONTRA = 600;

/** Desde cuándo cuenta cada pedido (ISO); `null` = no se sabe (un programado cuya entrada a cocina no llegó). */
export type IniciosDePedido = ReadonlyMap<string, string | null>;

export function renglonDelPase(p: PedidoVivo, inicios: IniciosDePedido, ahoraMs: number): Omit<RielTiempoProps, "to" | "animar" | "orden"> {
  const canal: CanalPedidoOperacion = p.canal === "recoger" ? "recoger" : "domicilio";
  const listo = p.estado === "listo_para_recoger" || (p.estado === "preparando" && p.listoAt !== null);
  const estado = listo && p.estado === "preparando" ? tr("restaurantes.resumen.pase.listoParaSalir") : etiquetaEstado(p.estado);
  const detalle = canal === "recoger" ? tr("restaurantes.resumen.canal.recoger") : (p.repartidor?.nombre ?? tr("restaurantes.resumen.pase.sinRepartidor"));
  const icono = p.estado === "problema" ? CircleAlert : p.estado === "por_aprobar" ? Hourglass : p.estado === "en_camino" ? Bike : listo ? ShoppingBag : p.estado === "pending" ? ClipboardList : CookingPot;
  const inicio = inicios.get(p.id) ?? null;
  const minutos = inicio === null ? null : minutosDesde(inicio, ahoraMs);
  const prometido = MINUTOS_PROMETIDOS[canal];
  const folio = `#${p.numero}`;
  const nombre = p.cliente ?? tr("restaurantes.resumen.pase.sinNombre");

  let fraccion: number | null = null;
  let tiempo: string | null = minutos === null ? null : haceTexto(minutos);
  let tono: TonoRiel = "normal";
  let aviso: string | null = null;
  if (p.estado === "problema" || p.estado === "por_aprobar") {
    // Detenido: no corre contra la hora prometida, espera a una persona.
    tono = p.estado === "problema" ? "peligro" : "aviso";
    aviso = tr(p.estado === "problema" ? "restaurantes.resumen.pase.revisar" : "restaurantes.resumen.pase.faltaAprobar");
  } else if (minutos !== null) {
    if (minutos <= MAX_MINUTOS_CONTRA) tiempo = tr("restaurantes.resumen.pase.tiempo", { n: minutos, prometido });
    fraccion = minutos / prometido;
    const semaforo = semaforoPedido(p.estado as EstadoPanel, canal, p.estado === "en_camino" && p.salioAt ? minutosDesde(p.salioAt, ahoraMs) : minutos);
    const deMas = minutos > prometido ? textoMinutos(minutos - prometido) : null;
    // El semáforo de «En camino» cuenta desde la salida: puede ir en verde aunque el pedido ya pasó lo prometido. Aquí la línea cruza la marca, así que se avisa.
    tono = semaforo === "verde" && deMas ? "aviso" : TONO[semaforo];
    if (minutos > MAX_MINUTOS_CONTRA) aviso = tono === "normal" ? null : tr("restaurantes.resumen.pase.vaTarde");
    else if (semaforo === "rojo") aviso = deMas ? tr("restaurantes.resumen.pase.tarde", { tiempo: deMas }) : tr("restaurantes.resumen.pase.sinAceptar");
    else if (tono === "aviso") aviso = deMas ? tr("restaurantes.resumen.pase.deMas", { tiempo: deMas }) : fraccion < 0.7 ? tr("restaurantes.resumen.pase.sinAceptar") : tr("restaurantes.resumen.pase.quedan", { count: prometido - minutos, tiempo: textoMinutos(prometido - minutos) });
  }
  const aria = [tr("restaurantes.resumen.pase.aria", { n: p.numero, cliente: nombre }), estado, tiempo, aviso, detalle].filter(Boolean).join(", ");
  return { folio, nombre, estado, icono, fraccion, tiempo, detalle, aviso, tono, aria };
}

export function PaseEnCurso({ pedidos, inicios, max, enlace }: { readonly pedidos: readonly PedidoVivo[]; readonly inicios: IniciosDePedido; readonly max: number; readonly enlace: (id: string) => string }) {
  const t = useT(restaurantesResumen);
  const { animar } = useEntradaUnica("inicio:pase");
  const ahoraMs = Date.now();
  return (
    <ul aria-label={t("restaurantes.resumen.enCurso")} className="m-0 list-none divide-y divide-border p-0">
      {pedidos.slice(0, max).map((p, i) => (
        <li key={p.id}>
          <RielTiempo {...renglonDelPase(p, inicios, ahoraMs)} to={enlace(p.id)} animar={animar} orden={i} />
        </li>
      ))}
    </ul>
  );
}
