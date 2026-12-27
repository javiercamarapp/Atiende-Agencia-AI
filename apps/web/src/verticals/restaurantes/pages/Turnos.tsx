// R-21: turnos de personal por sucursal (PM trabaja 12 pm-1 am con doble turno) y quien esta de guardia ahora.
// Todo el personal con acceso lo VE; solo owner/admin lo edita (el servidor re-valida: STAFF_INVITE_ROLES).
// Quien cubre cada turno sale del staff de la organizacion (`fetchOrgMembers`, owner/admin) con acceso a esta sucursal.
import { useEffect, useMemo, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { BarraGuardar, Button, Checkbox, DataTable, EstadoCargando, EstadoError, EstadoVacio, Input, PageContainer, PageHeader, StatusBadge, Tarjeta, traductorActivo, useT, type DataTableColumna, horaReloj } from "@atiende/ui";
import { restaurantesTurnos } from "@atiende/ui/i18n/restaurantes/turnos";
import { fetchOrgMembers } from "../lib/staff-client.ts";
import type { OrgMember } from "../lib/staff-client.ts";
import { fetchTurnos, guardarTurnos } from "../lib/conversaciones-client.ts";
import type { CoberturaWire, TurnoWire } from "../lib/conversaciones-client.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

const EDITAN = new Set(["owner", "admin"]);
/** Como se lee la semana: lunes primero (0 = domingo en el contrato). */
const SEMANA = [1, 2, 3, 4, 5, 6, 0] as const;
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

/** Días sin nadie asignado en ningún turno (puro: con test). No se calculan horas: solo se sabe qué días tiene cada turno y quién. */
export function diasSinCubrir(turnos: readonly TurnoWire[]): readonly number[] {
  return SEMANA.filter((d) => !turnos.some((tu) => tu.miembros.length > 0 && tu.dias.includes(d)));
}

type FilaTurno = TurnoWire & { readonly i: number };
const comparable = (turnos: readonly TurnoWire[]): string => JSON.stringify(turnos.map((tu) => [tu.nombre, tu.inicia, tu.termina, [...tu.dias].sort(), tu.miembros.map((m) => m.userId)]));

export function TurnosPage({ apiBaseUrl, token, propertyId, role }: RestaurantesShellContext) {
  const t = useT(restaurantesTurnos);
  const puedeEditar = EDITAN.has(role);
  const [turnos, setTurnos] = useState<readonly TurnoWire[] | null>(null);
  /** Lo que está guardado: si lo que se ve difiere, aparece la barra de guardar. */
  const [guardados, setGuardados] = useState<readonly TurnoWire[]>([]);
  const [editando, setEditando] = useState<number | null>(null);
  const [cobertura, setCobertura] = useState<CoberturaWire | null>(null);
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
  const dia = (d: number) => t(`restaurantes.turnos.dia.${d as (typeof SEMANA)[number]}` as const);
  const diasDe = (tu: TurnoWire): string => (tu.dias.length === 7 ? t("restaurantes.turnos.todosLosDias") : SEMANA.filter((d) => tu.dias.includes(d)).map(dia).join(", "));

  const columnas: readonly DataTableColumna<FilaTurno>[] = [
    {
      id: "turno",
      encabezado: t("restaurantes.turnos.col.turno"),
      principal: true,
      className: "min-w-36",
      celda: (tu) => (
        <span className="block">
          <span className="block font-semibold text-foreground">{tu.nombre || t("restaurantes.turnos.sinNombre")}</span>
          <span className="block text-xs tabular-nums text-muted-foreground">
            {horaReloj(tu.inicia)} – {horaReloj(tu.termina)}
            {tu.termina !== "" && tu.termina < tu.inicia ? " +1" : ""}
          </span>
          {/* En el teléfono la semana se lee en dos renglones, no en siete. */}
          <span className="mt-1 block text-xs font-normal text-muted-foreground md:hidden">
            {diasDe(tu)} · {tu.miembros.length === 0 ? t("restaurantes.turnos.sinAsignarCorto") : tu.miembros.map(nombreDe).join(", ")}
          </span>
        </span>
      ),
    },
    ...SEMANA.map<DataTableColumna<FilaTurno>>((d) => ({
      id: `dia-${d}`,
      etiqueta: dia(d),
      ocultarEnTarjeta: true,
      className: "align-top",
      encabezado: (
        <span className="flex flex-col items-start gap-1">
          {dia(d)}
          {sinCubrir.includes(d) ? <StatusBadge tone="danger" className="normal-case">{t("restaurantes.turnos.sinCubrir")}</StatusBadge> : null}
        </span>
      ),
      celda: (tu) =>
        !tu.dias.includes(d) ? (
          <span className="text-muted-foreground">
            <span aria-hidden="true">—</span>
            <span className="sr-only">{t("restaurantes.turnos.noAplica")}</span>
          </span>
        ) : tu.miembros.length === 0 ? (
          <span className="text-xs text-muted-foreground">{t("restaurantes.turnos.sinAsignarCorto")}</span>
        ) : (
          <span className="flex flex-col text-xs">
            {tu.miembros.map((m, n) => (
              <span key={m.userId} className={n === 0 ? "font-semibold text-foreground" : "text-muted-foreground"}>
                {nombreDe(m)}
              </span>
            ))}
          </span>
        ),
    })),
    ...(puedeEditar
      ? [
          {
            id: "editar",
            encabezado: "",
            alinear: "right" as const,
            celda: (tu: FilaTurno) => (
              <Button type="button" size="icon-sm" variant="ghost" aria-expanded={editando === tu.i} aria-label={t("restaurantes.turnos.editar", { turno: tu.nombre })} onClick={() => setEditando(tu.i)}>
                <Pencil aria-hidden="true" />
              </Button>
            ),
          },
        ]
      : []),
  ];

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
  const principal = cobertura?.guardia[0];
  const enEdicion = editando !== null ? turnos?.[editando] : undefined;

  return (
    <PageContainer padding="none">
      <PageHeader titulo={t("restaurantes.turnos.titulo")} descripcion={t("restaurantes.turnos.descripcion")} />

      {error && <EstadoError mensaje={error} onReintentar={() => setVersion((n) => n + 1)} />}
      {!error && turnos === null && <EstadoCargando lineas={3} />}
      {!error && turnos && !disponible && <EstadoVacio imagen="calendario" titulo={t("restaurantes.turnos.noDisponible.titulo")} mensaje={t("restaurantes.turnos.noDisponible.mensaje")} />}

      {!error && turnos && disponible && (
        <>
          {cobertura &&
            (cobertura.sinCobertura || !principal ? (
              <Tarjeta titulo={t("restaurantes.turnos.contesta")}>
                <p className="m-0 flex flex-wrap items-center gap-2 text-base font-semibold text-foreground">
                  <StatusBadge tone="danger">{t("restaurantes.turnos.sinGuardia")}</StatusBadge>
                  {t("restaurantes.turnos.guardia.nadie")}
                </p>
              </Tarjeta>
            ) : (
              <Tarjeta variante="dark" titulo={t("restaurantes.turnos.contesta")}>
                <p className="m-0 text-2xl font-semibold tracking-tight">
                  <b className="font-semibold">{principal.nombre ?? t("restaurantes.turnos.sinNombre")} · {principal.turno}</b>
                </p>
                {cobertura.guardia.length > 1 ? (
                  <p className="m-0 mt-1 text-sm">{t("restaurantes.turnos.siNoContesta", { personas: cobertura.guardia.slice(1).map((g) => g.nombre ?? t("restaurantes.turnos.sinNombre")).join(", ") })}</p>
                ) : null}
              </Tarjeta>
            ))}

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
            <Tarjeta variante="flush" titulo={t("restaurantes.turnos.semana")} accion={puedeEditar && turnos.length < 4 ? agregar : undefined}>
              {sinCubrir.length > 0 ? (
                <p className="m-0 px-[18px] pb-2 md:hidden">
                  <StatusBadge tone="danger">{t("restaurantes.turnos.sinCubrirDias", { dias: sinCubrir.map(dia).join(", ") })}</StatusBadge>
                </p>
              ) : null}
              <DataTable<FilaTurno>
                etiqueta={t("restaurantes.turnos.tabla")}
                columnas={columnas}
                filas={turnos.map((tu, i) => ({ ...tu, i }))}
                obtenerId={(tu) => tu.id ?? `nuevo-${tu.i}`}
                paginacion={false}
                {...(puedeEditar ? { onFilaClick: (tu: FilaTurno) => setEditando(tu.i) } : {})}
              />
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
