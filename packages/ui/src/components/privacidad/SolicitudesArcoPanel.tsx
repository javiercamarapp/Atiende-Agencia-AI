// Panel de seguimiento de solicitudes de derechos ARCO (acceso, rectificación,
// cancelación, oposición). Presentacional: no hace fetch; la página (apps/web) le
// pasa los datos y las acciones. Primero los días que quedan, luego el estado de cada
// solicitud y las acciones que el staff puede tomar. No es asesoría legal.
import { useState } from "react";
import { CheckCircle2, ShieldCheck } from "../../iconos.ts";
import { Badge } from "../ui/badge.js";
import { Button } from "../ui/button.js";
import { Card, CardContent } from "../ui/card.js";
import { Input } from "../ui/input.js";
import { DataTable, type DataTableColumna } from "../DataTable.js";
import { EstadoVacio } from "../EstadoVacio.js";
import { PistaPlazo } from "../../plan/PistaPlazo";
import { useT } from "../../i18n/proveedor";
import { useFormatos } from "../../i18n/useFormatos";
import { datos } from "../../i18n/mensajes/datos.ts";

export type SolicitudArcoDerecho = "acceso" | "rectificacion" | "cancelacion" | "oposicion";
export type SolicitudArcoEstado = "pendiente_confirmacion" | "recibida" | "en_proceso" | "bloqueada" | "resuelta" | "rechazada" | "cancelada_titular" | "expirada";
export type SolicitudArcoAccion = "en_proceso" | "bloqueada" | "resuelta" | "rechazada";
export type SolicitudArcoPlazo = "en_plazo" | "por_vencer" | "vencida" | null;

export interface SolicitudArcoVista {
  readonly id: string;
  readonly folio: string;
  readonly telefono: string;
  readonly derecho: SolicitudArcoDerecho;
  readonly estado: SolicitudArcoEstado;
  readonly plazo: SolicitudArcoPlazo;
  readonly solicitadaEn: string;
  readonly respuestaVenceEn: string | null;
  readonly ejecucionVenceEn: string | null;
  readonly notaResolucion: string | null;
  /** Canal por el que llegó la solicitud (opcional: citas solo recibe WhatsApp). */
  readonly canal?: "whatsapp" | "voice";
  /** Con qué se verificó la identidad del titular. `llamada_identificador` = el identificador de
   * llamada puede falsearse: el staff debe verificar al titular por otra vía antes de responder. */
  readonly identidadVerificadaPor?: "whatsapp_numero" | "llamada_identificador";
}

export const SOLICITUD_ARCO_DERECHO_LABEL: Record<SolicitudArcoDerecho, string> = {
  acceso: "Acceso",
  rectificacion: "Rectificación",
  cancelacion: "Cancelación",
  oposicion: "Oposición",
};

export const SOLICITUD_ARCO_ESTADO_LABEL: Record<SolicitudArcoEstado, string> = {
  pendiente_confirmacion: "Esperando confirmación del titular",
  recibida: "Recibida",
  en_proceso: "En proceso",
  bloqueada: "Datos bloqueados",
  resuelta: "Resuelta",
  rechazada: "Rechazada",
  cancelada_titular: "Retirada por el titular",
  expirada: "Expirada sin confirmar",
};

/** Acciones que el staff puede tomar según el estado y el derecho (espeja la
 * función SQL `citas.update_data_rights_request_status`; el servidor siempre
 * revalida). */
export function accionesDisponibles(estado: SolicitudArcoEstado, derecho: SolicitudArcoDerecho): readonly SolicitudArcoAccion[] {
  if (estado === "recibida") return derecho === "cancelacion" ? ["en_proceso", "bloqueada", "resuelta", "rechazada"] : ["en_proceso", "resuelta", "rechazada"];
  if (estado === "en_proceso") return derecho === "cancelacion" ? ["bloqueada", "resuelta", "rechazada"] : ["resuelta", "rechazada"];
  if (estado === "bloqueada") return ["resuelta", "rechazada"];
  return [];
}

const DIA_MS = 86_400_000;

/** Fecha límite vigente: responder mientras está recibida; cumplir después. Cerrada o sin confirmar no tiene. */
function limite(s: SolicitudArcoVista): string | null {
  if (s.estado === "recibida") return s.respuestaVenceEn;
  return s.estado === "en_proceso" || s.estado === "bloqueada" ? s.ejecucionVenceEn : null;
}

/** Días de calendario que quedan (negativo = ya venció); una fecha ilegible no se adivina. */
function diasRestantes(iso: string, ahora: number): number | null {
  const dia = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DIA_MS;
  const vence = new Date(iso);
  return Number.isNaN(vence.getTime()) ? null : dia(vence) - dia(new Date(ahora));
}

/** El plazo que dice el servidor, salvo que la fecha ya haya pasado desde que se cargó la lista: «Venció» y su etiqueta nunca se contradicen. */
function plazoVigente(s: SolicitudArcoVista, ahora: number): SolicitudArcoPlazo {
  const iso = limite(s);
  return iso !== null && Date.parse(iso) < ahora ? "vencida" : s.plazo;
}

/** Lo vencido primero y luego lo que vence antes; lo que ya no tiene plazo queda al final, en el orden en que llegó. */
export function ordenarPorPlazo(solicitudes: readonly SolicitudArcoVista[]): readonly SolicitudArcoVista[] {
  const vence = (s: SolicitudArcoVista): number => {
    const ms = Date.parse(limite(s) ?? "");
    return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms;
  };
  return solicitudes
    .map((s, i) => ({ s, i, ms: vence(s) }))
    .sort((a, b) => (a.ms === b.ms ? a.i - b.i : a.ms < b.ms ? -1 : 1))
    .map((x) => x.s);
}

export interface SolicitudesArcoPanelProps {
  readonly solicitudes: readonly SolicitudArcoVista[];
  /** `false` cuando la migración todavía no está aplicada: nunca se muestra como una lista vacía real. */
  readonly disponible: boolean;
  readonly puedeGestionar: boolean;
  readonly respuestaDias: number;
  readonly ejecucionDias: number;
  /** Se invoca al confirmar una acción; la nota es obligatoria al rechazar. */
  readonly onCambiarEstado: (id: string, accion: SolicitudArcoAccion, nota: string | null) => Promise<void>;
  /** Texto del estado "no disponible" cuando el canal de entrada no es WhatsApp/llamada (p. ej. solicitudes que el staff registra a mano). */
  readonly mensajeNoDisponible?: string;
}

export function SolicitudesArcoPanel({ solicitudes, disponible, puedeGestionar, respuestaDias, ejecucionDias, onCambiarEstado, mensajeNoDisponible }: SolicitudesArcoPanelProps) {
  const t = useT(datos);
  const f = useFormatos();
  const [accionando, setAccionando] = useState<{ id: string; accion: SolicitudArcoAccion } | null>(null);
  const [nota, setNota] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [errorAccion, setErrorAccion] = useState<string | null>(null);

  if (!disponible) {
    return (
      <EstadoVacio
        icon={ShieldCheck}
        titulo={t("datos.arco.tituloNo")}
        mensaje={mensajeNoDisponible ?? t("datos.arco.mensajeNo")}
      />
    );
  }

  const ahora = Date.now();
  const filas = ordenarPorPlazo(solicitudes);
  // Un solo botón lleno: el primer paso de la solicitud más urgente.
  const urgente = filas.find((s) => accionesDisponibles(s.estado, s.derecho).length > 0)?.id;
  const abiertas = solicitudes.filter((s) => s.estado === "recibida" || s.estado === "en_proceso" || s.estado === "bloqueada");
  const porVencer = abiertas.filter((s) => plazoVigente(s, ahora) === "por_vencer").length;
  const vencidas = abiertas.filter((s) => plazoVigente(s, ahora) === "vencida").length;

  async function confirmar() {
    if (!accionando) return;
    if (accionando.accion === "rechazada" && nota.trim() === "") {
      setErrorAccion(t("datos.arco.faltaMotivo"));
      return;
    }
    setEnviando(true);
    setErrorAccion(null);
    try {
      await onCambiarEstado(accionando.id, accionando.accion, nota.trim() === "" ? null : nota.trim());
      setAccionando(null);
      setNota("");
    } catch (err) {
      setErrorAccion(err instanceof Error ? err.message : t("datos.arco.errorActualizar"));
    } finally {
      setEnviando(false);
    }
  }

  function celdaAcciones(s: SolicitudArcoVista) {
    const acciones = accionesDisponibles(s.estado, s.derecho);
    const editando = accionando?.id === s.id;
    return acciones.length === 0 ? (
      <span className="text-xs text-muted-foreground">—</span>
    ) : editando ? (
      <div className="flex flex-col gap-2 min-w-[220px]">
        <Input
          aria-label={accionando.accion === "rechazada" ? t("datos.arco.motivo") : t("datos.arco.nota")}
          placeholder={accionando.accion === "rechazada" ? t("datos.arco.motivoObligatorio") : t("datos.arco.nota")}
          value={nota}
          maxLength={1000}
          onChange={(e) => setNota(e.target.value)}
        />
        {errorAccion && (
          <span role="alert" className="text-xs text-destructive">
            {errorAccion}
          </span>
        )}
        <div className="flex gap-2">
          <Button type="button" size="sm" onClick={confirmar} disabled={enviando}>
            {enviando ? t("datos.guardando") : t("datos.arco.confirmar", { accion: t(`datos.arco.accion.${accionando.accion}`) })}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={enviando}
            onClick={() => {
              setAccionando(null);
              setNota("");
              setErrorAccion(null);
            }}
          >
            {t("datos.arco.cancelar")}
          </Button>
        </div>
      </div>
    ) : (
      <div className="flex flex-wrap gap-1.5 max-md:justify-end">
        {acciones.map((accion, i) => (
          <Button
            key={accion}
            type="button"
            size="sm"
            className="max-md:h-11"
            variant={i === 0 && s.id === urgente && accionando === null ? "default" : "outline"}
            onClick={() => {
              setAccionando({ id: s.id, accion });
              setNota("");
              setErrorAccion(null);
            }}
          >
            {t(`datos.arco.accion.${accion}`)}
          </Button>
        ))}
      </div>
    );
  }

  function celdaPlazo(s: SolicitudArcoVista) {
    const iso = limite(s);
    const plazo = plazoVigente(s, ahora);
    const dias = iso === null ? null : diasRestantes(iso, ahora);
    if (iso === null || dias === null) return <span className="text-xs text-muted-foreground">{t("datos.arco.sinPlazo")}</span>;
    const texto = dias < 0 ? t("datos.arco.vencio", { count: -dias }) : dias === 0 ? t(Date.parse(iso) < ahora ? "datos.arco.vencioHoy" : "datos.arco.hoy") : t("datos.arco.faltan", { count: dias });
    return (
      <div className="flex w-40 max-w-full flex-col gap-1 lg:w-52">
        <PistaPlazo inicio={s.solicitadaEn} vence={iso} ahora={ahora} texto={texto} />
        {plazo === "por_vencer" ? (
          <Badge variant="warning" className="w-fit">
            {t("datos.arco.plazo.por_vencer")}
          </Badge>
        ) : null}
        <span className="text-xs text-muted-foreground">{t(s.estado === "recibida" ? "datos.arco.responder" : "datos.arco.cumplir", { fecha: f.fecha(iso) })}</span>
      </div>
    );
  }

  const columnas: DataTableColumna<SolicitudArcoVista>[] = [
    { id: "plazo", encabezado: t("datos.arco.col.plazo"), principal: true, celda: celdaPlazo },
    { id: "folio", encabezado: t("datos.arco.col.folio"), celda: (s) => <span className="font-mono text-xs">{s.folio}</span> },
    { id: "derecho", encabezado: t("datos.arco.col.derecho"), celda: (s) => <span className="text-xs">{t(`datos.arco.derecho.${s.derecho}`)}</span> },
    {
      id: "titular",
      encabezado: t("datos.arco.col.titular"),
      celda: (s) => (
        <div className="flex flex-col gap-1 text-xs text-muted-foreground max-md:items-end">
          <span>{s.telefono}</span>
          {s.identidadVerificadaPor === "llamada_identificador" && (
            <Badge variant="secondary" className="w-fit text-xs" title={t("datos.arco.identidadAyuda")}>
              {t("datos.arco.identidad")}
            </Badge>
          )}
        </div>
      ),
    },
    {
      id: "estado",
      encabezado: t("datos.arco.col.estado"),
      celda: (s) => (
        <div className="flex flex-col gap-1 max-md:items-end">
          <span className="text-xs">{t(`datos.arco.estado.${s.estado}`)}</span>
          {s.notaResolucion && <span className="text-xs text-muted-foreground">{s.notaResolucion}</span>}
        </div>
      ),
    },
    ...(puedeGestionar ? [{ id: "acciones", encabezado: t("datos.arco.col.acciones"), celda: celdaAcciones }] : []),
  ];

  return (
    <div className="flex flex-col gap-4">
      {solicitudes.length === 0 ? (
        <EstadoVacio icon={CheckCircle2} titulo={t("datos.arco.vacioTitulo")} mensaje={t("datos.arco.vacio")} />
      ) : (
        <>
          <p className="muted sm">{t("datos.arco.resumen", { abiertas: abiertas.length, porVencer, vencidas, respuesta: respuestaDias, ejecucion: ejecucionDias })}</p>
          <Card className="overflow-hidden">
            <CardContent className="p-0">
              <DataTable columnas={columnas} filas={filas} obtenerId={(s) => s.id} etiqueta={t("datos.arco.tabla")} paginacion={false} />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
