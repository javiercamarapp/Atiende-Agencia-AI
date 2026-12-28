// Panel de agentes (SA-L-08) y bitacora de corridas (SA-L-07). Backend real: apps/api/src/routes/superadmin-agentes.ts
// (ver docs/SUPERADMIN_AGENTES.md). Cada control llama a un endpoint real:
//   * la tabla de agentes sale de GET /superadmin/agentes (catalogo core.agent_definition + corridas + gasto);
//   * la palanca de cada fila es PUT /superadmin/interruptores (core.platform_switch): motivo obligatorio de 20+
//     caracteres, step-up MFA (StepUpDialog, via fetchConStepUp) y confirmacion; Cancelar y Escape NUNCA ejecutan;
//   * las corridas recientes salen de GET /superadmin/agentes/corridas y el detalle de cada una (traza) se abre en un Dialog.
// Base sin migrar: aviso honesto, sin tablas ni controles que no funcionarian.
import { ConLogo, LogoServicio } from "../../components/LogoServicio.tsx";
import { useCallback, useEffect, useState } from "react";
import { Power, Bot } from "lucide-react";
import {
  Button,
  Callout,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  EstadoCargando,
  EstadoError,
  EstadoVacio,
  FormField,
  NativeSelect,
  PageContainer,
  StatusBadge,
  localeActivo,
  notify,
  statusTone,
  traductorActivo,
  useT,
} from "@atiende/ui";
import { EncabezadoPagina } from "../components/EncabezadoPagina.tsx";
import type { Clave, DataTableColumna } from "@atiende/ui";
import { superadminAgentes } from "@atiende/ui/i18n/superadmin/agentes";
import { CuadrosCorridas } from "../components/CuadrosCorridas.tsx";
import { TablaConsola } from "../components/TablaConsola.tsx";
import { nombreIa } from "../lib/nombres-ia.ts";
import { fetchConStepUp } from "../lib/stepup.ts";
import { AGENTE_ESTADO_TONES, CORRIDA_ESTADO_TONES } from "../lib/status-tones.ts";

type EstadoCorrida = "ok" | "parcial" | "fallo";

interface Interruptor {
  readonly bloqueado: boolean;
  readonly motivo: string | null;
  readonly actualizadoEnMs: number | null;
}

interface AgentePanel {
  readonly id: string;
  readonly nombre: string;
  readonly vertical: string;
  readonly canal: string;
  readonly disparador: string;
  readonly estado: string;
  readonly modelo: string | null;
  readonly ultimaCorrida: { readonly en: string; readonly estado: EstadoCorrida | null } | null;
  readonly interruptor: Interruptor | null;
  readonly exito30d: { readonly corridas: number; readonly ok: number; readonly porcentaje: number | null };
  readonly costo30dUsd: number;
  readonly llamadas30d: number;
  readonly presupuestoDiaUsd: number | null;
}

interface RespuestaPanel {
  readonly disponible: boolean;
  readonly razon?: string;
  readonly interruptoresDisponible: boolean;
  readonly agentes: readonly AgentePanel[];
}

interface Corrida {
  readonly id: string;
  readonly agente: string;
  readonly vertical: string;
  readonly organizationId: string | null;
  readonly disparo: string;
  readonly estado: EstadoCorrida;
  readonly tareasHechas: number | null;
  readonly tareasTotal: number | null;
  readonly costoUsd: number | null;
  readonly error: string | null;
  readonly iniciadoEn: string;
  readonly terminadoEn: string;
  readonly duracionMs: number;
}

interface RespuestaCorridas {
  readonly disponible: boolean;
  readonly razon?: string;
  readonly corridas: readonly Corrida[];
}

interface CambioPalanca {
  readonly agente: AgentePanel;
  readonly bloquear: boolean;
}

// Fuera de React: traducen al idioma activo; la pagina usa `useT` y se repinta al cambiarlo. Un valor que la consola no conoce se muestra tal cual.
const tr = traductorActivo(superadminAgentes);
function etiqueta(grupo: "estado" | "corrida" | "origen", valor: string): string {
  const clave = `superadmin.agentes.${grupo}.${valor}`;
  return clave in superadminAgentes ? tr(clave as Clave) : valor;
}
const MOTIVO_MINIMO = 20;
const ORDEN_CORRIDA: Readonly<Record<EstadoCorrida, number>> = { fallo: 0, parcial: 1, ok: 2 };

async function llamar<T>(apiBaseUrl: string, token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetchConStepUp(apiBaseUrl, token, `${apiBaseUrl.replace(/\/$/, "")}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? tr("superadmin.agentes.error.solicitud"));
  }
  return res.json() as Promise<T>;
}

const fecha = (iso: string): string => new Date(iso).toLocaleString(localeActivo(), { dateStyle: "medium", timeStyle: "short" });
const usd = (v: number): string => `US$${v.toLocaleString(localeActivo(), { minimumFractionDigits: 2, maximumFractionDigits: v > 0 && v < 0.01 ? 4 : 2 })}`;
function duracion(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toLocaleString(localeActivo(), { maximumFractionDigits: 1 })} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

function Dato({ etiqueta, children }: { readonly etiqueta: string; readonly children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
      <dd className="text-ui text-foreground break-words">{children}</dd>
    </div>
  );
}

export function SuperAdminAgentesPage({ apiBaseUrl, token, incrustada = false }: { readonly apiBaseUrl: string; readonly token: string; /** Dentro de una pagina con pestanas: sin h1 propio (el titulo lo pone la contenedora). */ readonly incrustada?: boolean }) {
  const t = useT(superadminAgentes);
  const [panel, setPanel] = useState<RespuestaPanel | null>(null);
  const [errorPanel, setErrorPanel] = useState<string | null>(null);
  const [corridas, setCorridas] = useState<RespuestaCorridas | null>(null);
  const [recientes, setRecientes] = useState<RespuestaCorridas | null>(null);
  const [errorCorridas, setErrorCorridas] = useState<string | null>(null);
  const [filtroAgente, setFiltroAgente] = useState("");
  const [filtroEstado, setFiltroEstado] = useState("");
  const [cambio, setCambio] = useState<CambioPalanca | null>(null);
  const [traza, setTraza] = useState<Corrida | null>(null);

  const cargarPanel = useCallback(async () => {
    setErrorPanel(null);
    try {
      setPanel(await llamar<RespuestaPanel>(apiBaseUrl, token, "/superadmin/agentes"));
    } catch {
      setErrorPanel(tr("superadmin.agentes.error.panel"));
    }
  }, [apiBaseUrl, token]);

  const cargarCorridas = useCallback(async () => {
    setErrorCorridas(null);
    const q = new URLSearchParams({ limite: "200" });
    if (filtroAgente) q.set("agente", filtroAgente);
    if (filtroEstado) q.set("estado", filtroEstado);
    try {
      const r = await llamar<RespuestaCorridas>(apiBaseUrl, token, `/superadmin/agentes/corridas?${q.toString()}`);
      setCorridas(r);
      // Los cuadros de cada agente salen de la lista sin filtrar: filtrar la tabla no los cambia.
      if (!filtroAgente && !filtroEstado) setRecientes(r);
    } catch {
      setErrorCorridas(tr("superadmin.agentes.error.corridas"));
    }
  }, [apiBaseUrl, token, filtroAgente, filtroEstado]);

  useEffect(() => {
    void cargarPanel();
  }, [cargarPanel]);
  useEffect(() => {
    void cargarCorridas();
  }, [cargarCorridas]);

  async function aplicarPalanca(motivo: string | undefined): Promise<void> {
    if (!cambio) return;
    try {
      await llamar(apiBaseUrl, token, "/superadmin/interruptores", {
        method: "PUT",
        body: JSON.stringify({ scope: "agente", target: cambio.agente.id, bloqueado: cambio.bloquear, motivo }),
      });
    } catch (err) {
      // El dialogo queda abierto (la promesa se rechaza): nada se ejecuto.
      notify.error(err instanceof Error ? err.message : t("superadmin.agentes.error.cambio"));
      throw err;
    }
    notify.success(t(cambio.bloquear ? "superadmin.agentes.aviso.detenido" : "superadmin.agentes.aviso.reactivado", { nombre: cambio.agente.nombre }));
    await cargarPanel();
  }

  const nombreDe = (id: string): string => panel?.agentes.find((a) => a.id === id)?.nombre ?? nombreIa(id);
  const gris = (texto: string) => <span className="text-muted-foreground">{texto}</span>;

  const palanca = (a: AgentePanel) => {
      const sw = a.interruptor;
      if (sw === null) return gris(t("superadmin.agentes.noDisponible"));
      const accion = t(sw.bloqueado ? "superadmin.agentes.reactivar" : "superadmin.agentes.detener");
      return (
        <span className="inline-flex items-center justify-end gap-2">
          {sw.bloqueado && <StatusBadge tone="danger">{t("superadmin.agentes.detenido")}</StatusBadge>}
          <Button type="button" size="sm" variant={sw.bloqueado ? "default" : "outline"} className="gap-1.5" aria-label={`${accion} ${a.nombre}`} onClick={() => setCambio({ agente: a, bloquear: !sw.bloqueado })}>
            <Power className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            {accion}
          </Button>
        </span>
      );
  };

  const pasos = (c: Corrida): string | null => (c.tareasHechas === null && c.tareasTotal === null ? null : t("superadmin.agentes.pasos", { a: c.tareasHechas ?? "?", b: c.tareasTotal ?? "?" }));
  // «Tareas» y «Costo» solo salen si alguna ejecucion los trae: una columna entera sin dato no dice nada.
  // Lo que fallo va primero, luego lo parcial; dentro de cada grupo, el orden del servidor.
  const filasCorridas = [...(corridas?.corridas ?? [])].sort((a, b) => ORDEN_CORRIDA[a.estado] - ORDEN_CORRIDA[b.estado]);
  const hayPasos = filasCorridas.some((c) => pasos(c) !== null);
  const hayCosto = filasCorridas.some((c) => c.costoUsd !== null);
  const columnasCorridas: readonly DataTableColumna<Corrida>[] = [
    { id: "agente", encabezado: t("superadmin.agentes.col.tarea"), principal: true, valorOrden: (c) => nombreDe(c.agente), celda: (c) => <span className="font-medium text-foreground" title={c.agente}>{nombreDe(c.agente)}</span> },
    { id: "inicio", encabezado: t("superadmin.agentes.col.inicio"), valorOrden: (c) => new Date(c.iniciadoEn), celda: (c) => <span className="whitespace-nowrap">{fecha(c.iniciadoEn)}</span> },
    { id: "disparo", encabezado: t("superadmin.agentes.col.origen"), celda: (c) => etiqueta("origen", c.disparo) },
    { id: "estado", encabezado: t("superadmin.agentes.col.estado"), valorOrden: (c) => c.estado, celda: (c) => <StatusBadge tone={statusTone(CORRIDA_ESTADO_TONES, c.estado)}>{etiqueta("corrida", c.estado)}</StatusBadge> },
    { id: "duracion", encabezado: t("superadmin.agentes.col.duracion"), alinear: "right", valorOrden: (c) => c.duracionMs, celda: (c) => duracion(c.duracionMs) },
    ...(hayPasos ? [{ id: "tareas", encabezado: t("superadmin.agentes.col.pasos"), alinear: "right" as const, celda: (c: Corrida) => pasos(c) ?? gris("—") }] : []),
    ...(hayCosto ? [{ id: "costo", encabezado: t("superadmin.agentes.col.costo"), alinear: "right" as const, valorOrden: (c: Corrida) => c.costoUsd, celda: (c: Corrida) => (c.costoUsd === null ? gris("—") : usd(c.costoUsd)) }] : []),
  ];

  if (errorPanel && !panel) return <EstadoError mensaje={errorPanel} onReintentar={() => void cargarPanel()} />;
  if (!panel) return <EstadoCargando etiqueta={t("superadmin.agentes.cargando")} />;

  return (
    <PageContainer padding={incrustada ? "none" : undefined}>
      {!incrustada && <EncabezadoPagina incrustada={false} titulo={t("superadmin.agentes.titulo")} descripcion={t("superadmin.agentes.descripcion")} />}

      {!panel.disponible && (
        <Callout tone="warning" titulo={t("superadmin.agentes.sinBase.titulo")}>
          {panel.razon ?? t("superadmin.agentes.sinBase.razon")} {t("superadmin.agentes.sinBase.nota")}
        </Callout>
      )}
      {panel.disponible && !panel.interruptoresDisponible && (
        <Callout tone="info" titulo={t("superadmin.agentes.sinInterruptor.titulo")}>
          {t("superadmin.agentes.sinInterruptor.texto")}
        </Callout>
      )}

      {panel.disponible && (
        <>
          {/* Cada agente es su propia tarjeta, como en Likida: nunca un recuadro dentro de otro. */}
          <section className="stack">
            <h2 className="sec-t">{t("superadmin.agentes.agentes")}</h2>
            <div>
              {panel.agentes.length === 0 ? (
                <EstadoVacio compacto mensaje={t("superadmin.agentes.vacio")} />
              ) : (
                <ul aria-label={t("superadmin.agentes.tabla")} className="grid list-none gap-4 p-0 lg:grid-cols-2">
                  {panel.agentes.map((a) => (
                    <li key={a.id} data-agente={a.id} className="card grid content-start gap-3 p-[18px]">
                      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                        <LogoServicio nombre={a.canal === "whatsapp" ? "WhatsApp" : ""} respaldo={<span className="placa" aria-hidden="true"><Bot /></span>} />
                        <div className="min-w-0 flex-1 basis-40">
                          <h3 className="text-sm font-semibold text-foreground" title={a.id}>{a.nombre}</h3>
                          <p className="text-xs text-muted-foreground">{[a.disparador, etiqueta("origen", a.canal)].join(" · ")}</p>
                        </div>
                        <span className="flex flex-wrap items-center gap-2">
                          {a.interruptor?.bloqueado ? null : <StatusBadge tone={statusTone(AGENTE_ESTADO_TONES, a.estado)}>{etiqueta("estado", a.estado)}</StatusBadge>}
                          {palanca(a)}
                        </span>
                      </div>
                      {recientes === null ? null : recientes.disponible ? <CuadrosCorridas corridas={recientes.corridas.filter((c) => c.agente === a.id)} /> : <p className="text-xs text-muted-foreground">{t("superadmin.agentes.cuadros.noDisponible")}</p>}
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
                        <Dato etiqueta={t("superadmin.agentes.col.exito")}>
                          {a.exito30d.porcentaje === null ? gris(t("superadmin.agentes.sinCorridas")) : <span title={`${a.exito30d.porcentaje.toLocaleString(localeActivo(), { maximumFractionDigits: 1 })} %`}>{t("superadmin.agentes.exitoBase", { ok: a.exito30d.ok, total: a.exito30d.corridas })}</span>}
                        </Dato>
                        <Dato etiqueta={t("superadmin.agentes.col.costo30")}>{usd(a.costo30dUsd)}</Dato>
                        <Dato etiqueta={t("superadmin.agentes.col.tope")}>{a.presupuestoDiaUsd === null ? gris(t("superadmin.agentes.sinTope")) : usd(a.presupuestoDiaUsd)}</Dato>
                        <Dato etiqueta={t("superadmin.agentes.col.ultima")}>{a.ultimaCorrida ? fecha(a.ultimaCorrida.en) : gris(t("superadmin.agentes.sinCorridas"))}</Dato>
                        <Dato etiqueta={t("superadmin.agentes.col.modelo")}>{a.modelo ? <ConLogo nombre={a.modelo} /> : gris("—")}</Dato>
                      </dl>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-xs text-muted-foreground">
                {t("superadmin.agentes.nota")}
              </p>
            </div>
          </section>

          <Card>
            <CardHeader>
              <CardTitle>{t("superadmin.agentes.corridas")}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              <div className="grid grid-cols-2 gap-3 lg:max-w-xl">
                <FormField label={t("superadmin.agentes.col.agente")}>
                  {(p) => (
                    <NativeSelect {...p} value={filtroAgente} onChange={(e) => setFiltroAgente(e.target.value)}>
                      <option value="">{t("superadmin.agentes.filtro.todos")}</option>
                      {panel.agentes.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.nombre}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </FormField>
                <FormField label={t("superadmin.agentes.col.estado")}>
                  {(p) => (
                    <NativeSelect {...p} value={filtroEstado} onChange={(e) => setFiltroEstado(e.target.value)}>
                      <option value="">{t("superadmin.agentes.filtro.todos")}</option>
                      <option value="ok">{t("superadmin.agentes.corrida.ok")}</option>
                      <option value="parcial">{t("superadmin.agentes.corrida.parcial")}</option>
                      <option value="fallo">{t("superadmin.agentes.corrida.fallo")}</option>
                    </NativeSelect>
                  )}
                </FormField>
              </div>
              {errorCorridas && !corridas ? (
                <EstadoError mensaje={errorCorridas} onReintentar={() => void cargarCorridas()} />
              ) : !corridas ? (
                <EstadoCargando etiqueta={t("superadmin.agentes.corridas.cargando")} />
              ) : !corridas.disponible ? (
                <Callout tone="warning" titulo={t("superadmin.agentes.corridas.noDisponible")}>
                  {corridas.razon ?? t("superadmin.agentes.sinBase.razon")}
                </Callout>
              ) : (
                <TablaConsola<Corrida>
                  telefono={(c) => ({
                    titulo: nombreDe(c.agente),
                    marca: c.estado === "ok" ? null : <StatusBadge tone={statusTone(CORRIDA_ESTADO_TONES, c.estado)}>{etiqueta("corrida", c.estado)}</StatusBadge>,
                    sub: `${fecha(c.iniciadoEn)} · ${etiqueta("origen", c.disparo)}`,
                    fin: duracion(c.duracionMs),
                  })}
                  etiqueta={t("superadmin.agentes.corridas")}
                  columnas={columnasCorridas}
                  filas={filasCorridas}
                  obtenerId={(c) => c.id}
                  onFilaClick={setTraza}
                  paginacion={filasCorridas.length > 10 ? { tamano: 10 } : false}
                  vacio={{ mensaje: t("superadmin.agentes.corridas.vacio") }}
                />
              )}
              <p className="text-xs text-muted-foreground">{t("superadmin.agentes.corridas.ayuda")}</p>
            </CardContent>
          </Card>
        </>
      )}

      <ConfirmDialog
        open={cambio !== null}
        onOpenChange={(open) => !open && setCambio(null)}
        titulo={cambio ? t(cambio.bloquear ? "superadmin.agentes.dlg.detener" : "superadmin.agentes.dlg.reactivar", { nombre: cambio.agente.nombre }) : ""}
        descripcion={cambio ? t(cambio.bloquear ? "superadmin.agentes.dlg.detenerTexto" : "superadmin.agentes.dlg.reactivarTexto") : undefined}
        tono={cambio?.bloquear ? "danger" : "default"}
        confirmar={t(cambio?.bloquear ? "superadmin.agentes.dlg.detenerBoton" : "superadmin.agentes.dlg.reactivarBoton")}
        campo={{ etiqueta: t("superadmin.agentes.dlg.motivo"), multilinea: true, minLength: MOTIVO_MINIMO, maxLength: 500, ayuda: t("superadmin.agentes.dlg.motivoAyuda", { n: MOTIVO_MINIMO }), placeholder: t("superadmin.agentes.dlg.placeholder") }}
        onConfirm={aplicarPalanca}
      />

      <Dialog open={traza !== null} onOpenChange={(open) => !open && setTraza(null)}>
        <DialogContent>
          {traza && (
            <>
              <DialogHeader>
                <DialogTitle>{t("superadmin.agentes.detalle")}</DialogTitle>
                <DialogDescription >{nombreDe(traza.agente)}</DialogDescription>
              </DialogHeader>
              <dl className="grid grid-cols-2 gap-3">
                <Dato etiqueta={t("superadmin.agentes.col.estado")}>
                  <StatusBadge tone={statusTone(CORRIDA_ESTADO_TONES, traza.estado)}>{etiqueta("corrida", traza.estado)}</StatusBadge>
                </Dato>
                <Dato etiqueta={t("superadmin.agentes.col.origen")}>{etiqueta("origen", traza.disparo)}</Dato>
                <Dato etiqueta={t("superadmin.agentes.col.inicio")}>{fecha(traza.iniciadoEn)}</Dato>
                <Dato etiqueta={t("superadmin.agentes.detalle.fin")}>{fecha(traza.terminadoEn)}</Dato>
                <Dato etiqueta={t("superadmin.agentes.col.duracion")}>{duracion(traza.duracionMs)}</Dato>
                <Dato etiqueta={t("superadmin.agentes.col.pasos")}>{pasos(traza) ?? t("superadmin.agentes.sinDato")}</Dato>
                <Dato etiqueta={t("superadmin.agentes.col.costo")}>{traza.costoUsd === null ? t("superadmin.agentes.sinDato") : usd(traza.costoUsd)}</Dato>
                <Dato etiqueta={t("superadmin.agentes.detalle.cuenta")}>{traza.organizationId ? <span className="text-xs break-all">{traza.organizationId}</span> : t("superadmin.agentes.detalle.plataforma")}</Dato>
              </dl>
              <div className="grid gap-1">
                <p className="text-xs text-muted-foreground">{t("superadmin.agentes.detalle.error")}</p>
                {traza.error ? <p className="rounded-lg border border-border bg-canvas p-2 text-ui text-foreground break-words">{traza.error}</p> : <p className="text-ui text-muted-foreground">{t("superadmin.agentes.detalle.sinError")}</p>}
              </div>
              <div className="flex justify-end">
                <Button type="button" variant="outline" onClick={() => setTraza(null)}>
                  {t("superadmin.agentes.cerrar")}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
