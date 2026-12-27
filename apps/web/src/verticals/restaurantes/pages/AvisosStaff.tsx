// R-16: Avisos. Cada persona del staff elige que avisos in-app recibe (campana y pagina de notificaciones) y, para el pedido nuevo,
// si suena en el navegador ("Lo que me llega"; ahí mismo, lo que llega por correo). Owner/admin ven ademas la matriz equipo x aviso (y la editan) y fijan los minutos de
// gracia de la alerta de "entrega tardia" por sucursal. Todo es real: cada control llama a un endpoint con rol, validacion y
// bitacora (apps/api/.../restaurantes/admin-avisos.ts); el servidor y la base re-validan quien puede editar a quien.
import { useCallback, useEffect, useState } from "react";
import { BellRing, Volume2 } from "lucide-react";
import { BarraGuardar, Button, Card, CardContent, Checkbox, DataTable, EstadoCargando, EstadoError, EstadoVacio, notify, PageContainer, PageHeader, Pila, StatusBadge, Switch, traductorActivo, useT } from "@atiende/ui";
import type { Clave } from "@atiende/ui";
import { restaurantesAvisos } from "@atiende/ui/i18n/restaurantes/avisos";
import { reproducirAviso } from "../lib/sondeo-pedidos.ts";
import { fetchAvisos, guardarPreferenciaAviso } from "../lib/avisos-client.ts";
import type { AvisosWire, MiembroAvisosWire, PreferenciaAvisoWire } from "../lib/avisos-client.ts";
import { AvisosPorCorreo } from "../components/AvisosPorCorreo.tsx";
import { CabezaAvisos, FilaAviso, NoLlega } from "../components/FilaAviso.tsx";
import { useEntregaTardia } from "../components/EntregaTardia.tsx";
import { useSilencioWhatsapp } from "../components/SilencioWhatsapp.tsx";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

const ADMINS: ReadonlySet<string> = new Set(["owner", "admin"]);
const ROLE_LABELS: Readonly<Record<string, Clave>> = {
  owner: "restaurantes.avisos.rol.owner",
  admin: "restaurantes.avisos.rol.admin",
  staff: "restaurantes.avisos.rol.staff",
  repartidor: "restaurantes.avisos.rol.repartidor",
};

function mensaje(err: unknown, porDefecto: string): string {
  return err instanceof Error ? err.message : porDefecto;
}

function reemplazar(lista: readonly PreferenciaAvisoWire[], tipo: string, parche: Partial<PreferenciaAvisoWire>): PreferenciaAvisoWire[] {
  return lista.map((p) => (p.tipo === tipo ? { ...p, ...parche } : p));
}

const tr = traductorActivo(restaurantesAvisos);
/** Nombre y ayuda del aviso en el idioma activo, por su tipo; uno que esta version no conoce usa el texto del servidor. */
function textoEvento(e: { readonly tipo: string; readonly etiqueta: string; readonly descripcion: string }): { readonly etiqueta: string; readonly descripcion: string } {
  const clave = `restaurantes.avisos.evento.${e.tipo.replace(/^restaurantes\./, "")}`;
  return clave in restaurantesAvisos ? { etiqueta: tr(clave as Clave), descripcion: tr(`${clave}.ayuda` as Clave) } : e;
}

export function AvisosStaffPage({ apiBaseUrl, token, propertyId, role, staffEmail }: RestaurantesShellContext) {
  const t = useT(restaurantesAvisos);
  const esAdmin = ADMINS.has(role);
  const [datos, setDatos] = useState<AvisosWire | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [guardando, setGuardando] = useState(false);
  const [errorGuardar, setErrorGuardar] = useState<string | null>(null);
  const recargar = useCallback(() => setVersion((n) => n + 1), []);
  const tardia = useEntregaTardia({ apiBaseUrl, token, propertyId, datos: esAdmin ? datos : null, onGuardado: recargar });
  const silencio = useSilencioWhatsapp({ apiBaseUrl, token, propertyId, permitido: esAdmin && datos?.disponible === true });

  useEffect(() => {
    let cancelado = false;
    (async () => {
      try {
        const d = await fetchAvisos(fetch, apiBaseUrl, token, propertyId);
        if (cancelado) return;
        setDatos(d);
        setError(null);
      } catch (err) {
        if (!cancelado) setError(mensaje(err, t("restaurantes.avisos.error.cargar")));
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, version]);

  /** Guarda una preferencia (propia o de otra persona) y refleja el resultado solo cuando el servidor lo confirma. */
  async function cambiar(tipo: string, parche: { enabled?: boolean; sonido?: boolean }, miembro?: MiembroAvisosWire) {
    if (!datos) return;
    // Una fila del equipo que es la propia persona se guarda como preferencia propia (sin userId) y tambien refresca "Lo que me llega".
    const propia = miembro === undefined || miembro.email === staffEmail;
    const actual = (miembro ? miembro.preferencias : datos.mias).find((p) => p.tipo === tipo);
    if (!actual) return;
    const siguiente = { enabled: parche.enabled ?? actual.enabled, sonido: parche.sonido ?? actual.sonido };
    const clave = `${miembro?.userId ?? "yo"}:${tipo}`;
    setOcupado(clave);
    try {
      await guardarPreferenciaAviso(fetch, apiBaseUrl, token, propertyId, { tipo, enabled: siguiente.enabled, sonido: siguiente.sonido, ...(propia ? {} : { userId: miembro.userId }) });
      setDatos((d) => {
        if (!d) return d;
        return {
          ...d,
          mias: propia ? reemplazar(d.mias, tipo, siguiente) : d.mias,
          equipo: miembro && d.equipo ? d.equipo.map((m) => (m.userId === miembro.userId ? { ...m, preferencias: reemplazar(m.preferencias, tipo, siguiente) } : m)) : d.equipo,
        };
      });
      notify.success(t("restaurantes.avisos.ok.cambio"));
    } catch (err) {
      notify.error(mensaje(err, t("restaurantes.avisos.error.cambio")));
    } finally {
      setOcupado(null);
    }
  }

  /** Un solo «Guardar»: primero se revisa todo y solo entonces se manda lo que cambió. */
  async function guardarTodo(): Promise<void> {
    const cambios = [tardia, silencio].filter((x) => x.sucio);
    if (cambios.map((x) => x.validar()).includes(false)) {
      setErrorGuardar(t("restaurantes.avisos.revisaCampos"));
      return;
    }
    setErrorGuardar(null);
    setGuardando(true);
    try {
      for (const x of cambios) await x.guardar();
      notify.success(t("restaurantes.avisos.ok.cambio"));
    } catch (err) {
      setErrorGuardar(mensaje(err, t("restaurantes.avisos.error.cambio")));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <PageContainer padding="none">
      <PageHeader titulo={t("restaurantes.avisos.titulo")} descripcion={t("restaurantes.avisos.intro")} />

      {error && <EstadoError mensaje={error} onReintentar={() => setVersion((n) => n + 1)} />}
      {!error && datos === null && <EstadoCargando lineas={3} />}
      {!error && datos && !datos.disponible && (
        <EstadoVacio icon={BellRing} titulo={t("restaurantes.avisos.noDisponible.titulo")} mensaje={t("restaurantes.avisos.noDisponible.mensaje")} />
      )}

      {!error && datos && datos.disponible && (
        <>
          <div className={esAdmin && datos.umbrales ? "grid g2 items-start" : "stack"}>
          <section className="flex flex-col gap-2" aria-label={t("restaurantes.avisos.mios")}>
            <h2 className="sec-t">{t("restaurantes.avisos.mios")}</h2>
            <Card>
              <CardContent className="p-0 pb-1">
                <CabezaAvisos campana={t("restaurantes.avisos.campana")} correo={esAdmin ? t("restaurantes.avisos.correo") : undefined} />
                {datos.eventos.map((e) => {
                  const p = datos.mias.find((m) => m.tipo === e.tipo);
                  const encendido = p?.enabled ?? true;
                  const { etiqueta, descripcion } = textoEvento(e);
                  return (
                    <FilaAviso
                      key={e.tipo}
                      titulo={etiqueta}
                      ayuda={descripcion}
                      campana={<Switch aria-label={t("restaurantes.avisos.avisarme", { aviso: etiqueta })} checked={encendido} disabled={ocupado === `yo:${e.tipo}`} onCheckedChange={(v) => void cambiar(e.tipo, { enabled: v })} />}
                      correo={esAdmin ? <NoLlega texto={t("restaurantes.avisos.soloCampana")} /> : undefined}
                      extra={
                        e.sonidoAplica ? (
                          <div className="mt-1 flex flex-wrap items-center gap-x-3">
                            <Checkbox
                              wrapperClassName="!items-center max-md:min-h-11 text-xs"
                              label={t("restaurantes.avisos.sonido")}
                              checked={encendido && (p?.sonido ?? true)}
                              disabled={!encendido || ocupado === `yo:${e.tipo}`}
                              onChange={(ev) => void cambiar(e.tipo, { sonido: ev.target.checked })}
                            />
                            <Button type="button" variant="outline" size="xs" className="max-md:h-11" onClick={reproducirAviso}>
                              <Volume2 aria-hidden="true" />
                              {t("restaurantes.avisos.escuchar")}
                            </Button>
                          </div>
                        ) : undefined
                      }
                    />
                  );
                })}
                {esAdmin && <AvisosPorCorreo apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} role={role} />}
              </CardContent>
            </Card>
          </section>
          {esAdmin && (
            <Pila>
              {tardia.nodo}
              {silencio.nodo}
            </Pila>
          )}
          </div>

          {esAdmin && datos.equipo && (
            <section className="flex flex-col gap-2" aria-label={t("restaurantes.avisos.equipo")}>
              <h2 className="sec-t">{t("restaurantes.avisos.equipo")}</h2>
              <p className="m-0 text-xs text-muted-foreground">
                {t("restaurantes.avisos.equipoIntro")}
              </p>
              {datos.equipo.length === 0 ? (
                <EstadoVacio mensaje={t("restaurantes.avisos.equipoVacio")} />
              ) : (
                <Card className="overflow-hidden">
                  <CardContent className="p-0">
                    <DataTable<MiembroAvisosWire>
                      etiqueta={t("restaurantes.avisos.tabla")}
                      filas={datos.equipo}
                      obtenerId={(m) => m.userId}
                      paginacion={false}
                      columnas={[
                        {
                          id: "persona",
                          encabezado: t("restaurantes.avisos.persona"),
                          principal: true,
                          celda: (m) => (
                            <div>
                              <p className="li-t">{m.fullName || m.email}</p>
                              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                                <StatusBadge tone="neutral" dot={false}>
                                  {ROLE_LABELS[m.verticalRole] ? t(ROLE_LABELS[m.verticalRole] as Clave) : m.verticalRole}
                                </StatusBadge>
                                {m.email === staffEmail && <span>{t("restaurantes.avisos.tu")}</span>}
                              </div>
                            </div>
                          ),
                        },
                        ...datos.eventos.map((e) => ({
                          id: e.tipo,
                          encabezado: textoEvento(e).etiqueta,
                          alinear: "center" as const,
                          celda: (m: MiembroAvisosWire) => {
                            const p = m.preferencias.find((x) => x.tipo === e.tipo);
                            const bloqueado = role === "admin" && m.verticalRole === "owner" && m.email !== staffEmail;
                            return (
                              <Checkbox
                                aria-label={t("restaurantes.avisos.para", { aviso: textoEvento(e).etiqueta, persona: m.fullName || m.email })}
                                checked={p?.enabled ?? true}
                                disabled={bloqueado || ocupado === `${m.userId}:${e.tipo}`}
                                onChange={(ev) => void cambiar(e.tipo, { enabled: ev.target.checked }, m)}
                              />
                            );
                          },
                        })),
                      ]}
                    />
                  </CardContent>
                </Card>
              )}
            </section>
          )}
          <BarraGuardar
            sucio={tardia.sucio || silencio.sucio}
            guardando={guardando}
            error={errorGuardar}
            textoGuardar={t("restaurantes.avisos.guardar")}
            onGuardar={() => void guardarTodo()}
            textoDescartar={t("restaurantes.avisos.descartar")}
            onDescartar={() => {
              tardia.descartar();
              silencio.descartar();
              setErrorGuardar(null);
            }}
          />
        </>
      )}
    </PageContainer>
  );
}
