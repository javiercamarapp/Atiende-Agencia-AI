// Banner de plan en la consola (se monta una sola vez en VerticalShellConectado): avisa del fin de prueba a
// 7 dias o menos y del 80 % / tope de mensajes del plan, con enlace a "Plan y uso". Los datos son reales (GET /billing/uso); sin
// datos, sin permiso o con la base sin migrar NO muestra nada (nunca un aviso de adorno). Cada aviso se puede cerrar por sesion.
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { AvisoPagina, Button, Callout, useT } from "@atiende/ui";
import { cuenta } from "@atiende/ui/i18n/cuenta";
import { avisosDePlan, leerPlanUso } from "../lib/plan-uso-client.ts";
import type { PlanUso } from "../lib/plan-uso-client.ts";

const CLAVE_CERRADOS = "atiende:banner-plan-cerrados";

function leerCerrados(): readonly string[] {
  try {
    const crudo = window.sessionStorage.getItem(CLAVE_CERRADOS);
    const lista: unknown = crudo ? JSON.parse(crudo) : [];
    return Array.isArray(lista) ? lista.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function guardarCerrados(lista: readonly string[]): void {
  try {
    window.sessionStorage.setItem(CLAVE_CERRADOS, JSON.stringify(lista));
  } catch {
    // sin almacenamiento: el aviso reaparece al recargar, nada mas
  }
}

/** Último uso leído en esta pestaña: el aviso ya está en su lugar al cambiar de pantalla y el plan no se consulta en cada clic. */
let ultimo: { readonly token: string; readonly leidoAt: number; readonly uso: PlanUso } | null = null;
export const VIGENCIA_PLAN_MS = 60_000;

export interface BannerPlanProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  /** Ruta de la pantalla "Plan y uso" de la vertical (`/<vertical>/<orgSlug>/plan`). */
  readonly planHref: string;
  /** Quien no administra la cuenta ve el aviso sin el botón: la pantalla del plan no es para su rol. */
  readonly conEnlace?: boolean;
}

export function BannerPlan({ apiBaseUrl, token, planHref, conEnlace = true }: BannerPlanProps) {
  const t = useT(cuenta);
  const [uso, setUso] = useState<PlanUso | null>(() => (ultimo?.token === token ? ultimo.uso : null));
  const [cerrados, setCerrados] = useState<readonly string[]>(() => leerCerrados());
  const { pathname } = useLocation();

  useEffect(() => {
    if (token === "" || (ultimo?.token === token && Date.now() - ultimo.leidoAt < VIGENCIA_PLAN_MS)) return;
    let vigente = true;
    leerPlanUso(fetch, apiBaseUrl, token)
      .then((r) => {
        if (!r.disponible) return;
        ultimo = { token, leidoAt: Date.now(), uso: r.uso };
        if (vigente) setUso(r.uso);
      })
      .catch(() => {
        // Sin datos no se muestra nada: el banner solo existe cuando hay algo real que avisar.
      });
    return () => {
      vigente = false;
    };
  }, [apiBaseUrl, token]);

  // En la propia pantalla Plan y uso el banner sobra: ahi esta el detalle.
  const visibles = pathname === planHref || uso === null ? [] : avisosDePlan(uso).filter((a) => !cerrados.includes(a.clave));
  if (visibles.length === 0) return null;

  // Debajo del encabezado de la pantalla (ranura de avisos), no entre el antetitulo y el contenido (auditoria R2 #5).
  return (
    <AvisoPagina>
      <div className="mb-3 space-y-2" data-testid="banner-plan">
        {visibles.map((a) => (
          <Callout
            key={a.clave}
            tone={a.tono}
            titulo={a.titulo}
            accion={
              conEnlace ? (
                <Button asChild variant="outline" size="xs">
                  <Link to={planHref}>{t("cuenta.plan.ver")}</Link>
                </Button>
              ) : undefined
            }
            onDismiss={() => {
              const siguiente = [...cerrados, a.clave];
              setCerrados(siguiente);
              guardarCerrados(siguiente);
            }}
          >
            {a.detalle}
          </Callout>
        ))}
      </div>
    </AvisoPagina>
  );
}
