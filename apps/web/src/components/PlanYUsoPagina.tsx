// Pagina "Plan y uso" de las 6 consolas (una sola pagina compartida, montada en el shell de cada vertical): mensajes del mes
// contra el tope del plan, estado de la prueba y acceso al portal de facturacion de Stripe. Todo sale de GET /billing/uso; el
// boton de facturacion llama a POST /billing/portal y, si el servidor dice que no esta disponible (sin llave de Stripe, sin
// suscripcion o sin permiso), se muestra DESHABILITADO con la explicacion real: nunca un boton que no hace nada.
import { useCallback, useEffect, useRef, useState } from "react";
import { CreditCard, ExternalLink } from "lucide-react";
import { Button, Card, EstadoCargando, EstadoError, PageContainer, PageHeader, StatusBadge, localeActivo, useT, useTituloBarra } from "@atiende/ui";
import { cuenta } from "@atiende/ui/i18n/cuenta";
import { BarraProgreso } from "./BarraProgreso.tsx";
import { PlanUsoError, abrirPortalFacturacion, leerPlanUso, numeroVisible } from "../lib/plan-uso-client.ts";
import type { PlanUso } from "../lib/plan-uso-client.ts";

type Fase = "cargando" | "error" | "listo" | "no-disponible";

function formatoMes(periodo: string): string {
  const [y, m] = periodo.split("-").map(Number);
  if (!y || !m || m > 12) return periodo;
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(localeActivo(), { month: "long", year: "numeric", timeZone: "UTC" });
}

function formatoFecha(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(localeActivo(), { day: "numeric", month: "long", year: "numeric" });
}

export interface PlanYUsoPaginaProps {
  readonly apiBaseUrl: string;
  readonly token: string;
}

export function PlanYUsoPagina({ apiBaseUrl, token }: PlanYUsoPaginaProps) {
  const t = useT(cuenta);
  useTituloBarra(t("cuenta.plan.titulo"), CreditCard);
  const [fase, setFase] = useState<Fase>("cargando");
  const [uso, setUso] = useState<PlanUso | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [abriendo, setAbriendo] = useState(false);
  const [errorPortal, setErrorPortal] = useState<string | null>(null);
  const tokenRef = useRef(token);
  tokenRef.current = token;

  const cargar = useCallback(async () => {
    setFase("cargando");
    setMensaje(null);
    try {
      const r = await leerPlanUso(fetch, apiBaseUrl, tokenRef.current);
      if (r.disponible) {
        setUso(r.uso);
        setFase("listo");
      } else {
        setMensaje(r.motivo);
        setFase("no-disponible");
      }
    } catch (err) {
      setMensaje(err instanceof PlanUsoError ? err.message : t("cuenta.plan.error"));
      setFase("error");
    }
  }, [apiBaseUrl, t]);

  useEffect(() => {
    if (token === "") return;
    void cargar();
  }, [cargar, token]);

  async function abrirPortal() {
    setAbriendo(true);
    setErrorPortal(null);
    try {
      const url = await abrirPortalFacturacion(fetch, apiBaseUrl, tokenRef.current);
      window.location.assign(url);
    } catch (err) {
      setErrorPortal(err instanceof PlanUsoError ? err.message : t("cuenta.plan.errorPortal"));
      setAbriendo(false);
    }
  }

  return (
    <PageContainer className="gap-3">
      <PageHeader titulo={t("cuenta.plan.titulo")} descripcion={t("cuenta.plan.descripcion")} />

      {fase === "cargando" && <EstadoCargando variante="tarjeta" etiqueta={t("cuenta.plan.cargando")} />}
      {fase === "error" && <EstadoError titulo={t("cuenta.plan.error")} mensaje={mensaje ?? undefined} onReintentar={() => void cargar()} compacto />}
      {fase === "no-disponible" && (
        <Card className="p-4">
          <p className="text-ui font-medium">{t("cuenta.plan.noDisponible")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{mensaje}</p>
        </Card>
      )}

      {fase === "listo" && uso && <ContenidoPlan uso={uso} abriendo={abriendo} errorPortal={errorPortal} onAbrirPortal={() => void abrirPortal()} />}
    </PageContainer>
  );
}

function ContenidoPlan({ uso, abriendo, errorPortal, onAbrirPortal }: { uso: PlanUso; abriendo: boolean; errorPortal: string | null; onAbrirPortal: () => void }) {
  const t = useT(cuenta);
  const { mensajes, prueba, plan, portal } = uso;
  const textoPrueba = prueba.diasRestantes === null || prueba.diasRestantes <= 0 ? t("cuenta.plan.pruebaHoy") : t("cuenta.plan.prueba", { count: prueba.diasRestantes });
  const pct = mensajes.limite !== null && mensajes.limite > 0 ? Math.round((mensajes.usado / mensajes.limite) * 100) : null;
  const tono = pct === null ? "primary" : pct > 100 ? "danger" : pct > 80 ? "warning" : "primary";
  return (
    <>
      <Card className="p-[18px]" data-testid="plan-mensajes">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-ui font-medium">{t("cuenta.plan.mensajesDe", { mes: formatoMes(uso.periodo) })}</p>
          {plan ? <StatusBadge tone="neutral" dot={false} className="text-xs">{plan.nombre}</StatusBadge> : <span className="text-xs text-faint">{t("cuenta.plan.sinPlan")}</span>}
        </div>
        <p className="mt-2 text-ui">
          <span className="font-medium">{numeroVisible(mensajes.usado)}</span>
          {mensajes.limite !== null ? <span className="text-muted-foreground">{t("cuenta.plan.de", { limite: numeroVisible(mensajes.limite) })}</span> : <span className="text-muted-foreground">{t("cuenta.plan.sinTope")}</span>}
        </p>
        {pct !== null && <BarraProgreso valor={pct} tono={tono} className="mt-2" aria-label={t("cuenta.plan.barra", { pct })} />}
        {mensajes.accion && mensajes.limite !== null && <p className="mt-2 text-xs text-muted-foreground">{t(`cuenta.plan.accion.${mensajes.accion}`)}</p>}
        {mensajes.excedente > 0 && (
          <p className="mt-1 text-xs text-destructive">
            {t("cuenta.plan.excedente", { count: mensajes.excedente, n: numeroVisible(mensajes.excedente) })}
          </p>
        )}
        {mensajes.proactivosOmitidos > 0 && (
          <p className="mt-1 text-xs text-warning">
            {t("cuenta.plan.omitidos", { count: mensajes.proactivosOmitidos, n: numeroVisible(mensajes.proactivosOmitidos) })}
          </p>
        )}
        <p className="mt-2 text-xs text-faint">{t("cuenta.plan.horaLocal")}</p>
      </Card>

      <div className="grid g2">
      <Card className="p-[18px]" data-testid="plan-prueba">
        <p className="text-ui font-medium">{t("cuenta.plan.estado")}</p>
        {prueba.activa && prueba.diasRestantes !== null ? (
          <p className="mt-1 text-xs text-muted-foreground">
            {prueba.terminaEn ? `${textoPrueba} (${formatoFecha(prueba.terminaEn)}).` : `${textoPrueba}.`}
          </p>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">{t("cuenta.plan.sinPrueba")}</p>
        )}
      </Card>

      <Card className="p-[18px]" data-testid="plan-facturacion">
        <p className="text-ui font-medium">{t("cuenta.plan.facturacion")}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t("cuenta.plan.facturacionNota")}</p>
        <div className="mt-2.5 flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" size="xs" onClick={onAbrirPortal} disabled={!portal.disponible || abriendo}>
            <ExternalLink className="size-[13px]" strokeWidth={1.75} />
            {t(abriendo ? "cuenta.plan.abriendo" : "cuenta.plan.administrar")}
          </Button>
          {!portal.disponible && portal.explicacion && <span className="text-xs text-muted-foreground">{portal.explicacion}</span>}
        </div>
        {errorPortal && (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {errorPortal}
          </p>
        )}
      </Card>
      </div>
    </>
  );
}
