// Horarios (rediseño estilo Skipper, 14-dic-2026; paridad Rappi N7): la semana de la sucursal activa de un vistazo (turnos por dia,
// cruces de medianoche) y sus puentes proximos, con el editor real de siempre (ReglasSucursal: horario, minimos, propina y puentes)
// debajo. Datos: GET/PUT .../admin/config/sucursales/:id/politica y GET/POST/DELETE .../admin/config/puentes (owner/admin, como el
// servidor). Sin horario cargado se dice tal cual.
import { useEffect, useState } from "react";
import { Lock } from "lucide-react";
import { Button, CargandoLogo, EstadoError, EstadoVacio, PageContainer, PageHeader, useT } from "@atiende/ui";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import { NOMBRES_DIAS, fetchPoliticaSucursal, fetchPuentes, type Puente, type TurnoHorario } from "../lib/modelo-pm-client.ts";
import { etiquetaFecha as fechaPuente } from "../cfo/filtros-url.ts";
import { ReglasSucursal } from "./ReglasSucursal.tsx";

const GESTION = new Set(["owner", "admin"]);
/** Lunes primero (0 = domingo en el contrato). */
const ORDEN_DIAS = [1, 2, 3, 4, 5, 6, 0] as const;

/** Turnos de un dia de la semana (puro: con test). */
export function turnosDelDia(horario: readonly TurnoHorario[], dia: number): readonly TurnoHorario[] {
  return horario.filter((h) => h.dias.includes(dia)).slice().sort((a, b) => a.abre.localeCompare(b.abre));
}

/** Puentes de la sucursal que aun no terminan, por fecha (puro: con test). `hoy` = AAAA-MM-DD. */
export function puentesProximos(puentes: readonly Puente[], branchId: string, hoy: string): readonly Puente[] {
  return puentes.filter((p) => p.branchId === branchId && p.fechaHasta >= hoy).slice().sort((a, b) => a.fechaDesde.localeCompare(b.fechaDesde));
}

function hoyLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

type Estado = { readonly fase: "cargando" } | { readonly fase: "error"; readonly mensaje: string } | { readonly fase: "ok"; readonly horario: readonly TurnoHorario[] | null; readonly puentes: readonly Puente[] };

export function HorariosPage({ apiBaseUrl, token, propertyId, role, nombreSucursal }: RestaurantesShellContext) {
  const t = useT(restaurantesEnVivo);
  const gestion = GESTION.has(role);
  const [estado, setEstado] = useState<Estado>({ fase: "cargando" });
  const [vuelta, setVuelta] = useState(0);
  const [editando, setEditando] = useState(false);

  useEffect(() => {
    if (!gestion) return undefined;
    let vivo = true;
    setEstado({ fase: "cargando" });
    Promise.all([fetchPoliticaSucursal(fetch, apiBaseUrl, token, propertyId, propertyId), fetchPuentes(fetch, apiBaseUrl, token, propertyId)])
      .then(([politica, puentes]) => vivo && setEstado({ fase: "ok", horario: politica.horario, puentes }))
      .catch((err: unknown) => vivo && setEstado({ fase: "error", mensaje: err instanceof Error ? err.message : String(err) }));
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, gestion, vuelta]);

  const hoyDia = new Date().getDay();
  const hoy = hoyLocal();

  return (
    <PageContainer padding="none" className="gap-3">
      <PageHeader
        titulo={`${t("restaurantes.enVivo.horarios.titulo")}${nombreSucursal ? ` · ${nombreSucursal}` : ""}`}
        descripcion={t("restaurantes.enVivo.horarios.descripcion")}
        acciones={
          gestion && estado.fase === "ok" ? (
            <Button
              type="button"
              variant={editando ? "outline" : "default"}
              size="sm"
              onClick={() => {
                if (editando) setVuelta((n) => n + 1);
                setEditando((e) => !e);
              }}
            >
              {t(editando ? "restaurantes.enVivo.horarios.cerrarEdicion" : "restaurantes.enVivo.horarios.editar")}
            </Button>
          ) : null
        }
      />
      {!gestion ? <EstadoVacio icon={Lock} titulo={t("restaurantes.enVivo.horarios.sinAcceso")} mensaje={t("restaurantes.enVivo.horarios.soloGestion")} /> : null}
      {gestion && estado.fase === "cargando" ? <CargandoLogo tamano="panel" etiqueta={t("restaurantes.enVivo.horarios.titulo")} /> : null}
      {gestion && estado.fase === "error" ? <EstadoError titulo={t("restaurantes.enVivo.horarios.error")} mensaje={estado.mensaje} onReintentar={() => setVuelta((n) => n + 1)} /> : null}
      {gestion && estado.fase === "ok" ? (
        <>
          <section aria-label={t("restaurantes.enVivo.horarios.semana")} className="flex flex-col gap-2">
            {estado.horario === null || estado.horario.length === 0 ? (
              <EstadoVacio variante="fila" compacto mensaje={t("restaurantes.enVivo.horarios.sinHorario")} />
            ) : (
              <ol className="m-0 grid list-none grid-cols-2 gap-2 p-0 sm:grid-cols-4 min-[1100px]:grid-cols-7 at-escalon" data-testid="horarios-semana">
                {ORDEN_DIAS.map((dia) => {
                  const turnos = turnosDelDia(estado.horario ?? [], dia);
                  const esHoy = dia === hoyDia;
                  return (
                    <li
                      key={dia}
                      aria-current={esHoy ? "date" : undefined}
                      className={`flex min-h-20 flex-col gap-1 rounded-2xl border bg-card p-3 ${esHoy ? "border-action" : "border-border"}`}
                    >
                      <span className="flex min-h-6 items-center justify-between text-xs font-semibold text-muted-foreground">
                        {NOMBRES_DIAS[dia]}
                        {esHoy ? <span className="rounded-full bg-soft px-2 py-0.5 text-primary-ink normal-case tracking-normal">{t("restaurantes.enVivo.horarios.hoy")}</span> : null}
                      </span>
                      {turnos.length === 0 ? (
                        <span className="text-sm text-muted-foreground">{t("restaurantes.enVivo.horarios.cerrado")}</span>
                      ) : (
                        turnos.map((h, i) => (
                          <span key={i} className="text-base font-semibold tabular-nums text-foreground">
                            {h.abre}–{h.cierra}
                            {h.cierra <= h.abre ? <sup title={t("restaurantes.enVivo.horarios.cruza")} className="ml-0.5 text-xs font-normal text-muted-foreground">+1</sup> : null}
                          </span>
                        ))
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
          <section aria-label={t("restaurantes.enVivo.horarios.puentes")} className="flex flex-col gap-2 card p-[18px]">
            <h2 className="sec-t">{t("restaurantes.enVivo.horarios.puentes")}</h2>
            {puentesProximos(estado.puentes, propertyId, hoy).length === 0 ? (
              <p className="m-0 text-ui text-muted-foreground">{t("restaurantes.enVivo.horarios.sinPuentes")}</p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-1 p-0" data-testid="horarios-puentes">
                {puentesProximos(estado.puentes, propertyId, hoy).map((p) => (
                  <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-2 px-1 py-1 text-sm">
                    <span className="font-semibold tabular-nums text-foreground">
                      {p.fechaDesde === p.fechaHasta ? fechaPuente(p.fechaDesde) : t("restaurantes.enVivo.horarios.rango", { desde: fechaPuente(p.fechaDesde), hasta: fechaPuente(p.fechaHasta) })}
                    </span>
                    <span className="text-muted-foreground">
                      {[p.horario.length === 0 ? t("restaurantes.enVivo.horarios.puenteCerrado") : p.horario.map((h) => `${h.abre}–${h.cierra}`).join(", "), p.motivo].filter(Boolean).join(" · ")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {editando ? <ReglasSucursal apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} branchId={propertyId} /> : null}
        </>
      ) : null}
    </PageContainer>
  );
}

