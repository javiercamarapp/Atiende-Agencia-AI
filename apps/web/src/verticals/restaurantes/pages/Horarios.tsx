// Horarios (rediseño estilo Skipper, 14-dic-2026; paridad Rappi N7): la semana de la sucursal activa de un vistazo (turnos por dia,
// cruces de medianoche) y sus puentes proximos, con el editor real de siempre (ReglasSucursal: horario, minimos, propina y puentes)
// debajo. Datos: GET/PUT .../admin/config/sucursales/:id/politica y GET/POST/DELETE .../admin/config/puentes (owner/admin, como el
// servidor). Sin horario cargado se dice tal cual.
import { useEffect, useState } from "react";
import { Button, CargandoLogo, EstadoError, FilasEje, PageContainer, PageHeader, Rejilla, Tarjeta, useT, type FilaEje, horaReloj } from "@atiende/ui";
import { SinAcceso } from "@atiende/ui/plan/SinAcceso";
import { Link } from "react-router-dom";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";
import { restaurantesSucursales } from "@atiende/ui/i18n/restaurantes/sucursales";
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

/** "HH:MM" -> horas del dia (13.5). */
const enHoras = (hora: string): number => {
  const [h, m] = hora.split(":").map(Number);
  return (h ?? 0) + (m ?? 0) / 60;
};
const cruza = (t: TurnoHorario): boolean => t.cierra <= t.abre;

/** Hora del eje para un último pedido: antes de la apertura es de la madrugada, y ahí se dibuja (al día siguiente). */
interface MarcaUltimo {
  readonly hora: number;
  readonly deManana: boolean;
  readonly tipo: "punto" | "hueco";
  readonly etiqueta: string;
}
function ultimosDe(h: TurnoHorario, textos: TextosSemana): readonly MarcaUltimo[] {
  return ([["ultimoPedidoDomicilio", "punto", textos.ultimoDomicilio], ["ultimoPedidoRecoger", "hueco", textos.ultimoRecoger]] as const).flatMap(([campo, tipo, rotulo]) => {
    const v = h[campo];
    return v ? [{ hora: enHoras(v), deManana: cruza(h) && v < h.abre, tipo, etiqueta: `${rotulo}: ${horaReloj(v)}` }] : [];
  });
}

export interface TextosSemana {
  readonly cerrado: string;
  readonly ultimoDomicilio: string;
  readonly ultimoRecoger: string;
  readonly nombre: (dia: number) => string;
}

/**
 * La semana sobre un eje de 0 a 24 h (puro: con test). Lo que pasa de medianoche se dibuja donde ocurre: al inicio del dia siguiente. En acento va hoy;
 * mientras se edita (`enfocado`), el turno que se está tocando.
 */
export function filasDeSemana(horario: readonly TurnoHorario[], hoy: number, textos: TextosSemana, enfocado: number | null = null): readonly FilaEje[] {
  const elegido = enfocado === null ? null : (horario[enfocado] ?? null);
  return ORDEN_DIAS.map((dia) => {
    const turnos = turnosDelDia(horario, dia);
    const deAyer = turnosDelDia(horario, (dia + 6) % 7).filter((h) => cruza(h) && enHoras(h.cierra) > 0);
    const tono = (h: TurnoHorario, delDia: boolean) => (elegido ? (h === elegido ? "acento" : "suave") : delDia && dia === hoy ? "acento" : "suave");
    return {
      id: String(dia),
      etiqueta: textos.nombre(dia),
      texto: turnos.length === 0 ? textos.cerrado : turnos.map((h) => `${horaReloj(h.abre)} – ${horaReloj(h.cierra)}${cruza(h) ? " +1" : ""}`).join(", "),
      resaltada: dia === hoy,
      tramos: [
        ...deAyer.map((h) => ({ desde: 0, hasta: enHoras(h.cierra), tono: tono(h, false) as "acento" | "suave" })),
        ...turnos.map((h) => ({ desde: enHoras(h.abre), hasta: cruza(h) ? 24 : enHoras(h.cierra), tono: tono(h, true) as "acento" | "suave" })),
      ],
      marcas: [
        ...deAyer.flatMap((h) => ultimosDe(h, textos).filter((m) => m.deManana)),
        ...turnos.flatMap((h) => ultimosDe(h, textos).filter((m) => !m.deManana)),
      ].map((m) => ({ valor: m.hora, tipo: m.tipo, etiqueta: m.etiqueta })),
    };
  });
}
const CORTES = [0, 6, 12, 18, 24];

/** Puentes de la sucursal que aun no terminan, por fecha (puro: con test). `hoy` = AAAA-MM-DD. */
export function puentesProximos(puentes: readonly Puente[], branchId: string, hoy: string): readonly Puente[] {
  return puentes.filter((p) => p.branchId === branchId && p.fechaHasta >= hoy).slice().sort((a, b) => a.fechaDesde.localeCompare(b.fechaDesde));
}

function hoyLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

type Estado = { readonly fase: "cargando" } | { readonly fase: "error"; readonly mensaje: string } | { readonly fase: "ok"; readonly horario: readonly TurnoHorario[] | null; readonly puentes: readonly Puente[] };

export function HorariosPage({ apiBaseUrl, token, propertyId, role, orgSlug, nombreSucursal }: RestaurantesShellContext) {
  const t = useT(restaurantesEnVivo, restaurantesSucursales);
  const gestion = GESTION.has(role);
  const [estado, setEstado] = useState<Estado>({ fase: "cargando" });
  const [vuelta, setVuelta] = useState(0);
  const [editando, setEditando] = useState(false);
  /** Los turnos como se van escribiendo; `null` = lo guardado. */
  const [borrador, setBorrador] = useState<{ readonly turnos: readonly TurnoHorario[]; readonly enfocado: number | null } | null>(null);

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
  const guardado = estado.fase === "ok" ? (estado.horario ?? []) : [];
  const horario = borrador?.turnos.filter((h) => h.abre && h.cierra) ?? guardado;
  const enfocado = borrador?.enfocado == null ? null : horario.indexOf(borrador.turnos[borrador.enfocado]!);
  const siempreAbierta = horario.length === 0;
  const conUltimos = horario.some((h) => h.ultimoPedidoDomicilio || h.ultimoPedidoRecoger);
  /** Sin horario la semana va llena: así es como cuenta hoy la sucursal. */
  const TODO_EL_DIA: TurnoHorario = { dias: [0, 1, 2, 3, 4, 5, 6], abre: "00:00", cierra: "00:00" };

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
              onClick={() => {
                if (editando) setVuelta((n) => n + 1);
                setBorrador(null);
                setEditando((e) => !e);
              }}
            >
              {t(editando ? "restaurantes.enVivo.horarios.cerrarEdicion" : "restaurantes.enVivo.horarios.editar")}
            </Button>
          ) : null
        }
      />
      {!gestion ? (
        <SinAcceso
          titulo={t("restaurantes.enVivo.horarios.sinAcceso")}
          mensaje={t("restaurantes.enVivo.horarios.soloGestion")}
          accion={
            <Button asChild variant="outline" className="max-md:h-11">
              <Link to={`/restaurantes/${orgSlug}`}>{t("restaurantes.sucursales.horarios.irInicio")}</Link>
            </Button>
          }
        />
      ) : null}
      {gestion && estado.fase === "cargando" ? <CargandoLogo tamano="panel" etiqueta={t("restaurantes.enVivo.horarios.titulo")} /> : null}
      {gestion && estado.fase === "error" ? <EstadoError titulo={t("restaurantes.enVivo.horarios.error")} mensaje={estado.mensaje} onReintentar={() => setVuelta((n) => n + 1)} /> : null}
      {gestion && estado.fase === "ok" ? (
        <>
          <Rejilla cols="g21">
              <Tarjeta titulo={t("restaurantes.enVivo.horarios.semana")}>
                <div data-testid="horarios-semana" data-borrador={borrador ? true : undefined}>
                  {siempreAbierta ? (
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                      <p className="m-0 text-base font-semibold text-foreground">{t("restaurantes.sucursales.horarios.siempreAbierta")}</p>
                      {editando ? null : (
                        <Button type="button" className="max-md:h-11" onClick={() => setEditando(true)}>
                          {t("restaurantes.sucursales.horarios.poner")}
                        </Button>
                      )}
                    </div>
                  ) : null}
                  <FilasEje
                    aria={t("restaurantes.sucursales.horarios.eje")}
                    min={0}
                    max={24}
                    cortes={CORTES.map((h) => ({ valor: h, texto: horaReloj(h) }))}
                    filas={filasDeSemana(
                      siempreAbierta ? [TODO_EL_DIA] : horario,
                      siempreAbierta ? -1 : hoyDia,
                      {
                        cerrado: t("restaurantes.enVivo.horarios.cerrado"),
                        ultimoDomicilio: t("restaurantes.sucursales.horarios.ultimoDomicilio"),
                        ultimoRecoger: t("restaurantes.sucursales.horarios.ultimoRecoger"),
                        nombre: (d) => (d === hoyDia ? t("restaurantes.sucursales.horarios.diaHoy", { dia: NOMBRES_DIAS[d]! }) : NOMBRES_DIAS[d]!),
                      },
                      enfocado,
                    ).map((f) => (siempreAbierta ? { ...f, texto: t("restaurantes.sucursales.horarios.todoElDia") } : f))}
                  />
                  <p className="mb-0 mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground empty:hidden">
                    {!siempreAbierta && horario.some(cruza) ? <span>{t("restaurantes.sucursales.horarios.notaCruza")}</span> : null}
                    {conUltimos ? (
                      <>
                        <span className="inline-flex items-center gap-1.5">
                          <i aria-hidden="true" className="size-2 rounded-full bg-primary" />
                          {t("restaurantes.sucursales.horarios.ultimoDomicilio")}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <i aria-hidden="true" className="size-2 rounded-full border-2 border-primary bg-card" />
                          {t("restaurantes.sucursales.horarios.ultimoRecoger")}
                        </span>
                      </>
                    ) : null}
                  </p>
                </div>
              </Tarjeta>
            <Tarjeta className={editando ? "max-[1180px]:hidden" : undefined} titulo={t("restaurantes.enVivo.horarios.puentes")}>
                {puentesProximos(estado.puentes, propertyId, hoy).length === 0 ? (
                  <p className="m-0 text-ui text-muted-foreground">{t("restaurantes.enVivo.horarios.sinPuentes")}</p>
                ) : (
                  <ul className="m-0 flex list-none flex-col gap-1 p-0" data-testid="horarios-puentes">
                    {puentesProximos(estado.puentes, propertyId, hoy).map((p) => (
                      <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-2 py-1 text-sm">
                        <span className="font-semibold tabular-nums text-foreground">
                          {p.fechaDesde === p.fechaHasta ? fechaPuente(p.fechaDesde) : t("restaurantes.enVivo.horarios.rango", { desde: fechaPuente(p.fechaDesde), hasta: fechaPuente(p.fechaHasta) })}
                        </span>
                        <span className="text-muted-foreground">
                          {[p.horario.length === 0 ? t("restaurantes.enVivo.horarios.puenteCerrado") : p.horario.map((h) => `${horaReloj(h.abre)} – ${horaReloj(h.cierra)}`).join(", "), p.motivo].filter(Boolean).join(" · ")}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
            </Tarjeta>
          </Rejilla>
          {editando ? (
            <div className="card px-[18px] pb-[18px] [&>*:first-child]:border-t-0">
              <ReglasSucursal apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} branchId={propertyId} alEditarTurnos={(turnos, foco) => setBorrador({ turnos, enfocado: foco })} />
            </div>
          ) : null}
        </>
      ) : null}
    </PageContainer>
  );
}

