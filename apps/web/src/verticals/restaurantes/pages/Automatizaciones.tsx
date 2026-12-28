// Automatizaciones (N8, migracion 117): la cola de propuestas que arma el sistema (agotado sugerido, aviso de retraso en borrador, promocion en
// borrador, fechas especiales, diferencias de conciliacion) y que una persona aprueba o rechaza con bitacora. Regla del dueño: nada que escriba a un
// cliente o mueva dinero se ejecuta solo. Aprobar un aviso de retraso NO lo envia (WhatsApp aun no esta conectado): se dice antes y despues.
// Datos: GET/POST .../admin/propuestas (owner/admin/staff; la base filtra: el staff ve solo agotados y avisos de su sucursal).
import { useCallback, useEffect, useState } from "react";
import { Clock, Sparkles } from "lucide-react";
import { DataTable, EstadoCargando, EstadoError, EstadoVacio, FilasEje, FotoPlatillo, PageContainer, PageHeader, StatusBadge, Tabs, TabsList, TabsTrigger, TarjetaDecision, cn, notify, useConfirm, useT, RanuraAvisosPagina } from "@atiende/ui";
import type { Traductor } from "@atiende/ui";
import { VistaMensaje } from "@atiende/ui/plan/VistaMensaje";
import { restaurantesAutomatizaciones } from "@atiende/ui/i18n/restaurantes/automatizaciones";
import { fechaHoraEsMx } from "../../../lib/formato-fecha.ts";
import { decidirPropuesta, fetchPropuestas } from "../lib/propuestas-client.ts";
import type { EstadoPropuesta, Propuesta, VistaPropuestas } from "../lib/propuestas-client.ts";
import { desdeError } from "../voz/carga.ts";
import type { Carga } from "../voz/carga.ts";
import { formatoMxn } from "../voz/formato-kpi.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

const ROLES: ReadonlySet<string> = new Set(["owner", "admin", "staff"]);
const TONO: Readonly<Record<EstadoPropuesta, "info" | "success" | "neutral" | "warning">> = {
  pendiente: "info",
  aprobada: "neutral",
  aplicada: "neutral",
  rechazada: "neutral",
  vencida: "neutral",
};

type T = Traductor;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Evidencia legible de la propuesta (puro: con test). Solo cifras: la propuesta nunca trae datos del cliente. */
export function textoEvidencia(p: Propuesta, t: T): string | null {
  const e = p.evidencia;
  const d = p.payload;
  if (p.tipo === "agotado" && num(e.pedidos_cancelados_sin_producto) !== null) return t("restaurantes.automatizaciones.evidencia.cancelaciones", { count: num(e.pedidos_cancelados_sin_producto)! });
  if (p.tipo === "aviso_retraso" && num(e.minutos_tarde) !== null) return t("restaurantes.automatizaciones.evidencia.minutosTarde", { n: num(e.minutos_tarde)! });
  if (p.tipo === "promocion_borrador" && num(e.ventas_dias_15_a_60) !== null) return t("restaurantes.automatizaciones.evidencia.ventasPrevias", { n: num(e.ventas_dias_15_a_60)! });
  if (p.tipo === "diferencia_conciliacion") {
    return t("restaurantes.automatizaciones.evidencia.diferencia", {
      liq: formatoMxn(num(d.liquidaciones_centavos)),
      sr: formatoMxn(num(d.softrestaurant_centavos)),
      dif: formatoMxn(num(d.diferencia_centavos)),
    });
  }
  return null;
}

/** Cuánto falta para que venza (puro: con test). La fecha exacta va en el título del renglón y al confirmar. */
export function textoQueda(venceAt: string, ahoraMs: number, t: T): { readonly texto: string; readonly urge: boolean } {
  const min = Math.max(0, Math.ceil((new Date(venceAt).getTime() - ahoraMs) / 60_000));
  if (min < 60) return { texto: t("restaurantes.automatizaciones.queda.minutos", { count: min }), urge: true };
  if (min < 1440) return { texto: t("restaurantes.automatizaciones.queda.horas", { count: Math.floor(min / 60) }), urge: false };
  return { texto: t("restaurantes.automatizaciones.queda.dias", { count: Math.floor(min / 1440) }), urge: false };
}

/** Las dos cifras de una diferencia, a la misma escala. Sin las dos no hay dibujo: queda el texto. */
function BarrasConciliacion({ p, t }: { readonly p: Propuesta; readonly t: T }) {
  const liq = num(p.payload.liquidaciones_centavos);
  const sr = num(p.payload.softrestaurant_centavos);
  const dif = num(p.payload.diferencia_centavos);
  if (liq === null || sr === null || Math.max(liq, sr) <= 0) return <>{textoEvidencia(p, t)}</>;
  return (
    <div className="flex flex-col gap-2">
      <FilasEje
        aria={t("restaurantes.automatizaciones.tipo.diferencia_conciliacion")}
        min={0}
        max={Math.max(liq, sr)}
        cortes={[]}
        filas={[
          { id: "liq", etiqueta: t("restaurantes.automatizaciones.barra.plataformas"), texto: formatoMxn(liq), tramos: [{ desde: 0, hasta: liq, tono: "acento" }] },
          // i18n-ignorar: marca
          { id: "sr", etiqueta: "SoftRestaurant", texto: formatoMxn(sr), tramos: [{ desde: 0, hasta: sr, tono: "suave" }] },
        ]}
      />
      {dif !== null ? <p className="m-0">{t("restaurantes.automatizaciones.barra.diferencia", { dif: formatoMxn(dif) })}</p> : null}
    </div>
  );
}

/** El botón dice lo que hace: un aviso de retraso no se envía desde aquí, así que no dice «Aprobar». */
const ACCION = {
  agotado: "restaurantes.automatizaciones.accion.agotado",
  aviso_retraso: "restaurantes.automatizaciones.accion.revisado",
  diferencia_conciliacion: "restaurantes.automatizaciones.accion.revisada",
  promocion_borrador: "restaurantes.automatizaciones.aprobar",
  fecha_especial: "restaurantes.automatizaciones.aprobar",
} as const;

/** Que paso al aprobar (puro: con test). */
export function textoResultado(p: Propuesta, t: T): string | null {
  const r = p.resultado;
  if (!r) return null;
  if (r.envio === "no_disponible") return t("restaurantes.automatizaciones.resultado.envioNoDisponible");
  if (p.tipo === "agotado") return r.marcado === true ? t("restaurantes.automatizaciones.resultado.agotado", { fecha: String(r.agotado_hasta ?? "") }) : t("restaurantes.automatizaciones.resultado.noMarcado");
  if (r.siguiente_paso === "crear_promocion") return t("restaurantes.automatizaciones.resultado.crearPromocion");
  if (r.siguiente_paso === "revisar_horario") return t("restaurantes.automatizaciones.resultado.revisarHorario");
  if (r.revisada === true) return t("restaurantes.automatizaciones.resultado.revisada");
  return null;
}

export function AutomatizacionesPage({ apiBaseUrl, token, propertyId, role, fetchImpl }: RestaurantesShellContext & { readonly fetchImpl?: typeof fetch }) {
  const t = useT(restaurantesAutomatizaciones);
  const f = fetchImpl ?? fetch;
  const puedeVer = ROLES.has(role);
  const [vista, setVista] = useState<VistaPropuestas>("pendientes");
  const [datos, setDatos] = useState<Carga<readonly Propuesta[]>>({ estado: "cargando" });
  const [version, setVersion] = useState(0);
  const [decidiendo, setDecidiendo] = useState<string | null>(null);
  const { confirmar, pedirTexto, dialogo } = useConfirm();
  const recargar = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!puedeVer) return undefined;
    let vivo = true;
    setDatos({ estado: "cargando" });
    fetchPropuestas(f, apiBaseUrl, token, propertyId, vista)
      .then((propuestas) => vivo && setDatos({ estado: "listo", datos: propuestas }))
      .catch((err: unknown) => vivo && setDatos(desdeError(err, t("restaurantes.automatizaciones.error"))));
    return () => {
      vivo = false;
    };
    // `t` es estable por idioma; `f` solo cambia con fetchImpl (prop de prueba).
  }, [apiBaseUrl, token, propertyId, vista, version, puedeVer, f]);

  async function decidir(p: Propuesta, decision: "aprobar" | "rechazar") {
    let motivo: string | null = null;
    if (decision === "aprobar") {
      const ok = await confirmar({
        titulo: p.titulo,
        descripcion:
          p.tipo === "aviso_retraso"
            ? t("restaurantes.automatizaciones.aprobarRetraso")
            : p.tipo === "agotado"
              ? t("restaurantes.automatizaciones.aprobarAgotado")
              : t("restaurantes.automatizaciones.aprobarGeneral"),
        confirmar: t(ACCION[p.tipo]),
        cancelar: t("restaurantes.automatizaciones.volver"),
      });
      if (!ok) return;
    } else {
      const texto = await pedirTexto({
        titulo: t("restaurantes.automatizaciones.rechazarTitulo"),
        descripcion: t("restaurantes.automatizaciones.rechazarDesc"),
        confirmar: t("restaurantes.automatizaciones.rechazar"),
        cancelar: t("restaurantes.automatizaciones.volver"),
        campo: { etiqueta: t("restaurantes.automatizaciones.motivo"), requerido: false, maxLength: 300, multilinea: true },
      });
      if (texto === null) return;
      motivo = texto === "" ? null : texto;
    }
    setDecidiendo(p.id);
    try {
      await decidirPropuesta(f, apiBaseUrl, token, propertyId, p.id, decision, motivo);
      notify.success(decision === "aprobar" ? t(p.tipo === "aviso_retraso" ? "restaurantes.automatizaciones.guardada" : "restaurantes.automatizaciones.aprobada") : t("restaurantes.automatizaciones.rechazada"));
      recargar();
    } catch (err) {
      // 409: ya decidida, vencida o nivel C (el servidor dice cual); 403: sin acceso. Se muestra tal cual.
      notify.error(err instanceof Error ? err.message : t("restaurantes.automatizaciones.errorDecision"));
      recargar();
    } finally {
      setDecidiendo(null);
    }
  }

  return (
    <PageContainer padding="none" className="gap-3">
      <PageHeader titulo={t("restaurantes.automatizaciones.titulo")} descripcion={t("restaurantes.automatizaciones.descripcion")} avisos={false} />
      <Tabs value={vista} onValueChange={(v) => setVista(v === "historial" ? "historial" : "pendientes")}>
        <TabsList>
          <TabsTrigger aria-controls={undefined} value="pendientes">{t("restaurantes.automatizaciones.vista.pendientes")}</TabsTrigger>
          <TabsTrigger aria-controls={undefined} value="historial">{t("restaurantes.automatizaciones.vista.historial")}</TabsTrigger>
        </TabsList>
      </Tabs>
      <RanuraAvisosPagina />
      {!puedeVer ? null : datos.estado === "cargando" ? (
        <EstadoCargando etiqueta={t("restaurantes.automatizaciones.titulo")} />
      ) : datos.estado === "no_disponible" ? (
        <EstadoVacio icon={Sparkles} titulo={t("restaurantes.automatizaciones.noDisponibleTitulo")} mensaje={t("restaurantes.automatizaciones.noDisponible")} />
      ) : datos.estado === "error" ? (
        <EstadoError mensaje={datos.mensaje} onReintentar={recargar} />
      ) : vista === "pendientes" && datos.datos.length === 0 ? (
        <EstadoVacio imagen="comanda" titulo={t("restaurantes.automatizaciones.vacioPendientes")} mensaje={t("restaurantes.automatizaciones.vacioPendientesMensaje")} />
      ) : vista === "pendientes" ? (
        // Lo que vence antes, primero. Una propuesta de nivel C solo se lee: no lleva botones.
        <ul className="grid g2 m-0 list-none p-0" aria-label={t("restaurantes.automatizaciones.tabla")}>
          {[...datos.datos].sort((x, y) => x.venceAt.localeCompare(y.venceAt)).map((p) => {
            const decidible = p.estado === "pendiente" && p.nivel !== "C";
            const vence = t("restaurantes.automatizaciones.siVence", { fecha: fechaHoraEsMx(p.venceAt, "America/Merida") });
            const queda = textoQueda(p.venceAt, Date.now(), t);
            const borrador = p.tipo === "aviso_retraso" && typeof p.payload.borrador === "string" ? p.payload.borrador : null;
            return (
              <li key={p.id} data-propuesta={p.id} data-tipo={p.tipo} data-estado={p.estado}>
                <TarjetaDecision
                  tipo={t(`restaurantes.automatizaciones.tipo.${p.tipo}`)}
                  titulo={p.titulo}
                  foto={p.tipo === "agotado" ? <FotoPlatillo src={p.imagenUrl ?? null} tamano={56} /> : undefined}
                  evidencia={
                    p.tipo === "diferencia_conciliacion" ? (
                      <BarrasConciliacion p={p} t={t} />
                    ) : borrador ? (
                      <div className="flex flex-col gap-3">
                        {textoEvidencia(p, t)}
                        <VistaMensaje aria={t("restaurantes.automatizaciones.borrador")} nombre={t("restaurantes.automatizaciones.borrador")} texto={borrador} />
                        <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.automatizaciones.noSeEnvia")}</p>
                      </div>
                    ) : (
                      (textoEvidencia(p, t) ?? undefined)
                    )
                  }
                  nota={
                    <span title={vence} className={cn("inline-flex flex-wrap items-center gap-x-1.5", queda.urge && "font-semibold text-warning")}>
                      <Clock aria-hidden="true" className="size-3.5 shrink-0" />
                      {decidible ? queda.texto : `${t("restaurantes.automatizaciones.nivel.C")} · ${queda.texto}`}
                      <span className="sr-only">{vence}</span>
                    </span>
                  }
                  ocupado={decidiendo !== null}
                  {...(decidible
                    ? {
                        rechazar: { texto: t("restaurantes.automatizaciones.rechazar"), aria: t("restaurantes.automatizaciones.rechazarAria", { titulo: p.titulo }), onClick: () => void decidir(p, "rechazar") },
                        aprobar: { texto: t(ACCION[p.tipo]), aria: `${t(ACCION[p.tipo])}: ${p.titulo}`, onClick: () => void decidir(p, "aprobar") },
                      }
                    : {})}
                />
              </li>
            );
          })}
        </ul>
      ) : (
        // La tabla ya es su propia tarjeta (y en movil, una tarjeta por propuesta): envuelta en otra Card quedaban tarjetas dentro de
        // tarjeta, sin margen arriba, y el vacio con doble borde.
        <DataTable<Propuesta>
          etiqueta={t("restaurantes.automatizaciones.tabla")}
          filas={[...datos.datos]}
          obtenerId={(p) => p.id}
          atributosFila={(p) => ({ "data-propuesta": p.id, "data-tipo": p.tipo, "data-estado": p.estado })}
          vacio={{ titulo: t("restaurantes.automatizaciones.vacioHistorial"), mensaje: "" }}
          paginacion={false}
          columnas={[
            {
              id: "propuesta",
              encabezado: t("restaurantes.automatizaciones.col.propuesta"),
              principal: true,
              celda: (p) => (
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-semibold text-muted-foreground">{t(`restaurantes.automatizaciones.tipo.${p.tipo}`)}</span>
                  <span className="text-sm font-semibold text-foreground">{p.titulo}</span>
                  {p.tipo === "aviso_retraso" && typeof p.payload.borrador === "string" ? (
                    <span className="text-xs text-muted-foreground">
                      {t("restaurantes.automatizaciones.borrador")}: «{p.payload.borrador}»
                    </span>
                  ) : null}
                </div>
              ),
            },
            {
              id: "detalle",
              encabezado: t("restaurantes.automatizaciones.col.detalle"),
              celda: (p) => (
                <div className="flex flex-col gap-0.5 text-xs">
                  {textoEvidencia(p, t) ? <span>{textoEvidencia(p, t)}</span> : null}
                  {textoResultado(p, t) ? <span className="font-medium text-foreground">{textoResultado(p, t)}</span> : null}
                  {p.motivo ? <span className="text-muted-foreground">{p.motivo}</span> : null}
                  <span className="text-muted-foreground">
                    {p.decididaAt
                      ? t("restaurantes.automatizaciones.decidida", { fecha: fechaHoraEsMx(p.decididaAt, "America/Merida") })
                      : t("restaurantes.automatizaciones.vence", { fecha: fechaHoraEsMx(p.venceAt, "America/Merida") })}
                  </span>
                </div>
              ),
            },
            {
              id: "estado",
              encabezado: t("restaurantes.automatizaciones.col.estado"),
              celda: (p) => <StatusBadge tone={TONO[p.estado]}>{t(`restaurantes.automatizaciones.estado.${p.estado}`)}</StatusBadge>,
            },
          ]}
        />
      )}
      {dialogo}
    </PageContainer>
  );
}
