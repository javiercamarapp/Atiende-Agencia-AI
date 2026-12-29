// R-12: bandeja de callbacks con estado (nuevo / en curso / resuelto), motivo, canal, sucursal, asignacion y SLA simple.
// Vive como pestana de Conversaciones (R-21): NO es otra bandeja. Contrato: lib/conversaciones-client.ts.
// Base sin la migracion 033: `gestionable: false` -> se ve el listado de siempre (abierto/resuelto) sin botones de estado.
import { useEffect, useRef, useState } from "react";
import { Phone } from "@atiende/ui/iconos";
import { Button, Card, CardContent, EstadoCargando, EstadoError, EstadoVacio, Selector, StatusBadge, traductorActivo, useConfirm, useT } from "@atiende/ui";
import type { Clave, StatusTone } from "@atiende/ui";
import { restaurantesConversaciones } from "@atiende/ui/i18n/restaurantes/conversaciones";
import { telefonoLegible } from "../components/pedidos/formato.ts";
import {
  CALLBACK_ESTADO_LABEL,
  CALLBACK_RESULTADO_LABEL,
  SLA_LABEL,
  actualizarCallback,
  fetchCallbacks,
  registrarIntento,
  textoMotivoCallback,
} from "../lib/conversaciones-client.ts";
import { fechaHoraEsMx } from "../../../lib/formato-fecha.ts";
import type { CallbackAccion, CallbackEstado, CallbackResultado, CallbackWire, SlaCallbackEstado } from "../lib/conversaciones-client.ts";
import { fetchOrgMembers } from "../lib/staff-client.ts";
import type { OrgMember } from "../lib/staff-client.ts";
import { enlaceTelefono } from "../lib/chofer-entregas.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

const GESTORES: ReadonlySet<string> = new Set(["owner", "admin"]);
const ORIGEN_LABEL: Readonly<Record<string, Clave>> = {
  voice: "restaurantes.conversaciones.cb.origen.voice",
  whatsapp: "restaurantes.conversaciones.cb.origen.whatsapp",
  web: "restaurantes.conversaciones.cb.origen.web",
  admin: "restaurantes.conversaciones.cb.origen.admin",
};
const TONO_ESTADO: Readonly<Record<CallbackEstado, StatusTone>> = { nuevo: "neutral", en_curso: "info", resuelto: "neutral" };
const TONO_SLA: Readonly<Record<SlaCallbackEstado, StatusTone>> = { en_plazo: "neutral", por_vencer: "warning", vencido: "danger", cumplido: "neutral", incumplido: "warning", sin_dato: "neutral" };

function hora(iso: string | null): string {
  if (!iso) return "";
  try {
    return fechaHoraEsMx(iso);
  } catch {
    return iso;
  }
}

function mensaje(err: unknown, porDefecto: string): string {
  return err instanceof Error ? err.message : porDefecto;
}

/** Unidad en que se lee una espera: minutos hasta 59, luego horas y luego dias. */
function unidad(min: number): readonly [number, "min" | "horas" | "dias"] {
  if (min < 60) return [Math.round(min), "min"];
  return min < 24 * 60 ? [Math.floor(min / 60), "horas"] : [Math.floor(min / (24 * 60)), "dias"];
}
const cantidad = (min: number): number => unidad(min)[0];
export function duracion(min: number): string {
  const [n, u] = unidad(min);
  return traductorActivo(restaurantesConversaciones)(`restaurantes.conversaciones.duracion.${u}`, u === "min" ? { min: n } : { count: n });
}

/** Primero lo vencido (lo más atrasado arriba), luego lo que vence antes; lo ya resuelto o sin plazo, al final (puro: con test). */
export function ordenarCallbacks(items: readonly CallbackWire[]): CallbackWire[] {
  const resta = (c: CallbackWire) => (c.estado === "resuelto" || c.resuelto ? Infinity : (c.sla.minutosRestantes ?? Number.MAX_SAFE_INTEGER));
  return [...items].sort((a, b) => (resta(a) === resta(b) ? 0 : resta(a) - resta(b)));
}

/** "Faltan 12 min" / "Vencido hace 5 min" mientras nadie lo ha contactado. */
function textoSla(cb: CallbackWire): string {
  const { sla } = cb;
  if (sla.minutosRestantes === null) return SLA_LABEL[sla.estado];
  const tr = traductorActivo(restaurantesConversaciones);
  return sla.minutosRestantes >= 0
    ? tr("restaurantes.conversaciones.sla.faltan", { sla: SLA_LABEL[sla.estado], count: cantidad(sla.minutosRestantes), tiempo: duracion(sla.minutosRestantes), objetivo: sla.objetivoMin })
    : tr("restaurantes.conversaciones.sla.hace", { sla: SLA_LABEL[sla.estado], tiempo: duracion(-sla.minutosRestantes), objetivo: sla.objetivoMin });
}

export function CallbacksPanel({ ctx }: { ctx: RestaurantesShellContext }) {
  const { apiBaseUrl, token, propertyId, role } = ctx;
  const t = useT(restaurantesConversaciones);
  const esGestor = GESTORES.has(role);
  const { pedirTexto, dialogo } = useConfirm();
  const [filtro, setFiltro] = useState<"abiertos" | CallbackEstado | "todos">("abiertos");
  const [items, setItems] = useState<readonly CallbackWire[] | null>(null);
  const [disponible, setDisponible] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [aviso, setAviso] = useState<string | null>(null);
  const [miembros, setMiembros] = useState<readonly OrgMember[]>([]);
  const [asignando, setAsignando] = useState<Readonly<Record<string, string>>>({});
  // QA-restaurantes-R2-botones-06: una sola accion a la vez POR callback (candado en ref contra el doble clic + estado para deshabilitar sus botones).
  const [ocupados, setOcupados] = useState<ReadonlySet<string>>(new Set());
  const ocupadosRef = useRef<Set<string>>(new Set());

  async function conCandado(id: string, tarea: () => Promise<void>): Promise<void> {
    if (ocupadosRef.current.has(id)) return;
    ocupadosRef.current.add(id);
    setOcupados(new Set(ocupadosRef.current));
    try {
      await tarea();
    } finally {
      ocupadosRef.current.delete(id);
      setOcupados(new Set(ocupadosRef.current));
    }
  }

  useEffect(() => {
    let cancelado = false;
    setItems(null);
    (async () => {
      try {
        const r = await fetchCallbacks(fetch, apiBaseUrl, token, propertyId, {
          soloAbiertos: filtro === "abiertos",
          estado: filtro === "abiertos" || filtro === "todos" ? "" : filtro,
        });
        if (cancelado) return;
        setDisponible(r.disponible);
        setItems(ordenarCallbacks(r.items));
        setError(null);
      } catch (err) {
        if (!cancelado) setError(mensaje(err, t("restaurantes.conversaciones.cb.error.cargar")));
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, filtro, version]);

  // Solo owner/admin asignan: la lista de personas se pide una vez, y su falta nunca bloquea la bandeja.
  useEffect(() => {
    if (!esGestor) return;
    let cancelado = false;
    fetchOrgMembers(fetch, apiBaseUrl, token, propertyId)
      .then((m) => {
        if (!cancelado) setMiembros(m.filter((x) => x.verticalRole !== "repartidor" && (x.propertyIds === null || x.propertyIds.includes(propertyId))));
      })
      .catch(() => {
        if (!cancelado) setMiembros([]);
      });
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, esGestor]);

  function intento(cb: CallbackWire, resultado: CallbackResultado): Promise<void> {
    return conCandado(cb.id, async () => {
      setAviso(null);
      let proximoIntentoEn: string | undefined;
      if (resultado === "reprogramar") {
        const cuando = await pedirTexto({
          titulo: t("restaurantes.conversaciones.cb.reprogramar.titulo", { nombre: cb.nombre }),
          descripcion: t("restaurantes.conversaciones.cb.reprogramar.descripcion"),
          confirmar: t("restaurantes.conversaciones.cb.reprogramar.confirmar"),
          campo: {
            etiqueta: t("restaurantes.conversaciones.cb.reprogramar.cuando"),
            tipo: "datetime-local",
            validar: (v) => (new Date(v).getTime() > Date.now() ? null : t("restaurantes.conversaciones.cb.reprogramar.pasado")),
          },
        });
        if (cuando === null) return;
        proximoIntentoEn = new Date(cuando).toISOString();
      }
      try {
        await registrarIntento(fetch, apiBaseUrl, token, propertyId, cb.id, { resultado, ...(proximoIntentoEn ? { proximoIntentoEn } : {}) });
        setVersion((n) => n + 1);
      } catch (err) {
        setAviso(mensaje(err, t("restaurantes.conversaciones.cb.error.intento")));
      }
    });
  }

  async function ejecutarCambio(cb: CallbackWire, accion: CallbackAccion, extra: { asignadoA?: string; nota?: string }) {
    setAviso(null);
    try {
      await actualizarCallback(fetch, apiBaseUrl, token, propertyId, cb.id, { accion, ...extra });
      setVersion((n) => n + 1);
    } catch (err) {
      setAviso(mensaje(err, t("restaurantes.conversaciones.cb.error.actualizar")));
      setVersion((n) => n + 1);
    }
  }

  function cambiar(cb: CallbackWire, accion: CallbackAccion, extra: { asignadoA?: string; nota?: string } = {}): Promise<void> {
    return conCandado(cb.id, () => ejecutarCambio(cb, accion, extra));
  }

  // Resolver pide una nota en un dialogo: el candado cubre el dialogo Y la escritura (no se abre dos veces ni se manda dos veces).
  function resolver(cb: CallbackWire): Promise<void> {
    return conCandado(cb.id, async () => {
      const nota = await pedirTexto({
        titulo: t("restaurantes.conversaciones.cb.resolver.titulo", { nombre: cb.nombre }),
        descripcion: t("restaurantes.conversaciones.cb.resolver.descripcion"),
        confirmar: t("restaurantes.conversaciones.cb.resolver.confirmar"),
        campo: { etiqueta: t("restaurantes.conversaciones.cb.resolver.nota"), multilinea: true, requerido: false, maxLength: 1000 },
      });
      if (nota === null) return;
      await ejecutarCambio(cb, "resolver", nota ? { nota } : {});
    });
  }

  if (error) return <EstadoError mensaje={error} onReintentar={() => setVersion((n) => n + 1)} />;
  if (items === null) return <EstadoCargando lineas={3} />;
  if (!disponible) return <EstadoVacio imagen="llamada" titulo={t("restaurantes.conversaciones.cb.noDisponible.titulo")} mensaje={t("restaurantes.conversaciones.cb.noDisponible.mensaje")} />;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="callbacks-filtro" className="text-sm text-muted-foreground">
          {t("restaurantes.conversaciones.cb.mostrar")}
        </label>
        <Selector id="callbacks-filtro" size="sm" wrapperClassName="w-auto" value={filtro} onChange={(e) => setFiltro(e.target.value as typeof filtro)}>
          <option value="abiertos">{t("restaurantes.conversaciones.cb.filtro.abiertos")}</option>
          <option value="nuevo">{t("restaurantes.conversaciones.cb.filtro.nuevo")}</option>
          <option value="en_curso">{t("restaurantes.conversaciones.cb.filtro.enCurso")}</option>
          <option value="resuelto">{t("restaurantes.conversaciones.cb.filtro.resueltos")}</option>
          <option value="todos">{t("restaurantes.conversaciones.cb.filtro.todos")}</option>
        </Selector>
      </div>
      {aviso && (
        <p role="alert" className="m-0 text-sm text-destructive">
          {aviso}
        </p>
      )}
      {items.length === 0 && <EstadoVacio {...(filtro === "abiertos" ? { imagen: "llamada" as const } : { compacto: true })} titulo={t("restaurantes.conversaciones.cb.vacio.titulo")} mensaje={t("restaurantes.conversaciones.cb.vacio.mensaje")} />}
      {items.map((cb) => {
        const persona = asignando[cb.id] ?? "";
        const ocupado = ocupados.has(cb.id);
        const enlace = enlaceTelefono(cb.telefono);
        return (
          <Card key={cb.id}>
            <CardContent className="flex flex-col gap-2 pt-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>
                  {cb.nombre} · {telefonoLegible(cb.telefono)}
                </strong>
                <span className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge tone={TONO_SLA[cb.sla.estado]}>{textoSla(cb)}</StatusBadge>
                  <StatusBadge tone={TONO_ESTADO[cb.estado]}>{cb.gestionable ? CALLBACK_ESTADO_LABEL[cb.estado] : t(cb.resuelto ? "restaurantes.conversaciones.cb.resuelto" : "restaurantes.conversaciones.cb.pendiente")}</StatusBadge>
                </span>
              </div>
              <p className="m-0 text-muted-foreground">
                {hora(cb.creadoEn)} · {ORIGEN_LABEL[cb.origen] ? t(ORIGEN_LABEL[cb.origen] as Clave) : cb.origen} · {t(cb.sucursalId ? "restaurantes.conversaciones.cb.estaSucursal" : "restaurantes.conversaciones.cb.sinSucursal")}
                {textoMotivoCallback(cb.motivo) ? ` · ${textoMotivoCallback(cb.motivo)}` : ""}
              </p>
              {cb.gestionable && cb.asignadoNombre && <p className="m-0">{t("restaurantes.conversaciones.cb.asignadoA", { nombre: cb.asignadoNombre })}</p>}
              {cb.gestionable && cb.estado === "resuelto" && (
                <p className="m-0 text-muted-foreground">
                  {t("restaurantes.conversaciones.cb.resueltoEl")} {cb.resueltoEn ? hora(cb.resueltoEn) : ""} {cb.resueltoPor ? t("restaurantes.conversaciones.cb.resueltoPor", { nombre: cb.resueltoPor }) : ""}
                  {cb.notaResolucion ? ` — ${cb.notaResolucion}` : ""}
                </p>
              )}
              {cb.mensaje && <p className="m-0">{cb.mensaje}</p>}
              {cb.intentos.map((i) => (
                <p key={i.id} className="m-0 text-muted-foreground">
                  {hora(i.creadoEn)} · {CALLBACK_RESULTADO_LABEL[i.resultado]}
                  {i.proximoIntentoEn ? ` · ${t("restaurantes.conversaciones.cb.reprogramar.para", { cuando: hora(i.proximoIntentoEn) })}` : ""}
                  {i.autor ? ` · ${i.autor}` : ""}
                  {i.nota ? ` — ${i.nota}` : ""}
                </p>
              ))}
              {cb.estado !== "resuelto" && !cb.resuelto && (
                <div className="flex flex-wrap items-center gap-2">
                  {enlace && (
                    <Button asChild variant="outline" className="h-11">
                      <a href={enlace} aria-label={t("restaurantes.conversaciones.cb.llamarA", { nombre: cb.nombre, telefono: cb.telefono })}>
                        <Phone aria-hidden="true" />
                        {t("restaurantes.conversaciones.cb.llamar")}
                      </a>
                    </Button>
                  )}
                  {cb.gestionable && cb.estado === "nuevo" && (
                    <Button size="sm" disabled={ocupado} onClick={() => void cambiar(cb, "tomar")}>
                      {t("restaurantes.conversaciones.cb.tomar")}
                    </Button>
                  )}
                  {cb.gestionable && cb.estado === "en_curso" && (
                    <>
                      <Button size="sm" disabled={ocupado} onClick={() => void resolver(cb)}>
                        {t("restaurantes.conversaciones.cb.resolver")}
                      </Button>
                      <Button size="sm" variant="outline" disabled={ocupado} onClick={() => void cambiar(cb, "liberar")}>
                        {t("restaurantes.conversaciones.cb.liberar")}
                      </Button>
                    </>
                  )}
                  {(Object.keys(CALLBACK_RESULTADO_LABEL) as CallbackResultado[]).map((r) => (
                    <Button key={r} size="sm" variant="outline" disabled={ocupado} onClick={() => void intento(cb, r)}>
                      {CALLBACK_RESULTADO_LABEL[r]}
                    </Button>
                  ))}
                </div>
              )}
              {cb.gestionable && esGestor && cb.estado !== "resuelto" && miembros.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <Selector aria-label={t("restaurantes.conversaciones.cb.asignarAria", { nombre: cb.nombre })} size="sm" wrapperClassName="w-auto" value={persona} onChange={(e) => setAsignando((p) => ({ ...p, [cb.id]: e.target.value }))}>
                    <option value="">{t("restaurantes.conversaciones.cb.asignarA")}</option>
                    {miembros.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.fullName}
                      </option>
                    ))}
                  </Selector>
                  <Button size="sm" variant="outline" disabled={ocupado || persona === ""} onClick={() => void cambiar(cb, "asignar", { asignadoA: persona })}>
                    {t("restaurantes.conversaciones.cb.asignar")}
                  </Button>
                </div>
              )}
              {cb.gestionable && esGestor && cb.estado === "resuelto" && (
                <div>
                  <Button size="sm" variant="outline" disabled={ocupado} onClick={() => void cambiar(cb, "reabrir")}>
                    {t("restaurantes.conversaciones.cb.reabrir")}

                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
      {dialogo}
    </div>
  );
}
