// El hilo con tres voces: el cliente en blanco, el agente en azul claro con el símbolo de Atiende y la persona del equipo en azul lleno con sus iniciales.
import { useMemo, useRef } from "react";
import { UserRound } from "@atiende/ui/iconos";
import { AtiendeMark, cn, useT } from "@atiende/ui";
import { restaurantesConversaciones } from "@atiende/ui/i18n/restaurantes/conversaciones";
import type { DetalleWire } from "../../lib/conversaciones-client.ts";
import { iniciales } from "../../lib/iniciales.ts";
import { horaEsMx } from "../../../../lib/formato-fecha.ts";
import { diaDePedido, tituloDia } from "../pedidos/formato.ts";
import { armarHilo, hitosDe, type BloqueHilo, type HitoHilo, type Voz } from "./hilo.ts";

const GLOBO: Readonly<Record<Voz, string>> = { cliente: "msg a", agente: "msg self-end bg-primary-soft text-foreground", persona: "msg u" };
const MS_DIA = 86_400_000;

function hora(iso: string): string {
  return Number.isNaN(new Date(iso).getTime()) ? "" : horaEsMx(iso);
}

function CaraVoz({ voz, autor }: { readonly voz: Voz; readonly autor: string | null }) {
  if (voz === "agente")
    return (
      <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-primary-soft [&_svg]:h-3 [&_svg]:w-auto">
        <AtiendeMark />
      </span>
    );
  return (
    <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
      {autor ? iniciales(autor) : <UserRound className="size-4" />}
    </span>
  );
}

export function Hilo({ detalle }: { readonly detalle: DetalleWire }) {
  const t = useT(restaurantesConversaciones);
  const bloques = useMemo(() => armarHilo(detalle.mensajes, hitosDe(detalle.handoff)), [detalle]);
  /** Lo que ya estaba al abrir no se anima: solo lo que llega después. */
  const alAbrir = useRef(detalle.mensajes.length);

  const autorDe = (b: Extract<BloqueHilo, { tipo: "mensajes" }>): string => {
    if (b.rol === "cliente") return t("restaurantes.conversaciones.autor.cliente");
    if (b.rol === "agente") return t("restaurantes.conversaciones.autor.agente");
    if (b.rol === "humano") return b.autor ?? t("restaurantes.conversaciones.autor.personaEquipo");
    return t(b.rol === "humano_app" ? "restaurantes.conversaciones.autor.personalApp" : "restaurantes.conversaciones.autor.herramienta");
  };
  const nombreDia = (dia: string): string => {
    const ahora = Date.now();
    if (dia === diaDePedido(new Date(ahora).toISOString())) return t("restaurantes.conversaciones.hoy");
    if (dia === diaDePedido(new Date(ahora - MS_DIA).toISOString())) return t("restaurantes.conversaciones.ayer");
    return tituloDia(dia);
  };
  const textoHito = (h: HitoHilo): string => {
    const p = { hora: hora(h.en) };
    if (h.tipo === "agente_pide") return t("restaurantes.conversaciones.hito.solicitadaAgente", p);
    if (h.tipo === "equipo_pide") return t("restaurantes.conversaciones.hito.solicitadaEquipo", p);
    return h.nombre ? t("restaurantes.conversaciones.hito.tomada", { ...p, nombre: h.nombre }) : t("restaurantes.conversaciones.hito.tomadaSinNombre", p);
  };

  return (
    <>
      {bloques.map((b, n) => {
        if (b.tipo === "dia")
          return (
            <p key={`d${n}`} className="m-0 self-center rounded-full bg-card px-3 py-1 text-xs text-muted-foreground" data-testid="hilo-dia">
              {nombreDia(b.dia)}
            </p>
          );
        if (b.tipo === "hito")
          return (
            <p key={`h${n}`} className="m-0 flex items-center gap-3 py-1 text-center text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border-strong after:h-px after:flex-1 after:bg-border-strong" data-testid="hilo-hito">
              {textoHito(b.hito)}
            </p>
          );
        const suya = b.voz !== "cliente";
        return (
          <div key={`m${b.mensajes[0]!.i}`} className={cn("flex min-w-0 items-end gap-2", suya && "justify-end")} data-testid="hilo-voz" data-voz={b.voz}>
            <div className={cn("flex min-w-0 flex-1 flex-col gap-1", suya && "items-end")}>
              <span className="px-1 text-xs text-muted-foreground">{autorDe(b)}</span>
              {b.mensajes.map(({ i, m }) => (
                <div key={i} className={cn(GLOBO[b.voz], "whitespace-pre-wrap break-words", i >= alAbrir.current && "motion-safe:animate-[sube_180ms_cubic-bezier(.2,.8,.2,1)_both]")}>
                  {m.texto}
                  {m.creadoEn ? <small>{hora(m.creadoEn)}</small> : null}
                </div>
              ))}
            </div>
            {suya ? <CaraVoz voz={b.voz} autor={b.autor} /> : null}
          </div>
        );
      })}
    </>
  );
}
