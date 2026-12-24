// Asistente de sucursal: la da de alta y la deja lista (datos, dirección, horario, entregas y menú). Cada paso se guarda en su propio
// endpoint al avanzar, así que cerrar a medias no pierde nada: lo que falte queda en la lista de la sucursal. Con `solo` abre un paso.
import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, Plus, Trash2 } from "lucide-react";
import { Button, Callout, Checkbox, EstadoCargando, EstadoError, FormDialog, FormField, Input, RadioSegmentado, Selector, notify, useT } from "@atiende/ui";
import { restaurantesAltaSucursal } from "@atiende/ui/i18n/restaurantes/altaSucursal";
import { restaurantesConfiguracion } from "@atiende/ui/i18n/restaurantes/configuracion";
import { ZONAS_HORARIAS_MX } from "../../../../lib/zonas-horarias.ts";
import { copiarMenu, crearSucursal } from "../../lib/alta-sucursal-client.ts";
import type { PasoActivacion } from "../../lib/alta-sucursal-client.ts";
import { fetchBranchDetail, updateBranchDetail } from "../../lib/branches-client.ts";
import { createKnownZone, fetchBranchTimezone, fetchKnownZones } from "../../lib/config-client.ts";
import type { KnownZone } from "../../lib/config-client.ts";
import { interpretarCoordenadasPegadas, urlVerEnMapa } from "../../lib/coordenadas.ts";
import { NOMBRES_DIAS, fetchPoliticaSucursal, fetchZonasReparto, updatePoliticaSucursal, updateZonasReparto } from "../../lib/modelo-pm-client.ts";
import type { PoliticaSucursal, TurnoHorario } from "../../lib/modelo-pm-client.ts";

export type PasoAsistente = "datos" | "ubicacion" | PasoActivacion;
const ORDEN: readonly PasoAsistente[] = ["datos", "ubicacion", "horario", "zona_de_entrega", "menu"];
const FORM = "asistente-sucursal";

export interface SucursalMinima {
  readonly propertyId: string;
  readonly nombre: string;
}

export interface AsistenteSucursalProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly orgSlug: string;
  /** Sucursal desde la que se opera (null = la cuenta todavía no tiene ninguna). */
  readonly propertyId: string | null;
  /** Sucursal ya creada a la que le falta algo; ausente = alta nueva. */
  readonly sucursal?: SucursalMinima;
  /** Abre un solo paso (desde la lista de lo que falta). */
  readonly solo?: PasoAsistente;
  /** Otras sucursales de las que se puede copiar el menú. */
  readonly origenes: readonly SucursalMinima[];
  /** Al cerrar. `cambio` = se guardó algo y quien lo abrió debe volver a leer. */
  readonly onCerrar: (cambio: boolean) => void;
}

/** Lo que recibe cada paso. `guardar` corre la escritura, pinta su error y avanza si salió bien. */
interface PropsPaso {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly ruta: string;
  readonly sucursal: SucursalMinima;
  readonly guardar: (escribir: () => Promise<void>) => void;
  readonly falla: (mensaje: string) => void;
}

export function AsistenteSucursal({ apiBaseUrl, token, orgSlug, propertyId, sucursal: inicial, solo, origenes, onCerrar }: AsistenteSucursalProps) {
  const t = useT(restaurantesAltaSucursal);
  const [sucursal, setSucursal] = useState<SucursalMinima | null>(inicial ?? null);
  const [paso, setPaso] = useState<PasoAsistente>(solo ?? (inicial ? "ubicacion" : "datos"));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cambio, setCambio] = useState(false);

  function avanzar(guardado: boolean) {
    setError(null);
    const siguiente = solo ? undefined : ORDEN[ORDEN.indexOf(paso) + 1];
    if (siguiente) setPaso(siguiente);
    else onCerrar(cambio || guardado);
  }

  async function guardar(escribir: () => Promise<void>) {
    if (guardando) return;
    setGuardando(true);
    setError(null);
    try {
      await escribir();
      setCambio(true);
      avanzar(true);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t("restaurantes.alta.error"));
    } finally {
      setGuardando(false);
    }
  }

  const ruta = propertyId ?? sucursal?.propertyId ?? "";
  const comunes = sucursal && { apiBaseUrl, token, ruta, sucursal, guardar: (f: () => Promise<void>) => void guardar(f), falla: setError };
  const cerrar = () => onCerrar(cambio);
  const conMenu = paso === "menu" && origenes.length > 0;
  const guardarTexto = paso === "datos" ? "restaurantes.alta.crear" : conMenu ? "restaurantes.alta.menu.copiar" : solo ? "restaurantes.alta.guardar" : "restaurantes.alta.guardarSeguir";

  return (
    <FormDialog
      open
      onOpenChange={(v) => {
        if (!v && !guardando) cerrar();
      }}
      titulo={sucursal ? sucursal.nombre : t("restaurantes.alta.titulo")}
      subtitulo={t(solo ? `restaurantes.alta.falta.${solo as PasoActivacion | "ubicacion"}` : "restaurantes.alta.subtitulo")}
      {...(solo ? {} : { pasos: ORDEN.map((id) => ({ id, etiqueta: t(`restaurantes.alta.paso.${id}`) })), pasoActivo: paso })}
      anchoClase="max-w-3xl"
      altoMinimoClase="md:min-h-[430px]"
      bloquearCierre={guardando}
      footer={
        <>
          <Button type="button" variant="outline" className="max-md:h-11" disabled={guardando} onClick={() => (paso === "datos" || solo ? cerrar() : avanzar(false))}>
            {t(paso === "datos" || solo ? "restaurantes.alta.cancelar" : "restaurantes.alta.despues")}
          </Button>
          {paso !== "menu" || conMenu ? (
            <Button type="submit" form={FORM} className="max-md:h-11" loading={guardando}>
              {t(guardarTexto)}
            </Button>
          ) : (
            <Button asChild className="max-md:h-11">
              <Link to={`/restaurantes/${orgSlug}/productos${sucursal ? `?sucursal=${sucursal.propertyId}` : ""}`} onClick={cerrar}>
                {t("restaurantes.alta.menu.ir")}
              </Link>
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <Callout tone="danger">{error}</Callout>}
        {paso === "datos" && (
          <PasoDatos
            apiBaseUrl={apiBaseUrl}
            token={token}
            propertyId={propertyId}
            guardar={(datos) =>
              void guardar(async () => {
                // Si la sucursal ya se creó y falló el teléfono, reintentar no la crea dos veces.
                const id = sucursal?.propertyId ?? (await crearSucursal(fetch, apiBaseUrl, token, orgSlug, { nombre: datos.nombre, zonaHoraria: datos.zonaHoraria })).propertyId;
                if (!sucursal) {
                  setSucursal({ propertyId: id, nombre: datos.nombre });
                  setCambio(true);
                }
                if (datos.telefono) await updateBranchDetail(fetch, apiBaseUrl, token, propertyId ?? id, id, { phone: datos.telefono });
              })
            }
          />
        )}
        {comunes && paso === "ubicacion" && <PasoUbicacion {...comunes} />}
        {comunes && paso === "horario" && <PasoHorario {...comunes} />}
        {comunes && paso === "zona_de_entrega" && <PasoEntregas {...comunes} />}
        {comunes && paso === "menu" && <PasoMenu {...comunes} orgSlug={orgSlug} origenes={origenes} onIrse={cerrar} />}
      </div>
    </FormDialog>
  );
}

function Formulario({ alEnviar, children }: { readonly alEnviar: () => void; readonly children: ReactNode }) {
  return (
    <form
      id={FORM}
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        alEnviar();
      }}
    >
      {children}
    </form>
  );
}

/** Lee lo guardado antes de pintar el paso; con error ofrece reintentar en vez de un formulario vacío que lo pisaría. */
function useLectura<T>(leer: () => Promise<T>): { readonly dato: T | null; readonly estado: ReactNode } {
  const t = useT(restaurantesAltaSucursal);
  const [dato, setDato] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intento, setIntento] = useState(0);
  useEffect(() => {
    let vivo = true;
    setError(null);
    leer().then(
      (v) => vivo && setDato(v),
      (e: unknown) => vivo && setError(e instanceof Error ? e.message : t("restaurantes.alta.error")),
    );
    return () => {
      vivo = false;
    };
    // Una lectura por paso abierto (y por reintento): el paso se monta de nuevo cada vez.
  }, [intento]);
  return { dato, estado: error ? <EstadoError mensaje={error} onReintentar={() => setIntento((n) => n + 1)} /> : <EstadoCargando etiqueta={t("restaurantes.alta.cargando")} /> };
}

function PasoDatos({ apiBaseUrl, token, propertyId, guardar }: { readonly apiBaseUrl: string; readonly token: string; readonly propertyId: string | null; readonly guardar: (d: { nombre: string; telefono: string; zonaHoraria: string }) => void }) {
  const t = useT(restaurantesAltaSucursal, restaurantesConfiguracion);
  const [nombre, setNombre] = useState("");
  const [telefono, setTelefono] = useState("");
  const [zona, setZona] = useState<string>("America/Mexico_City");
  const [error, setError] = useState<string | undefined>();

  // La zona de la sucursal actual es la mejor suposición para la nueva.
  useEffect(() => {
    if (!propertyId) return;
    fetchBranchTimezone(fetch, apiBaseUrl, token, propertyId).then(
      (c) => ZONAS_HORARIAS_MX.some(([z]) => z === c.zonaHoraria) && setZona(c.zonaHoraria!),
      () => undefined,
    );
  }, [apiBaseUrl, token, propertyId]);

  return (
    <Formulario
      alEnviar={() => {
        const limpio = nombre.trim();
        if (limpio.length < 2 || limpio.length > 120) {
          setError(t("restaurantes.alta.datos.nombreError"));
          document.getElementById("alta-nombre")?.focus();
          return;
        }
        setError(undefined);
        guardar({ nombre: limpio, telefono: telefono.trim(), zonaHoraria: zona });
      }}
    >
      <FormField label={t("restaurantes.alta.datos.nombre")} id="alta-nombre" hint={t("restaurantes.alta.datos.nombreAyuda")} error={error}>
        <Input value={nombre} maxLength={120} placeholder={t("restaurantes.alta.datos.nombrePh")} onChange={(e) => setNombre(e.target.value)} />
      </FormField>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField label={t("restaurantes.alta.datos.telefono")} id="alta-telefono">
          <Input type="tel" inputMode="tel" maxLength={40} value={telefono} onChange={(e) => setTelefono(e.target.value)} />
        </FormField>
        <FormField label={t("restaurantes.alta.datos.zona")} id="alta-zona">
          {(p) => (
            <Selector {...p} value={zona} onChange={(e) => setZona(e.target.value)}>
              {ZONAS_HORARIAS_MX.map(([valor, clave]) => (
                <option key={valor} value={valor}>
                  {t(clave)}
                </option>
              ))}
            </Selector>
          )}
        </FormField>
      </div>
    </Formulario>
  );
}

function PasoUbicacion(p: PropsPaso) {
  const { dato, estado } = useLectura(() => fetchBranchDetail(fetch, p.apiBaseUrl, p.token, p.ruta, p.sucursal.propertyId));
  return dato ? <FormUbicacion {...p} direccionInicial={dato.address ?? ""} puntoInicial={dato.lat !== null && dato.lng !== null ? `${dato.lat}, ${dato.lng}` : ""} /> : estado;
}

function FormUbicacion({ apiBaseUrl, token, ruta, sucursal, guardar, direccionInicial, puntoInicial }: PropsPaso & { readonly direccionInicial: string; readonly puntoInicial: string }) {
  const t = useT(restaurantesAltaSucursal);
  const [direccion, setDireccion] = useState(direccionInicial);
  const [punto, setPunto] = useState(puntoInicial);
  const [errores, setErrores] = useState<{ direccion?: string; punto?: string }>({});
  const par = interpretarCoordenadasPegadas(punto.trim());
  const mapa = par ? urlVerEnMapa(par.lat, par.lng) : null;
  return (
    <Formulario
      alEnviar={() => {
        const e = {
          direccion: !direccion.trim() && !punto.trim() ? t("restaurantes.alta.ubicacion.vacio") : undefined,
          punto: punto.trim() && !par ? t("restaurantes.alta.ubicacion.puntoError") : undefined,
        };
        setErrores(e);
        if (e.direccion || e.punto) return void document.getElementById(e.direccion ? "alta-direccion" : "alta-punto")?.focus();
        guardar(async () => {
          await updateBranchDetail(fetch, apiBaseUrl, token, ruta, sucursal.propertyId, { address: direccion.trim() || null, ...(par ? { lat: par.lat, lng: par.lng } : {}) });
        });
      }}
    >
      <FormField label={t("restaurantes.alta.ubicacion.direccion")} id="alta-direccion" error={errores.direccion}>
        <Input value={direccion} maxLength={500} placeholder={t("restaurantes.alta.ubicacion.direccionPh")} onChange={(e) => setDireccion(e.target.value)} />
      </FormField>
      <FormField label={t("restaurantes.alta.ubicacion.punto")} id="alta-punto" hint={t("restaurantes.alta.ubicacion.puntoAyuda")} error={errores.punto}>
        <Input value={punto} placeholder={t("restaurantes.alta.ubicacion.puntoPh")} onChange={(e) => setPunto(e.target.value)} />
      </FormField>
      {mapa && <EnlaceMapa href={mapa} />}
    </Formulario>
  );
}

function EnlaceMapa({ href }: { readonly href: string }) {
  const t = useT(restaurantesAltaSucursal);
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex w-fit items-center gap-1 text-xs text-primary underline">
      {t("restaurantes.alta.ubicacion.verEnMapa")}
      <ExternalLink className="size-3" aria-hidden="true" />
    </a>
  );
}

const TURNO_NUEVO: TurnoHorario = { dias: [0, 1, 2, 3, 4, 5, 6], abre: "12:00", cierra: "22:00" };

function PasoHorario(p: PropsPaso) {
  const { dato, estado } = useLectura(() => fetchPoliticaSucursal(fetch, p.apiBaseUrl, p.token, p.ruta, p.sucursal.propertyId));
  return dato ? <FormHorario {...p} politica={dato} /> : estado;
}

function FormHorario({ apiBaseUrl, token, ruta, sucursal, guardar, falla, politica }: PropsPaso & { readonly politica: PoliticaSucursal }) {
  const t = useT(restaurantesAltaSucursal);
  const [turnos, setTurnos] = useState<readonly TurnoHorario[]>(politica.horario?.length ? politica.horario : [TURNO_NUEVO]);
  const cambiar = (i: number, parche: Partial<TurnoHorario>) => setTurnos((prev) => prev.map((x, j) => (j === i ? { ...x, ...parche } : x)));
  return (
    <Formulario
      alEnviar={() => {
        if (turnos.some((x) => x.dias.length === 0 || !x.abre || !x.cierra || x.abre === x.cierra)) return falla(t("restaurantes.alta.horario.error"));
        guardar(async () => {
          await updatePoliticaSucursal(fetch, apiBaseUrl, token, ruta, sucursal.propertyId, { ...politica, horario: turnos });
        });
      }}
    >
      {turnos.map((turno, i) => (
        <div key={i} className="sub flex flex-col gap-3">
          <div role="group" aria-label={t("restaurantes.alta.horario.dias", { n: i + 1 })} className="flex flex-wrap gap-x-4 gap-y-2">
            {NOMBRES_DIAS.map((nombre, dia) => (
              <Checkbox
                key={dia}
                label={nombre}
                checked={turno.dias.includes(dia)}
                onChange={() => cambiar(i, { dias: turno.dias.includes(dia) ? turno.dias.filter((d) => d !== dia) : [...turno.dias, dia].sort((a, b) => a - b) })}
              />
            ))}
          </div>
          <div className="flex items-end gap-3">
            <FormField label={t("restaurantes.alta.horario.abre")} id={`alta-abre-${i}`} className="min-w-0 flex-1 sm:flex-none">
              <Input type="time" value={turno.abre} onChange={(e) => cambiar(i, { abre: e.target.value })} />
            </FormField>
            <FormField label={t("restaurantes.alta.horario.cierra")} id={`alta-cierra-${i}`} className="min-w-0 flex-1 sm:flex-none">
              <Input type="time" value={turno.cierra} onChange={(e) => cambiar(i, { cierra: e.target.value })} />
            </FormField>
            {turnos.length > 1 && (
              <Button type="button" variant="ghost" size="icon-sm" aria-label={t("restaurantes.alta.horario.quitar", { n: i + 1 })} onClick={() => setTurnos((prev) => prev.filter((_, j) => j !== i))}>
                <Trash2 aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" onClick={() => setTurnos((prev) => [...prev, TURNO_NUEVO])}>
          <Plus aria-hidden="true" />
          {t("restaurantes.alta.horario.otro")}
        </Button>
      </div>
      <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.alta.horario.ayuda")}</p>
    </Formulario>
  );
}

interface LecturaEntregas {
  readonly politica: PoliticaSucursal;
  readonly colonias: readonly KnownZone[];
  readonly elegidas: readonly string[];
}

function PasoEntregas(p: PropsPaso) {
  const { dato, estado } = useLectura<LecturaEntregas>(async () => {
    const [politica, colonias, elegidas] = await Promise.all([
      fetchPoliticaSucursal(fetch, p.apiBaseUrl, p.token, p.ruta, p.sucursal.propertyId),
      fetchKnownZones(fetch, p.apiBaseUrl, p.token, p.ruta),
      fetchZonasReparto(fetch, p.apiBaseUrl, p.token, p.ruta, p.sucursal.propertyId),
    ]);
    return { politica, colonias, elegidas };
  });
  return dato ? <FormEntregas {...p} inicial={dato} /> : estado;
}

function FormEntregas({ apiBaseUrl, token, ruta, sucursal, guardar, falla, inicial }: PropsPaso & { readonly inicial: LecturaEntregas }) {
  const t = useT(restaurantesAltaSucursal);
  const [modo, setModo] = useState<"domicilio" | "recoger">(inicial.politica.aceptaDomicilio === false ? "recoger" : "domicilio");
  const [colonias, setColonias] = useState(inicial.colonias);
  const [elegidas, setElegidas] = useState<ReadonlySet<string>>(new Set(inicial.elegidas));
  const [nombre, setNombre] = useState("");
  const [punto, setPunto] = useState("");
  const [errorNueva, setErrorNueva] = useState<string | undefined>();
  const [agregando, setAgregando] = useState(false);

  const alternar = (id: string) =>
    setElegidas((prev) => {
      const s = new Set(prev);
      if (!s.delete(id)) s.add(id);
      return s;
    });

  async function agregar() {
    const par = interpretarCoordenadasPegadas(punto.trim());
    if (!nombre.trim() || !par) return setErrorNueva(t("restaurantes.alta.entregas.nuevaError"));
    setErrorNueva(undefined);
    setAgregando(true);
    try {
      const nueva = await createKnownZone(fetch, apiBaseUrl, token, ruta, { name: nombre.trim(), lat: par.lat, lng: par.lng });
      setColonias((prev) => [nueva, ...prev]);
      setElegidas((prev) => new Set(prev).add(nueva.id));
      setNombre("");
      setPunto("");
    } catch (err) {
      setErrorNueva(err instanceof Error ? err.message : t("restaurantes.alta.error"));
    } finally {
      setAgregando(false);
    }
  }

  return (
    <Formulario
      alEnviar={() => {
        if (modo === "domicilio" && elegidas.size === 0) return falla(t("restaurantes.alta.entregas.error"));
        guardar(async () => {
          await updatePoliticaSucursal(fetch, apiBaseUrl, token, ruta, sucursal.propertyId, { ...inicial.politica, aceptaDomicilio: modo === "domicilio" });
          if (modo === "domicilio") await updateZonasReparto(fetch, apiBaseUrl, token, ruta, sucursal.propertyId, [...elegidas]);
        });
      }}
    >
      <RadioSegmentado
        name="alta-modo-entrega"
        label={t("restaurantes.alta.entregas.modo")}
        value={modo}
        onChange={setModo}
        opciones={[
          { id: "domicilio", rotulo: t("restaurantes.alta.entregas.domicilio") },
          { id: "recoger", rotulo: t("restaurantes.alta.entregas.recoger") },
        ]}
      />
      {modo === "recoger" ? (
        <p className="m-0 text-ui text-muted-foreground">{t("restaurantes.alta.entregas.recogerNota")}</p>
      ) : (
        <>
          <fieldset className="m-0 border-0 p-0">
            <legend className="mb-2 text-ui font-semibold text-foreground">{t("restaurantes.alta.entregas.colonias")}</legend>
            {colonias.length === 0 ? (
              <p className="m-0 text-ui text-muted-foreground">{t("restaurantes.alta.entregas.sinColonias")}</p>
            ) : (
              <div className="grid max-h-52 grid-cols-1 gap-x-4 gap-y-2 overflow-y-auto sm:grid-cols-2">
                {colonias.map((c) => (
                  <Checkbox key={c.id} label={c.name} checked={elegidas.has(c.id)} onChange={() => alternar(c.id)} />
                ))}
              </div>
            )}
          </fieldset>
          <fieldset className="sub m-0 flex flex-col gap-3">
            <legend className="px-1 text-xs font-semibold text-foreground">{t("restaurantes.alta.entregas.nueva")}</legend>
            <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
              <FormField label={t("restaurantes.alta.entregas.nuevaNombre")} id="alta-colonia">
                <Input value={nombre} maxLength={120} onChange={(e) => setNombre(e.target.value)} />
              </FormField>
              <FormField label={t("restaurantes.alta.entregas.nuevaPunto")} id="alta-colonia-punto">
                <Input
                  value={punto}
                  placeholder={t("restaurantes.alta.ubicacion.puntoPh")}
                  onChange={(e) => setPunto(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    e.preventDefault(); // Enter aquí agrega la colonia; no guarda el paso.
                    void agregar();
                  }}
                />
              </FormField>
              <Button type="button" variant="outline" className="max-md:h-11" loading={agregando} onClick={() => void agregar()}>
                {t("restaurantes.alta.entregas.agregar")}
              </Button>
            </div>
            {errorNueva && (
              <p role="alert" className="m-0 text-xs text-destructive">
                {errorNueva}
              </p>
            )}
          </fieldset>
        </>
      )}
    </Formulario>
  );
}

function PasoMenu({ apiBaseUrl, token, ruta, sucursal, guardar, orgSlug, origenes, onIrse }: PropsPaso & { readonly orgSlug: string; readonly origenes: readonly SucursalMinima[]; readonly onIrse: () => void }) {
  const t = useT(restaurantesAltaSucursal);
  const [origen, setOrigen] = useState(origenes[0]?.propertyId ?? "");
  if (origenes.length === 0) return <p className="m-0 text-ui text-foreground">{t("restaurantes.alta.menu.sinOrigen")}</p>;
  return (
    <Formulario
      alEnviar={() =>
        guardar(async () => {
          const n = await copiarMenu(fetch, apiBaseUrl, token, ruta, origen, sucursal.propertyId);
          if (n === 0) throw new Error(t("restaurantes.alta.menu.nadaNuevo"));
          notify.success(t("restaurantes.alta.menu.copiados", { count: n, n }));
        })
      }
    >
      <FormField label={t("restaurantes.alta.menu.copiarDe")} id="alta-origen" hint={t("restaurantes.alta.menu.copiarAyuda")}>
        {(p) => (
          <Selector {...p} value={origen} onChange={(e) => setOrigen(e.target.value)}>
            {origenes.map((o) => (
              <option key={o.propertyId} value={o.propertyId}>
                {o.nombre}
              </option>
            ))}
          </Selector>
        )}
      </FormField>
      <Link to={`/restaurantes/${orgSlug}/productos?sucursal=${sucursal.propertyId}`} onClick={onIrse} className="w-fit text-ui text-primary underline">
        {t("restaurantes.alta.menu.uno")}
      </Link>
    </Formulario>
  );
}
