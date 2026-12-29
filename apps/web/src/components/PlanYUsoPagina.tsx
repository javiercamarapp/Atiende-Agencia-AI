// Pagina "Plan y uso" de las 6 consolas (una sola pagina compartida, montada en el shell de cada vertical): mensajes del mes
// contra el tope del plan, estado de la prueba y acceso al portal de facturacion de Stripe. Todo sale de GET /billing/uso; el
// boton de facturacion llama a POST /billing/portal y, si el servidor dice que no esta disponible (sin llave de Stripe, sin
// suscripcion o sin permiso), se muestra DESHABILITADO con la explicacion real: nunca un boton que no hace nada.
import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarClock, ExternalLink } from "lucide-react";
import { CreditCard } from "@atiende/ui/iconos";
import { AvisoFila, Button, Card, EstadoCargando, EstadoError, EstadoVacio, PageContainer, PageHeader, StatusBadge, Tarjeta, localeActivo, useT, useTituloBarra } from "@atiende/ui";
import { BarraPartes } from "@atiende/ui/plan/BarraPartes";
import { cuenta } from "@atiende/ui/i18n/cuenta";
import { SinPermiso } from "../verticals/restaurantes/components/SinPermiso.tsx";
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

/** Qué día del mes es hoy en la hora del negocio; `null` si el periodo ya no es el mes en curso o la zona no se reconoce. */
export function diaDelPeriodo(periodo: string, zonaHoraria: string, ahora: Date): { readonly dia: number; readonly dias: number } | null {
  try {
    const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: zonaHoraria, year: "numeric", month: "2-digit", day: "2-digit" }).format(ahora);
    if (hoy.slice(0, 7) !== periodo.slice(0, 7)) return null;
    const [y, m, dia] = hoy.split("-").map(Number) as [number, number, number];
    return { dia, dias: new Date(Date.UTC(y, m, 0)).getUTCDate() };
  } catch {
    return null;
  }
}

/** El servidor nombra la llave que falta («STRIPE_SECRET_KEY»): eso le sirve a soporte, no al dueño. */
const esTecnico = (texto: string): boolean => /[A-Z]{2,}_[A-Z_]{2,}/.test(texto);

export interface PlanYUsoPaginaProps {
  readonly apiBaseUrl: string;
  readonly token: string;
}

/** El plan y la facturación los ve quien es dueño o administra; a los demás la pantalla se los dice, aun entrando por la dirección. */
export function PlanYUsoRestaurantes({ role, ...props }: PlanYUsoPaginaProps & { readonly role: string }) {
  const t = useT(cuenta);
  if (role === "owner" || role === "admin") return <PlanYUsoPagina {...props} />;
  return (
    <PageContainer>
      <PageHeader titulo={t("cuenta.plan.titulo")} />
      <SinPermiso titulo={t("cuenta.plan.sinAcceso")} mensaje={t("cuenta.plan.soloAdministracion")} />
    </PageContainer>
  );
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
    <PageContainer>
      <PageHeader titulo={t("cuenta.plan.titulo")} descripcion={t("cuenta.plan.descripcion")} />

      {fase === "cargando" && <EstadoCargando variante="tarjeta" etiqueta={t("cuenta.plan.cargando")} />}
      {fase === "error" && <EstadoError titulo={t("cuenta.plan.error")} mensaje={mensaje ?? undefined} onReintentar={() => void cargar()} compacto />}
      {fase === "no-disponible" && (
        // El motivo del servidor puede ser técnico (llaves, migraciones): aquí se dice lo que le sirve al dueño.
        <EstadoVacio imagen="terminal" titulo={t("cuenta.plan.noDisponible")} mensaje={t("cuenta.plan.inactivo")} />
      )}

      {fase === "listo" && uso && <ContenidoPlan uso={uso} abriendo={abriendo} errorPortal={errorPortal} onAbrirPortal={() => void abrirPortal()} />}
    </PageContainer>
  );
}

function ContenidoPlan({ uso, abriendo, errorPortal, onAbrirPortal }: { uso: PlanUso; abriendo: boolean; errorPortal: string | null; onAbrirPortal: () => void }) {
  const t = useT(cuenta);
  const { mensajes, prueba, plan, portal } = uso;
  const textoPrueba = prueba.diasRestantes === null || prueba.diasRestantes <= 0 ? t("cuenta.plan.pruebaHoy") : t("cuenta.plan.prueba", { count: prueba.diasRestantes });
  const limite = mensajes.limite;
  // Dos hechos en la misma barra: lo usado del plan y lo que va del mes. Ninguno anticipa cómo termina.
  const hoy = diaDelPeriodo(uso.periodo, uso.zonaHoraria, new Date());
  const pct = mensajes.limite !== null && mensajes.limite > 0 ? Math.round((mensajes.usado / mensajes.limite) * 100) : null;
  return (
    <>
      {prueba.activa && prueba.diasRestantes !== null ? (
        <AvisoFila icono={CalendarClock} data-testid="plan-prueba">
          {prueba.terminaEn ? `${textoPrueba} (${formatoFecha(prueba.terminaEn)}).` : `${textoPrueba}.`}
        </AvisoFila>
      ) : null}
      <div className="grid g21 items-start">
      <div data-testid="plan-mensajes">
        <Tarjeta titulo={t("cuenta.plan.mensajesDe", { mes: formatoMes(uso.periodo) })} accion={<span className="text-xs">{plan ? plan.nombre : t("cuenta.plan.sinPlan")}</span>}>
          <p className="m-0 flex flex-wrap items-baseline gap-x-2">
            <b className="cifra-g kpi-v">{numeroVisible(mensajes.usado)}</b>
            <span>{mensajes.limite !== null ? t("cuenta.plan.de", { limite: numeroVisible(mensajes.limite) }) : t("cuenta.plan.sinTope")}</span>
          </p>
          {!plan && <p className="m-0 mt-1 text-sm text-muted-foreground">{t("cuenta.plan.loActiva")}</p>}
          {pct !== null && limite !== null && (
            <div className="mt-4">
              <BarraPartes
                total={Math.max(limite, mensajes.usado)}
                partes={[
                  { id: "usados", etiqueta: mensajes.usado > limite ? t("cuenta.plan.delPlan") : t("cuenta.plan.usados", { pct }), valor: Math.min(mensajes.usado, limite), tono: "acento" },
                  { id: "quedan", etiqueta: t("cuenta.plan.quedan"), valor: Math.max(0, limite - mensajes.usado), tono: "contorno" },
                  { id: "arriba", etiqueta: t("cuenta.plan.arriba"), valor: Math.max(0, mensajes.usado - limite), tono: "peligro" },
                ]}
                marca={hoy ? { valor: (limite * hoy.dia) / hoy.dias, etiqueta: t("cuenta.plan.hoy", hoy) } : undefined}
                texto={`${t("cuenta.plan.barra", { pct })}${hoy ? `. ${t("cuenta.plan.hoy", hoy)}` : ""}`}
              />
            </div>
          )}
          {mensajes.excedente > 0 && (
            <p className="m-0 mt-3">
              <StatusBadge tone="danger">{t("cuenta.plan.excedente", { count: mensajes.excedente, n: numeroVisible(mensajes.excedente) })}</StatusBadge>
            </p>
          )}
          {mensajes.proactivosOmitidos > 0 && (
            <p className="m-0 mt-2">
              <StatusBadge tone="warning">{t("cuenta.plan.omitidos", { count: mensajes.proactivosOmitidos, n: numeroVisible(mensajes.proactivosOmitidos) })}</StatusBadge>
            </p>
          )}
          {mensajes.accion && mensajes.limite !== null && <p className="m-0 mt-3 text-xs">{t(`cuenta.plan.accion.${mensajes.accion}`)}</p>}
          <p className="m-0 mt-1 text-xs">{t("cuenta.plan.horaLocal")}</p>
        </Tarjeta>
      </div>

      <Card className="p-[18px]" data-testid="plan-facturacion">
        <p className="text-ui font-medium">{t("cuenta.plan.facturacion")}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t("cuenta.plan.facturacionNota")}</p>
        <div className="mt-2.5 flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" size="xs" className="max-md:h-11" onClick={onAbrirPortal} disabled={!portal.disponible || abriendo}>
            <ExternalLink className="size-[13px]" strokeWidth={1.75} />
            {t(abriendo ? "cuenta.plan.abriendo" : "cuenta.plan.administrar")}
          </Button>
          {!portal.disponible && portal.explicacion && <span className="text-xs text-muted-foreground">{esTecnico(portal.explicacion) ? t("cuenta.plan.noDisponible") : portal.explicacion}</span>}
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
