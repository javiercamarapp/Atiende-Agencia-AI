// R-21: turnos de personal por sucursal (PM trabaja 12 pm-1 am con doble turno) y quien esta de guardia ahora.
// Todo el personal con acceso lo VE; solo owner/admin lo edita (el servidor re-valida: STAFF_INVITE_ROLES).
// Quien cubre cada turno sale del staff de la organizacion (`fetchOrgMembers`, owner/admin) con acceso a esta sucursal.
import { useEffect, useMemo, useRef, useState } from "react";
import { Pencil } from "@atiende/ui/iconos";
import { BarraGuardar, Button, Checkbox, EstadoCargando, EstadoError, EstadoVacio, Input, PageContainer, PageHeader, StatusBadge, Tarjeta, cn, traductorActivo, useT, horaReloj } from "@atiende/ui";
import { restaurantesTurnos } from "@atiende/ui/i18n/restaurantes/turnos";
import { SemanaGuardias, type TramoGuardia } from "@atiende/ui/plan/SemanaGuardias";
import { fetchOrgMembers } from "../lib/staff-client.ts";
import type { OrgMember } from "../lib/staff-client.ts";
import { fetchTurnos, guardarTurnos } from "../lib/conversaciones-client.ts";
import type { CoberturaWire, TurnoWire } from "../lib/conversaciones-client.ts";
import { iniciales } from "../lib/iniciales.ts";
import { SEMANA, deMin, diasSinCubrir, huecosDe, jornada, ratoDe, turnoParaHueco, type Rato } from "../lib/semana-turnos.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

const EDITAN = new Set(["owner", "admin"]);
const MAX_TURNOS = 4;
const trTurnos = traductorActivo(restaurantesTurnos);

/** Doble turno de PM por omision: 12:00-18:00 y 18:00-01:00 todos los dias. El nombre es un dato del negocio que se guarda: no se traduce. */
const TURNOS_SUGERIDOS: readonly TurnoWire[] = [
  { nombre: "Turno 1", dias: [0, 1, 2, 3, 4, 5, 6], inicia: "12:00", termina: "18:00", miembros: [] }, // i18n-ignorar
  { nombre: "Turno 2", dias: [0, 1, 2, 3, 4, 5, 6], inicia: "18:00", termina: "01:00", miembros: [] }, // i18n-ignorar
];

function mensaje(err: unknown, porDefecto: string): string {
  return err instanceof Error ? err.message : porDefecto;
}

/** Primer "Turno N" libre (N desde `turnos.length + 1`): un nombre repetido lo rechaza el servidor (QA-restaurantes-R1-botones-08). */
export function nombreTurnoLibre(turnos: readonly Pick<TurnoWire, "nombre">[]): string {
  const usados = new Set(turnos.map((t) => t.nombre.trim().toLowerCase()));
  let n = turnos.length + 1;
  while (usados.has(`turno ${n}`)) n += 1;
  return `Turno ${n}`; // i18n-ignorar (dato del negocio que se guarda)
}

/** Mismas reglas que `validarTurnos` del servidor, para avisar en el cliente sin mandar un guardado que se sabe invalido
 * (QA-restaurantes-R1-botones-05). `null` = valido. */
export function validarTurnosLocal(turnos: readonly TurnoWire[]): string | null {
  const nombres = new Set<string>();
  for (const [i, t] of turnos.entries()) {
    const n = i + 1;
    const nombre = t.nombre.trim();
    if (nombre.length < 1 || nombre.length > 60) return trTurnos("restaurantes.turnos.error.nombre", { n: String(n) });
    if (nombres.has(nombre.toLowerCase())) return trTurnos("restaurantes.turnos.error.repetido", { nombre });
    nombres.add(nombre.toLowerCase());
    if (t.dias.length < 1) return trTurnos("restaurantes.turnos.error.dias", { nombre });
    if (!t.inicia || !t.termina) return trTurnos("restaurantes.turnos.error.horas", { nombre });
    if (t.inicia === t.termina) return trTurnos("restaurantes.turnos.error.iguales", { nombre });
  }
  return null;
}

const comparable = (turnos: readonly TurnoWire[]): string => JSON.stringify(turnos.map((tu) => [tu.nombre, tu.inicia, tu.termina, [...tu.dias].sort(), tu.miembros.map((m) => m.userId)]));

/** «a la 1 a.m.» y «a las 6 p.m.»: el artículo depende de la hora. */
const claveHasta = (hhmm: string) => (Number(hhmm.slice(0, 2)) % 12 === 1 ? ("restaurantes.turnos.hastaLa1" as const) : ("restaurantes.turnos.hastaLas" as const));

export function TurnosPage({ apiBaseUrl, token, propertyId, role, staffFullName, staffEmail }: RestaurantesShellContext) {
  const t = useT(restaurantesTurnos);
  const puedeEditar = EDITAN.has(role);
  const [turnos, setTurnos] = useState<readonly TurnoWire[] | null>(null);
  /** Lo que está guardado: si lo que se ve difiere, aparece la barra de guardar. */
  const [guardados, setGuardados] = useState<readonly TurnoWire[]>([]);
  const [editando, setEditando] = useState<number | null>(null);
  const [cobertura, setCobertura] = useState<CoberturaWire | null>(null);
  const [ahora, setAhora] = useState<{ readonly dia: number; readonly minutos: number } | null>(null);
  const [disponible, setDisponible] = useState(true);
  const [personal, setPersonal] = useState<readonly OrgMember[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ readonly tipo: "ok" | "error"; readonly texto: string } | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelado = false;
    (async () => {
      try {
        const r = await fetchTurnos(fetch, apiBaseUrl, token, propertyId);
        if (cancelado) return;
        setTurnos(r.turnos);
        setGuardados(r.turnos);
        setCobertura(r.cobertura);
        setAhora(r.ahora ?? null);
        setDisponible(r.disponible);
        setError(null);
        if (puedeEditar) {
          try {
            const m = await fetchOrgMembers(fetch, apiBaseUrl, token, propertyId);
            if (!cancelado) setPersonal(m.filter((x) => x.verticalRole !== "repartidor" && (x.propertyIds === null || x.propertyIds.includes(propertyId))));
          } catch {
            if (!cancelado) setPersonal([]);
          }
        }
      } catch (err) {
        if (!cancelado) setError(mensaje(err, t("restaurantes.turnos.error.cargar")));
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, puedeEditar, version]);

  /** Todo cambio en la pantalla quita el aviso anterior: ya no habla de lo que se ve. */
  function editar(cambio: (actual: readonly TurnoWire[]) => readonly TurnoWire[]) {
    setAviso(null);
    setTurnos((actual) => cambio(actual ?? []));
  }

  function cambiar(i: number, parche: Partial<TurnoWire>) {
    editar((actual) => actual.map((tu, j) => (j === i ? { ...tu, ...parche } : tu)));
  }

  function alternarMiembro(i: number, userId: string) {
    const tu = turnos?.[i];
    if (!tu) return;
    const ya = tu.miembros.some((m) => m.userId === userId);
    const miembros = ya ? tu.miembros.filter((m) => m.userId !== userId) : [...tu.miembros, { userId, orden: tu.miembros.length + 1 }];
    cambiar(i, { miembros: miembros.map((m, k) => ({ ...m, orden: k + 1 })) });
  }

  async function guardar() {
    if (!turnos) return;
    const invalido = validarTurnosLocal(turnos);
    if (invalido) {
      setAviso({ tipo: "error", texto: invalido });
      return;
    }
    setGuardando(true);
    setAviso(null);
    try {
      await guardarTurnos(fetch, apiBaseUrl, token, propertyId, turnos);
      setAviso({ tipo: "ok", texto: t("restaurantes.turnos.guardados") });
      setEditando(null);
      setVersion((n) => n + 1);
    } catch (err) {
      setAviso({ tipo: "error", texto: mensaje(err, t("restaurantes.turnos.error.guardar")) });
    } finally {
      setGuardando(false);
    }
  }

  const sucio = turnos !== null && comparable(turnos) !== comparable(guardados);
  const sinCubrir = useMemo(() => diasSinCubrir(turnos ?? []), [turnos]);
  const nombreDe = (m: TurnoWire["miembros"][number]): string => {
    const p = personal.find((x) => x.id === m.userId);
    return m.nombre ?? (p ? p.fullName || p.email : t("restaurantes.turnos.sinNombre"));
  };
  const largo = (d: number) => t(`restaurantes.turnos.largo.${d as (typeof SEMANA)[number]}` as const);
  const reloj = (min: number) => horaReloj(deMin(min));
  const lista = turnos ?? [];

  /** Lo que se dibuja: un tramo por turno y día, y los ratos en que nadie contesta. */
  const tramos = useMemo((): readonly TramoGuardia[] => {
    const deTurnos = lista.flatMap((tu, i) => {
      const rato = ratoDe(tu);
      if (!rato) return [];
      return tu.dias.map((d): TramoGuardia => {
        const quienes = tu.miembros.map(nombreDe);
        const titulo = quienes[0] ?? t("restaurantes.turnos.sinAsignarCorto");
        const detalle = quienes.length > 1 ? t("restaurantes.turnos.yMas", { n: quienes.length - 1 }) : quienes.length === 0 ? tu.nombre : undefined;
        return {
          id: `turno:${i}:${d}`,
          dia: SEMANA.indexOf(d as (typeof SEMANA)[number]),
          ...rato,
          tipo: quienes.length > 0 ? "turno" : "vacio",
          titulo,
          ...(detalle ? { detalle } : {}),
          ...(quienes[0] ? { iniciales: iniciales(quienes[0]) } : {}),
          mio: tu.miembros.some((m) => (personal.find((x) => x.id === m.userId)?.email ?? null) === staffEmail || (Boolean(staffFullName) && nombreDe(m) === staffFullName)),
          aria: t("restaurantes.turnos.aria.turno", { dia: largo(d), turno: tu.nombre || t("restaurantes.turnos.sinNombre"), desde: reloj(rato.desde), hasta: reloj(rato.hasta), quien: quienes.join(", ") || t("restaurantes.turnos.sinAsignarCorto") }),
        };
      });
    });
    const huecos = SEMANA.flatMap((d, lugar) => {
      const vacios = lista.filter((tu) => tu.miembros.length === 0 && tu.dias.includes(d)).flatMap((tu) => ratoDe(tu) ?? []);
      const sinNadie = sinCubrir.includes(d);
      const ratos: readonly Rato[] = sinNadie ? [jornada(lista)].flatMap((x) => x ?? []) : huecosDe(lista, d);
      return ratos.flatMap((h): readonly TramoGuardia[] => {
        // Un turno sin nadie ya dibuja ese rato: no se pinta dos veces.
        if (vacios.some((v) => v.desde <= h.desde && v.hasta >= h.hasta) && !sinNadie) return [];
        const p = { dia: largo(d), desde: reloj(h.desde), hasta: reloj(h.hasta) };
        return [{ id: `hueco:${d}:${h.desde}:${h.hasta}`, dia: lugar, ...h, tipo: sinNadie ? "descubierto" : "hueco", titulo: t(sinNadie ? "restaurantes.turnos.sinCubrir" : "restaurantes.turnos.hueco"), aria: t(puedeEditar ? "restaurantes.turnos.aria.cubrir" : "restaurantes.turnos.aria.hueco", p) }];
      });
    });
    return [...deTurnos, ...huecos];
  }, [lista, personal, sinCubrir, puedeEditar, staffEmail, staffFullName, t]);

  /** Tocar un bloque edita su turno; tocar un hueco abre el editor con ese día ya puesto. */
  function elegirTramo(tramo: TramoGuardia) {
    const [clase, a, b, c] = tramo.id.split(":");
    if (clase === "turno") {
      setEditando(Number(a));
      return;
    }
    const d = Number(a);
    const hueco = { desde: Number(b), hasta: Number(c) };
    const mismo = turnoParaHueco(lista, hueco);
    if (mismo !== null) {
      if (!lista[mismo]!.dias.includes(d)) cambiar(mismo, { dias: [...lista[mismo]!.dias, d].sort((x, y) => x - y) });
      setEditando(mismo);
      return;
    }
    if (lista.length >= MAX_TURNOS) {
      setAviso({ tipo: "error", texto: t("restaurantes.turnos.error.maximo", { n: MAX_TURNOS }) });
      return;
    }
    setEditando(lista.length);
    editar((x) => [...x, { nombre: nombreTurnoLibre(x), dias: [d], inicia: deMin(hueco.desde), termina: deMin(hueco.hasta), miembros: [] }]);
  }

  const agregar = (
    <Button
      variant="outline"
      onClick={() => {
        setEditando((turnos ?? []).length);
        editar((a) => [...a, a.length === 0 ? TURNOS_SUGERIDOS[0]! : { nombre: nombreTurnoLibre(a), dias: [0, 1, 2, 3, 4, 5, 6], inicia: "12:00", termina: "18:00", miembros: [] }]);
      }}
    >
      {t("restaurantes.turnos.agregar")}
    </Button>
  );
  const enEdicion = editando !== null ? turnos?.[editando] : undefined;

  return (
    <PageContainer padding="none">
      <PageHeader titulo={t("restaurantes.turnos.titulo")} descripcion={t("restaurantes.turnos.descripcion")} />

      {error && <EstadoError mensaje={error} onReintentar={() => setVersion((n) => n + 1)} />}
      {!error && turnos === null && <EstadoCargando lineas={3} />}
      {!error && turnos && !disponible && <EstadoVacio imagen="calendario" titulo={t("restaurantes.turnos.noDisponible.titulo")} mensaje={t("restaurantes.turnos.noDisponible.mensaje")} />}

      {!error && turnos && disponible && (
        <>
          {cobertura ? <ContestaAhora cobertura={cobertura} /> : null}

          {turnos.length === 0 ? (
            <Tarjeta etiqueta={t("restaurantes.turnos.semana")}>
              <EstadoVacio
                imagen="calendario"
                titulo={t("restaurantes.turnos.vacio.titulo")}
                mensaje={puedeEditar ? t("restaurantes.turnos.vacio.editar") : t("restaurantes.turnos.vacio.leer")}
                accion={
                  puedeEditar ? (
                    <span className="flex flex-wrap justify-center gap-2">
                      <Button onClick={() => editar(() => TURNOS_SUGERIDOS)}>{t("restaurantes.turnos.usarDoble")}</Button>
                      {agregar}
                    </span>
                  ) : undefined
                }
              />
            </Tarjeta>
          ) : (
            <Tarjeta titulo={t("restaurantes.turnos.semana")} accion={puedeEditar && turnos.length < MAX_TURNOS ? agregar : undefined}>
              <SemanaGuardias
                dias={SEMANA.map((d) => ({ corto: t(`restaurantes.turnos.dia.${d}` as const), largo: largo(d), letra: t(`restaurantes.turnos.letra.${d}` as const) }))}
                tramos={tramos}
                ahora={ahora ? { dia: SEMANA.indexOf(ahora.dia as (typeof SEMANA)[number]), minutos: ahora.minutos } : null}
                aria={t("restaurantes.turnos.aria.semana")}
                hora={reloj}
                textos={{ dia: t("restaurantes.turnos.col.dia"), horas: t("restaurantes.turnos.col.horas"), quien: t("restaurantes.turnos.col.quien"), ahora: t("restaurantes.turnos.ahora"), nadie: t("restaurantes.turnos.sinCubrir") }}
                {...(puedeEditar ? { alElegir: elegirTramo } : {})}
              />
              <ul className="m-0 mt-4 flex list-none flex-wrap gap-2 border-t border-border p-0 pt-4" aria-label={t("restaurantes.turnos.cadaTurno")}>
                {turnos.map((tu, i) => {
                  const texto = (
                    <>
                      <b className="font-semibold text-foreground">{tu.nombre || t("restaurantes.turnos.sinNombre")}</b>
                      <span className="tabular-nums text-muted-foreground">
                        {horaReloj(tu.inicia)} – {horaReloj(tu.termina)}
                      </span>
                    </>
                  );
                  return (
                    <li key={tu.id ?? `nuevo-${i}`}>
                      {puedeEditar ? (
                        <button type="button" aria-expanded={editando === i} aria-label={t("restaurantes.turnos.editar", { turno: tu.nombre })} onClick={() => setEditando(i)} className={cn("inline-flex min-h-11 items-center gap-2 rounded-xl border px-3 text-sm hover:bg-muted", editando === i ? "border-primary" : "border-border-strong")}>
                          {texto}
                          <Pencil aria-hidden="true" className="size-3.5 text-primary" />
                        </button>
                      ) : (
                        <span className="inline-flex min-h-9 items-center gap-2 text-sm">{texto}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Tarjeta>
          )}

          {puedeEditar && enEdicion && editando !== null && (
            <EditorTurno
              key={editando}
              turno={enEdicion}
              i={editando}
              personal={personal}
              cambiar={(parche) => cambiar(editando, parche)}
              alternarMiembro={(id) => alternarMiembro(editando, id)}
              onQuitar={() => {
                setEditando(null);
                editar((a) => a.filter((_, j) => j !== editando));
              }}
              onListo={() => setEditando(null)}
            />
          )}

          {puedeEditar && (
            <BarraGuardar
              sucio={sucio}
              guardando={guardando}
              textoGuardar={t("restaurantes.turnos.guardar")}
              onGuardar={() => void guardar()}
              textoDescartar={t("restaurantes.turnos.descartar")}
              onDescartar={() => {
                setEditando(null);
                editar(() => guardados);
              }}
              error={aviso?.tipo === "error" ? aviso.texto : null}
            />
          )}
          {aviso?.tipo === "ok" && !sucio && (
            <p role="status" className="m-0 text-sm text-foreground">
              {aviso.texto}
            </p>
          )}
        </>
      )}
    </PageContainer>
  );
}

/** Quién contesta en este momento, en un renglón: iniciales, nombre y hasta qué hora. */
function ContestaAhora({ cobertura }: { readonly cobertura: CoberturaWire }) {
  const t = useT(restaurantesTurnos);
  const principal = cobertura.guardia[0];
  if (cobertura.sinCobertura || !principal)
    return (
      <section aria-label={t("restaurantes.turnos.contesta")} data-testid="contesta-ahora" className="card flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 px-4 !py-2 text-sm font-semibold text-foreground">
        <StatusBadge tone="danger">{t("restaurantes.turnos.sinGuardia")}</StatusBadge>
        {t("restaurantes.turnos.guardia.nadie")}
      </section>
    );
  const nombre = principal.nombre ?? t("restaurantes.turnos.sinNombre");
  const termina = cobertura.turnosVigentes.find((x) => x.nombre === principal.turno)?.termina;
  const respaldo = cobertura.guardia.slice(1).map((g) => g.nombre ?? t("restaurantes.turnos.sinNombre"));
  return (
    <section aria-label={t("restaurantes.turnos.contesta")} data-testid="contesta-ahora" className="card flex min-h-14 flex-wrap items-center gap-x-3 gap-y-0.5 px-4 !py-2 text-sm">
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-sm font-semibold text-white">
        {iniciales(nombre)}
      </span>
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
        <span>{t("restaurantes.turnos.contesta")}</span>
        <b className="text-base font-semibold">{nombre}</b>
        {termina ? <span>{t(claveHasta(termina), { hora: horaReloj(termina) })}</span> : null}
      </span>
      {respaldo.length > 0 ? <span className="min-w-0 max-sm:w-full max-sm:pl-12">{t("restaurantes.turnos.respaldo", { personas: respaldo.join(", ") })}</span> : null}
    </section>
  );
}

function EditorTurno({ turno: tu, i, personal, cambiar, alternarMiembro, onQuitar, onListo }: {
  readonly turno: TurnoWire;
  readonly i: number;
  readonly personal: readonly OrgMember[];
  readonly cambiar: (parche: Partial<TurnoWire>) => void;
  readonly alternarMiembro: (userId: string) => void;
  readonly onQuitar: () => void;
  readonly onListo: () => void;
}) {
  const t = useT(restaurantesTurnos);
  const caja = useRef<HTMLDivElement>(null);
  // Se abre debajo del cuadro: en pantallas bajas hay que llevar a la persona hasta él.
  useEffect(() => {
    caja.current?.querySelector("input")?.focus({ preventScroll: true });
    caja.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  const n = String(i + 1);
  return (
    <div ref={caja}>
      <Tarjeta titulo={t("restaurantes.turnos.editando", { turno: tu.nombre || t("restaurantes.turnos.sinNombre") })} accion={<Button size="sm" variant="ghost" onClick={onListo}>{t("restaurantes.turnos.listo")}</Button>}>
        <div className="flex flex-col gap-3 text-ui">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex min-w-32 flex-1 flex-col gap-1">
              {t("restaurantes.turnos.campo.nombre")}
              <Input aria-label={t("restaurantes.turnos.aria.nombre", { n })} value={tu.nombre} maxLength={60} onChange={(e) => cambiar({ nombre: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1">
              {t("restaurantes.turnos.campo.inicia")}
              <Input type="time" aria-label={t("restaurantes.turnos.aria.inicio", { n })} value={tu.inicia} onChange={(e) => cambiar({ inicia: e.target.value })} className="w-auto" />
            </label>
            <label className="flex flex-col gap-1">
              {t("restaurantes.turnos.campo.termina")}
              <Input type="time" aria-label={t("restaurantes.turnos.aria.fin", { n })} value={tu.termina} onChange={(e) => cambiar({ termina: e.target.value })} className="w-auto" />
            </label>
            <Button variant="outline" onClick={onQuitar}>
              {t("restaurantes.turnos.quitar")}
            </Button>
          </div>
          {tu.termina !== "" && tu.termina < tu.inicia && <p className="-mt-1 mb-0 text-xs text-muted-foreground">{t("restaurantes.turnos.cruzaMedianoche")}</p>}
          <div className="flex flex-wrap gap-x-4 gap-y-2" role="group" aria-label={t("restaurantes.turnos.aria.dias", { n })}>
            {SEMANA.map((d) => (
              <Checkbox
                key={d}
                label={t(`restaurantes.turnos.dia.${d}` as const)}
                checked={tu.dias.includes(d)}
                onChange={() => cambiar({ dias: tu.dias.includes(d) ? tu.dias.filter((x) => x !== d) : [...tu.dias, d].sort((a, b) => a - b) })}
              />
            ))}
          </div>
          <div>
            <p className="mb-1.5 font-semibold text-foreground">{t("restaurantes.turnos.personal.titulo")}</p>
            {personal.length === 0 ? (
              <p className="m-0 text-muted-foreground">{t("restaurantes.turnos.personal.vacio")}</p>
            ) : (
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {personal.map((p) => {
                  const suyo = tu.miembros.find((m) => m.userId === p.id);
                  return (
                    <Checkbox
                      key={p.id}
                      checked={suyo !== undefined}
                      onChange={() => alternarMiembro(p.id)}
                      label={
                        <>
                          {p.fullName || p.email}
                          {suyo && <span className="ml-1 text-muted-foreground">#{suyo.orden}</span>}
                        </>
                      }
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </Tarjeta>
    </div>
  );
}
