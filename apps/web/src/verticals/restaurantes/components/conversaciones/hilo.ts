// Cómo se ordena un hilo para leerse: separador por día, mensajes seguidos de la misma voz juntos y lo que pasó (pidió persona, quién la tomó) en su
// lugar por hora. Puro: con test. No inventa horas: un hito sin hora no se dibuja y un mensaje sin hora queda donde llegó.
import type { DetalleWire } from "../../lib/conversaciones-client.ts";
import { diaDePedido } from "../pedidos/formato.ts";

export type MensajeHilo = DetalleWire["mensajes"][number];
export type Voz = "cliente" | "agente" | "persona";
export interface HitoHilo {
  readonly tipo: "agente_pide" | "equipo_pide" | "tomada";
  readonly en: string;
  readonly nombre: string | null;
}
export type BloqueHilo =
  | { readonly tipo: "dia"; readonly dia: string }
  | { readonly tipo: "hito"; readonly hito: HitoHilo }
  | { readonly tipo: "mensajes"; readonly voz: Voz; readonly rol: MensajeHilo["rol"]; readonly autor: string | null; readonly mensajes: readonly { readonly i: number; readonly m: MensajeHilo }[] };

export function vozDe(rol: MensajeHilo["rol"]): Voz {
  return rol === "cliente" ? "cliente" : rol === "humano" || rol === "humano_app" ? "persona" : "agente";
}

/** Lo que pasó con la toma. El personal que atiende desde la app de WhatsApp Business no «pide» ni «toma» nada en el panel. */
export function hitosDe(h: DetalleWire["handoff"]): readonly HitoHilo[] {
  if (!h || h.motivo === "personal_app") return [];
  const hitos: HitoHilo[] = [];
  if (h.solicitadaEn && (h.solicitadoPor === "agente" || !h.tomadaEn)) hitos.push({ tipo: h.solicitadoPor === "agente" ? "agente_pide" : "equipo_pide", en: h.solicitadaEn, nombre: null });
  if (h.tomadaEn) hitos.push({ tipo: "tomada", en: h.tomadaEn, nombre: h.tomadaPorNombre });
  return hitos;
}

export function armarHilo(mensajes: readonly MensajeHilo[], hitos: readonly HitoHilo[]): readonly BloqueHilo[] {
  const salida: BloqueHilo[] = [];
  const pendientes = [...hitos].sort((a, b) => a.en.localeCompare(b.en));
  let dia: string | null = null;
  const abrirDia = (iso: string) => {
    const d = diaDePedido(iso);
    if (d === dia) return;
    dia = d;
    salida.push({ tipo: "dia", dia: d });
  };
  const ponerHito = (hito: HitoHilo) => {
    abrirDia(hito.en);
    salida.push({ tipo: "hito", hito });
  };
  mensajes.forEach((m, i) => {
    if (m.creadoEn) {
      while (pendientes[0] && new Date(pendientes[0].en) <= new Date(m.creadoEn)) ponerHito(pendientes.shift()!);
      abrirDia(m.creadoEn);
    }
    const ultimo = salida[salida.length - 1];
    const autor = m.autor ?? null;
    if (ultimo?.tipo === "mensajes" && ultimo.rol === m.rol && ultimo.autor === autor) salida[salida.length - 1] = { ...ultimo, mensajes: [...ultimo.mensajes, { i, m }] };
    else salida.push({ tipo: "mensajes", voz: vozDe(m.rol), rol: m.rol, autor, mensajes: [{ i, m }] });
  });
  for (const h of pendientes) ponerHito(h);
  return salida;
}
