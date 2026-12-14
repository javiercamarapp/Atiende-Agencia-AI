// Automatizaciones (N8, migracion 117): la cola de propuestas que arma el sistema (agotado sugerido, aviso de retraso en borrador, promocion en
// borrador, fechas especiales, diferencias de conciliacion) y que una persona aprueba o rechaza con bitacora. Regla del dueño: nada que escriba a un
// cliente o mueva dinero se ejecuta solo. Aprobar un aviso de retraso NO lo envia (WhatsApp aun no esta conectado): se dice antes y despues.
// Datos: GET/POST .../admin/propuestas (owner/admin/staff; la base filtra: el staff ve solo agotados y avisos de su sucursal).
import { useCallback, useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { Button, Callout, Card, CardContent, DataTable, EstadoCargando, EstadoError, EstadoVacio, PageContainer, PageHeader, StatusBadge, Tabs, TabsList, TabsTrigger, notify, useConfirm, useT } from "@atiende/ui";
import type { Traductor } from "@atiende/ui";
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
  aprobada: "success",
  aplicada: "success",
  rechazada: "neutral",
  vencida: "warning",
};

type T = Traductor;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Evidencia legible de la propuesta (puro: con test). Solo cifras: la propuesta nunca trae datos del cliente. */
export function textoEvidencia(p: Propuesta, t: T): string | null {
  const e = p.evidencia;
  const d = p.payload;
  if (p.tipo === "agotado" && num(e.pedidos_cancelados_sin_producto) !== null) return t("restaurantes.automatizaciones.evidencia.cancelaciones", { n: num(e.pedidos_cancelados_sin_producto)! });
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
        titulo: t("restaurantes.automatizaciones.aprobarTitulo"),
        descripcion:
          p.tipo === "aviso_retraso"
            ? t("restaurantes.automatizaciones.aprobarRetraso")
            : p.tipo === "agotado"
              ? t("restaurantes.automatizaciones.aprobarAgotado")
              : t("restaurantes.automatizaciones.aprobarGeneral"),
        confirmar: t("restaurantes.automatizaciones.aprobar"),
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
      notify.success(decision === "aprobar" ? t("restaurantes.automatizaciones.aprobada") : t("restaurantes.automatizaciones.rechazada"));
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
      <PageHeader titulo={t("restaurantes.automatizaciones.titulo")} descripcion={t("restaurantes.automatizaciones.descripcion")} />
      <Callout tone="info">{t("restaurantes.automatizaciones.regla")}</Callout>
      <Tabs value={vista} onValueChange={(v) => setVista(v === "historial" ? "historial" : "pendientes")}>
        <TabsList>
          <TabsTrigger value="pendientes">{t("restaurantes.automatizaciones.vista.pendientes")}</TabsTrigger>
          <TabsTrigger value="historial">{t("restaurantes.automatizaciones.vista.historial")}</TabsTrigger>
        </TabsList>
      </Tabs>
      {!puedeVer ? null : datos.estado === "cargando" ? (
        <EstadoCargando etiqueta={t("restaurantes.automatizaciones.titulo")} />
      ) : datos.estado === "no_disponible" ? (
        <EstadoVacio icon={Sparkles} titulo={t("restaurantes.automatizaciones.noDisponibleTitulo")} mensaje={t("restaurantes.automatizaciones.noDisponible")} />
      ) : datos.estado === "error" ? (
        <EstadoError mensaje={datos.mensaje} onReintentar={recargar} />
      ) : (
        <Card>
          <CardContent className="p-0">
            <DataTable<Propuesta>
              etiqueta={t("restaurantes.automatizaciones.tabla")}
              filas={[...datos.datos]}
              obtenerId={(p) => p.id}
              atributosFila={(p) => ({ "data-propuesta": p.id, "data-tipo": p.tipo, "data-estado": p.estado })}
              vacio={
                vista === "pendientes"
                  ? { titulo: t("restaurantes.automatizaciones.vacioPendientes"), mensaje: t("restaurantes.automatizaciones.vacioPendientesMensaje") }
                  : { titulo: t("restaurantes.automatizaciones.vacioHistorial"), mensaje: "" }
              }
              paginacion={false}
              columnas={[
                {
                  id: "propuesta",
                  encabezado: t("restaurantes.automatizaciones.col.propuesta"),
                  principal: true,
                  celda: (p) => (
                    <div className="flex flex-col gap-0.5">
                      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t(`restaurantes.automatizaciones.tipo.${p.tipo}`)}</span>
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
                {
                  id: "acciones",
                  encabezado: "",
                  alinear: "right",
                  celda: (p) =>
                    p.estado !== "pendiente" ? null : p.nivel === "C" ? (
                      <span className="text-xs text-muted-foreground">{t("restaurantes.automatizaciones.nivel.C")}</span>
                    ) : (
                      <div className="flex justify-end gap-1.5">
                        <Button type="button" size="sm" variant="outline" disabled={decidiendo !== null} onClick={() => void decidir(p, "rechazar")} aria-label={t("restaurantes.automatizaciones.rechazarAria", { titulo: p.titulo })}>
                          {t("restaurantes.automatizaciones.rechazar")}
                        </Button>
                        <Button type="button" size="sm" loading={decidiendo === p.id} disabled={decidiendo !== null} onClick={() => void decidir(p, "aprobar")} aria-label={t("restaurantes.automatizaciones.aprobarAria", { titulo: p.titulo })}>
                          {t("restaurantes.automatizaciones.aprobar")}
                        </Button>
                      </div>
                    ),
                },
              ]}
            />
          </CardContent>
        </Card>
      )}
      {dialogo}
    </PageContainer>
  );
}
