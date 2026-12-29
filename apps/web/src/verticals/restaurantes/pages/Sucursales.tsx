// Sucursales — lista + ficha de edición (teléfono/dirección/coordenadas), alta con asistente y activación de las que todavía no abren
// (components/sucursales/). Dar de alta y activar es del dueño o un administrador de toda la cuenta; el servidor lo exige.
//
// Presentación real desde esta ronda: los `style={{...}}` inline de antes pasan a los
// primitivos de `@atiende/ui` — `Card` por sucursal, `Badge` para "Activa/Inactiva",
// `Input`/`Label` para el formulario de edición y `Button` para Editar/Guardar/
// Cancelar. Toda la lógica de carga/edición/guardado de abajo es la MISMA.
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Button, Callout, Card, CardContent, EstadoCargando, EstadoError, EstadoVacio, FormField, Input, Label, LogoNegocio, notify, PageContainer, PageHeader, RegionCargando, StatusBadge, Tarjeta, cn, useT } from "@atiende/ui";
import type { PuntoMapa } from "@atiende/ui/mapa";
import { restaurantesAltaSucursal } from "@atiende/ui/i18n/restaurantes/altaSucursal";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import { restaurantesSucursales } from "@atiende/ui/i18n/restaurantes/sucursales";
import { ExternalLink } from "lucide-react";
import { MapPin, Pencil, Plus } from "@atiende/ui/iconos";
import { telefonoLegible } from "../components/pedidos/formato.ts";
import { fetchBranchTimezone } from "../lib/config-client.ts";
import { fetchAdminBranches, updateBranchDetail } from "../lib/branches-client.ts";
import type { BranchDetail } from "../lib/branches-client.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import { puedeEn } from "../lib/permisos.ts";
import { ReglasSucursal } from "./ReglasSucursal.tsx";
import { ControlesSucursal } from "../components/ControlesSucursal.tsx";
import { ActivacionSucursal, usePorActivar } from "../components/sucursales/ActivacionSucursal.tsx";
import { AsistenteSucursal } from "../components/sucursales/AsistenteSucursal.tsx";
import { Link } from "react-router-dom";
import { esEnlaceCortoDeMaps, fueraDeYucatan, interpretarCoordenadasPegadas, textoCoordenada, urlVerEnMapa, validarPar } from "../lib/coordenadas.ts";

// Mismo criterio que STAFF_NAV_ROLES de RestaurantesShell.tsx: cosmético, el servidor (admin-modelo-pm.ts
// + RLS) es el enforcement real.
const MapaBase = lazy(() => import("@atiende/ui/mapa").then((m) => ({ default: m.MapaBase })));

/** Solo las sucursales con punto propio: sin coordenadas no se dibuja nada en su lugar (puro: con test). */
export function puntosDeSucursales(sucursales: readonly BranchDetail[]): readonly PuntoMapa[] {
  return sucursales.flatMap((b) => (b.lat === null || b.lng === null ? [] : [{ id: b.propertyId, tipo: "sucursal" as const, lat: b.lat, lng: b.lng, titulo: b.name, ...(b.address ? { detalle: b.address } : {}) }]));
}

/** El mapa pesa: se pide cuando su tarjeta entra en pantalla (en el teléfono queda debajo de las fichas). */
function MapaSucursales({ puntos }: { readonly puntos: readonly PuntoMapa[] }) {
  const t = useT(restaurantesSucursales);
  const caja = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (visible || !caja.current || typeof IntersectionObserver === "undefined") return undefined;
    // Al verse, espera un respiro del navegador: primero responden las fichas y sus botones.
    let espera: number | undefined;
    const vigia = new IntersectionObserver((e) => {
      if (!e.some((x) => x.isIntersecting)) return;
      vigia.disconnect();
      espera = window.setTimeout(() => setVisible(true), 600);
    }, { rootMargin: "120px" });
    vigia.observe(caja.current);
    return () => {
      vigia.disconnect();
      window.clearTimeout(espera);
    };
  }, [visible]);
  const espera = <RegionCargando etiqueta={t("restaurantes.sucursales.mapa.cargando")} className="min-h-80 rounded-xl bg-canvas" />;
  return (
    <Tarjeta titulo={t("restaurantes.sucursales.mapa.titulo")}>
      <div ref={caja} data-carga-diferida="">
        {visible ? (
          <Suspense fallback={espera}>
            <MapaBase etiqueta={t("restaurantes.sucursales.mapa.aria")} alto="m" base="claro" puntos={puntos} centro={{ lat: puntos[0]!.lat, lng: puntos[0]!.lng }} />
          </Suspense>
        ) : (
          espera
        )}
      </div>
    </Tarjeta>
  );
}

const REGLAS_ROLES: ReadonlySet<string> = new Set(["owner", "admin"]);

export function SucursalesPage({ apiBaseUrl, token, propertyId, role, orgSlug, recargarSucursales, sucursales, capacidades }: RestaurantesShellContext) {
  const t = useT(restaurantesComun, restaurantesSucursales, restaurantesAltaSucursal);
  const { lectura: porActivar, recargar: recargarPorActivar } = usePorActivar(apiBaseUrl, token, orgSlug, REGLAS_ROLES.has(role));
  const [creando, setCreando] = useState(false);
  const [branches, setBranches] = useState<readonly BranchDetail[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ phone: string; address: string; lat: string; lng: string }>({ phone: "", address: "", lat: "", lng: "" });
  const [tocados, setTocados] = useState({ lat: false, lng: false });
  const [intentoGuardar, setIntentoGuardar] = useState(false);
  const [zonaHoraria, setZonaHoraria] = useState<string | null>(null);
  const [pegado, setPegado] = useState("");
  const [errorPegado, setErrorPegado] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reglasAbiertas, setReglasAbiertas] = useState<string | null>(null);
  // PL-23: editar los datos de la sucursal es de owner/admin; el staff solo los consulta.
  const puedeEditar = puedeEn(role, "sucursal.editar");

  async function load() {
    setError(null);
    try {
      setBranches(await fetchAdminBranches(fetch, apiBaseUrl, token, propertyId));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.sucursales.error.cargar"));
    }
  }

  useEffect(() => {
    void load();
  }, [apiBaseUrl, token, propertyId]);

  function startEditing(branch: BranchDetail) {
    setEditing(branch.propertyId);
    // Zona horaria DE ESA sucursal, pedida solo al abrir la edición (solo dueño/admin llegan aquí): alimenta el aviso no bloqueante de "fuera de Yucatán".
    setZonaHoraria(null);
    fetchBranchTimezone(fetch, apiBaseUrl, token, branch.propertyId).then(
      (c) => setZonaHoraria(c.zonaHoraria),
      () => undefined,
    );
    setDraft({ phone: branch.phone ?? "", address: branch.address ?? "", lat: textoCoordenada(branch.lat), lng: textoCoordenada(branch.lng) });
    setPegado("");
    setErrorPegado(null);
    setTocados({ lat: false, lng: false });
    setIntentoGuardar(false);
  }

  // Aplica lo pegado (o lo que haya en el portapapeles) a los dos campos. Si no se reconoce, no toca nada.
  async function aplicarPegado() {
    setErrorPegado(null);
    let texto = pegado.trim();
    if (texto === "") {
      try {
        texto = (await navigator.clipboard.readText()).trim();
      } catch {
        setErrorPegado(t("restaurantes.sucursales.error.portapapeles"));
        return;
      }
    }
    const par = interpretarCoordenadasPegadas(texto);
    if (!par && esEnlaceCortoDeMaps(texto)) {
      setErrorPegado(t("restaurantes.sucursales.error.enlaceCorto"));
      return;
    }
    if (!par) {
      setErrorPegado(t("restaurantes.sucursales.error.sinCoordenadas"));
      return;
    }
    setDraft((d) => ({ ...d, lat: String(par.lat), lng: String(par.lng) }));
    setPegado("");
  }

  // Un valor que ya estaba guardado y no se tocó no bloquea editar teléfono o dirección (puede venir de antes de esta validación).
  function validacionDe(branch: BranchDetail) {
    const sinTocar = draft.lat === textoCoordenada(branch.lat) && draft.lng === textoCoordenada(branch.lng);
    if (sinTocar) return { lat: branch.lat, lng: branch.lng, errorLat: null, errorLng: null };
    return validarPar(draft.lat, draft.lng);
  }

  async function handleSave(branch: BranchDetail) {
    const coords = validacionDe(branch);
    if (coords.errorLat || coords.errorLng) {
      setIntentoGuardar(true);
      // Foco al primer campo inválido para que el lector de pantalla lo anuncie con su error.
      document.getElementById(`sucursal-${coords.errorLat ? "lat" : "lng"}-${branch.propertyId}`)?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // Las coordenadas solo viajan si cambiaron: así una ficha sin tocarlas no las reescribe (ni las manda a una base sin migrar).
      const cambioCoords = coords.lat !== branch.lat || coords.lng !== branch.lng;
      await updateBranchDetail(fetch, apiBaseUrl, token, propertyId, branch.propertyId, {
        phone: draft.phone || null,
        address: draft.address || null,
        ...(cambioCoords ? { lat: coords.lat, lng: coords.lng } : {}),
      });
      setEditing(null);
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.sucursales.error.guardar"));
    } finally {
      setSaving(false);
    }
  }

  const sinCoordenadas = (branches ?? []).filter((b) => b.status === "active" && (b.lat === null || b.lng === null));
  // «Agregar» solo cuando el servidor confirma que se puede; sin esa lectura no se ofrece un botón que fallaría.
  const puedeAgregar = porActivar.fase === "ok" && porActivar.datos.disponible;
  const origenesPara = (id?: string) => (branches ?? []).filter((b) => b.propertyId !== id && b.status === "active").map((b) => ({ propertyId: b.propertyId, nombre: b.name }));
  const releer = () => {
    void load();
    void recargarPorActivar();
  };
  const puntos = useMemo(() => puntosDeSucursales(branches ?? []), [branches]);
  // Al editar (o al armar una sucursal nueva) la ficha usa todo el ancho y el mapa cede su lugar.
  const enTrabajo = editing !== null || reglasAbiertas !== null;
  const conMapa = puntos.length > 0 && !enTrabajo;
  return (
    <PageContainer padding="none">
      <PageHeader
        titulo={t("restaurantes.sucursales.titulo")}
        acciones={
          puedeAgregar ? (
            <Button type="button" onClick={() => setCreando(true)}>
              <Plus aria-hidden="true" />
              {t("restaurantes.alta.agregar")}
            </Button>
          ) : undefined
        }
      />
      {porActivar.fase === "ok" && !porActivar.datos.disponible && <Callout tone="info">{t("restaurantes.alta.noDisponible")}</Callout>}

      {!puedeEditar && <Callout tone="info">{t("restaurantes.sucursales.soloDueno")}</Callout>}

      {sinCoordenadas.length > 0 && (
        <Callout tone="warning" titulo={t("restaurantes.sucursales.sinCoordenadasTitulo")} icon={<MapPin />}>
          {t("restaurantes.sucursales.sinCoordenadasTexto", { sucursales: sinCoordenadas.map((b) => b.name).join(", ") })}
          {t(puedeEditar ? "restaurantes.sucursales.sinCoordenadasEditar" : "restaurantes.sucursales.sinCoordenadasPedir")}
        </Callout>
      )}

      {error && <EstadoError mensaje={error} onReintentar={() => void load()} />}
      {!branches && !error && <EstadoCargando etiqueta={t("restaurantes.sucursales.cargando")} />}

      {branches?.length === 0 && <EstadoVacio imagen="fachada" titulo={t("restaurantes.sucursales.vacio.titulo")} mensaje={t("restaurantes.sucursales.vacio.mensaje")} />}

      <div className={cn("grid items-start empty:hidden", conMapa && "g21")}>
      <div className={cn("grid items-start empty:hidden", (branches?.length ?? 0) > 1 && (conMapa ? "g2" : "g3"))}>
        {branches?.map((b) => {
          const pendiente = porActivar.fase === "ok" ? porActivar.datos.sucursales.find((x) => x.propertyId === b.propertyId) : undefined;
          const validacion = validacionDe(b);
          // El error se anuncia al salir del campo o al intentar guardar, no en cada tecla.
          const verLat = intentoGuardar || tocados.lat;
          const verLng = intentoGuardar || tocados.lng;
          const avisoYucatan = zonaHoraria === "America/Merida" && !validacion.errorLat && !validacion.errorLng && validacion.lat !== null && validacion.lng !== null && fueraDeYucatan(validacion.lat, validacion.lng);
          const hrefMapaDraft = validacion.errorLat || validacion.errorLng ? null : urlVerEnMapa(validacion.lat, validacion.lng);
          return (
          <Card key={b.propertyId} className={editing === b.propertyId || reglasAbiertas === b.propertyId || pendiente ? "col-span-full" : undefined}>
            <CardContent className="p-[18px]">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <LogoNegocio nombre={b.name} logoUrl={sucursales?.find((s) => s.propertyId === b.propertyId)?.logoUrl ?? null} tamano={44} />
                  <div className="min-w-0">
                  <p className="sec-t">{b.name}</p>
                  <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <StatusBadge tone={b.status === "active" ? "neutral" : "warning"}>{t(b.status === "active" ? "restaurantes.sucursales.activa" : "restaurantes.sucursales.inactiva")}</StatusBadge>
                  </div>
                  </div>
                </div>
                {editing !== b.propertyId && puedeEditar && (
                  <Button type="button" variant="outline" size="sm" onClick={() => startEditing(b)}>
                    <Pencil />
                    {t("restaurantes.sucursales.editar")}
                  </Button>
                )}
                {/* Quien no enciende agentes solo tiene «…»: va en el renglón del nombre. */}
                {!pendiente && !REGLAS_ROLES.has(role) ? <ControlesSucursal apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} branchId={b.propertyId} branchName={b.name} puedeCambiar={REGLAS_ROLES.has(role)} conVoz={capacidades?.voz !== false} /> : null}
              </div>

              {b.status === "inactive" && REGLAS_ROLES.has(role) && porActivar.fase === "error" && <EstadoError className="mt-3" compacto mensaje={t("restaurantes.alta.falta.errorCargar")} onReintentar={() => void recargarPorActivar()} />}
              {pendiente && editing !== b.propertyId && (
                <div className="mt-3">
                  <ActivacionSucursal
                    apiBaseUrl={apiBaseUrl}
                    token={token}
                    orgSlug={orgSlug}
                    propertyId={propertyId}
                    sucursal={pendiente}
                    origenes={origenesPara(b.propertyId)}
                    sinUbicacion={b.lat === null || b.lng === null}
                    onCambio={releer}
                    onActivada={() => (recargarSucursales ? recargarSucursales() : releer())}
                  />
                </div>
              )}

              {/* Los agentes de una sucursal que aún no abre no tienen a quién contestar: sus interruptores salen al activarla. */}
              {!pendiente && REGLAS_ROLES.has(role) && <div className="mt-3">
                <ControlesSucursal apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} branchId={b.propertyId} branchName={b.name} puedeCambiar={REGLAS_ROLES.has(role)} conVoz={capacidades?.voz !== false} />
              </div>}

              {editing === b.propertyId ? (
                <div className="mt-3 flex flex-col gap-3">
                  <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`sucursal-telefono-${b.propertyId}`} className="text-xs text-muted-foreground">
                      {t("restaurantes.sucursales.telefono")}
                    </Label>
                    <Input
                      id={`sucursal-telefono-${b.propertyId}`}
                      value={draft.phone}
                      onChange={(e) => setDraft((d) => ({ ...d, phone: e.target.value }))}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`sucursal-direccion-${b.propertyId}`} className="text-xs text-muted-foreground">
                      {t("restaurantes.sucursales.direccion")}
                    </Label>
                    <Input
                      id={`sucursal-direccion-${b.propertyId}`}
                      value={draft.address}
                      onChange={(e) => setDraft((d) => ({ ...d, address: e.target.value }))}
                    />
                  </div>
                  </div>
                  <fieldset className="m-0 flex flex-col gap-3 border-t border-border pt-3">
                    <legend className="float-left mb-1 w-full pt-3 text-xs font-semibold text-foreground">{t("restaurantes.sucursales.ubicacion")}</legend>
                    <p className="m-0 text-xs text-muted-foreground">
                      {t("restaurantes.sucursales.ubicacionAyuda")}
                    </p>
                    <FormField label={t("restaurantes.sucursales.pegar")} error={errorPegado ?? undefined} id={`sucursal-pegar-${b.propertyId}`}>
                      {(props) => (
                        <div className="flex items-center gap-2">
                          <Input {...props} value={pegado} placeholder={t("restaurantes.sucursales.pegarPh")} onChange={(e) => setPegado(e.target.value)} />
                          <Button type="button" variant="outline" size="sm" onClick={() => void aplicarPegado()}>
                            {t("restaurantes.sucursales.usar")}
                          </Button>
                        </div>
                      )}
                    </FormField>
                    <div className="grid grid-cols-2 gap-3">
                      <FormField label={t("restaurantes.sucursales.latitud")} id={`sucursal-lat-${b.propertyId}`} error={verLat ? (validacion.errorLat ?? undefined) : undefined}>
                        <Input
                          inputMode="decimal"
                          value={draft.lat}
                          onChange={(e) => setDraft((d) => ({ ...d, lat: e.target.value }))}
                          onBlur={() => setTocados((t) => ({ ...t, lat: true }))}
                        />
                      </FormField>
                      <FormField label={t("restaurantes.sucursales.longitud")} id={`sucursal-lng-${b.propertyId}`} error={verLng ? (validacion.errorLng ?? undefined) : undefined}>
                        <Input
                          inputMode="decimal"
                          value={draft.lng}
                          onChange={(e) => setDraft((d) => ({ ...d, lng: e.target.value }))}
                          onBlur={() => setTocados((t) => ({ ...t, lng: true }))}
                        />
                      </FormField>
                    </div>
                    {avisoYucatan && (
                      <p role="status" className="m-0 text-xs text-warning">
                        {t("restaurantes.sucursales.coord.fueraYucatan")}
                      </p>
                    )}
                    {hrefMapaDraft && (
                      <a href={hrefMapaDraft} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary underline">
                        {t("restaurantes.sucursales.verEnMapa")}<ExternalLink className="size-3" aria-hidden="true" />
                      </a>
                    )}
                  </fieldset>
                  <div className="flex gap-2">
                    <Button type="button" size="sm" onClick={() => void handleSave(b)} loading={saving}>
                      {t("restaurantes.sucursales.guardar")}
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => setEditing(null)} disabled={saving}>
                      {t("restaurantes.cancelar")}
                    </Button>
                  </div>
                </div>
              ) : (
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                  <dt className="text-muted-foreground">{t("restaurantes.sucursales.telefono")}</dt>
                  <dd className="m-0 text-foreground">{b.phone ? telefonoLegible(b.phone) : "—"}</dd>
                  <dt className="text-muted-foreground">{t("restaurantes.sucursales.direccion")}</dt>
                  <dd className="m-0 text-foreground">{b.address ?? "—"}</dd>
                  <dt className="text-muted-foreground">{t("restaurantes.sucursales.coordenadas")}</dt>
                  <dd className="m-0 text-foreground">
                    {b.lat !== null && b.lng !== null ? (
                      <>
                        <a href={urlVerEnMapa(b.lat, b.lng) ?? undefined} target="_blank" rel="noopener noreferrer" title={`${b.lat}, ${b.lng}`} className="toque inline-flex items-center gap-1 text-primary underline">
                          {t("restaurantes.sucursales.verEnMapa")}<ExternalLink className="size-3" aria-hidden="true" />
                        </a>
                      </>
                    ) : b.status === "active" ? (
                      <StatusBadge tone="warning">{t("restaurantes.sucursales.sinCoordenadas")}</StatusBadge>
                    ) : (
                      "—"
                    )}
                  </dd>
                </dl>
              )}

              {REGLAS_ROLES.has(role) && editing !== b.propertyId && (
                <div className="mt-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-expanded={reglasAbiertas === b.propertyId}
                    onClick={() => setReglasAbiertas((actual) => (actual === b.propertyId ? null : b.propertyId))}
                  >
                    {t(reglasAbiertas === b.propertyId ? "restaurantes.sucursales.ocultarReglas" : "restaurantes.sucursales.reglas")}
                  </Button>
                  {reglasAbiertas === b.propertyId && <ReglasSucursal apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} branchId={b.propertyId} />}
                </div>
              )}
            </CardContent>
          </Card>
          );
        })}
      </div>
      {conMapa && <MapaSucursales puntos={puntos} />}
      </div>
      <p className="m-0 text-xs text-muted-foreground">
        {t("restaurantes.sucursales.cerrarAntes")}
        {role === "owner" || role === "admin" ? (
          <>
            {" "}
            {t("restaurantes.sucursales.miraPlan")} <Link to={`/restaurantes/${orgSlug}/plan`} className="underline">{t("restaurantes.sucursales.planYUso")}</Link>.
          </>
        ) : null}
      </p>
      {creando && (
        <AsistenteSucursal
          apiBaseUrl={apiBaseUrl}
          token={token}
          orgSlug={orgSlug}
          propertyId={propertyId}
          origenes={origenesPara()}
          onCerrar={(cambio) => {
            setCreando(false);
            if (cambio) releer();
          }}
        />
      )}
    </PageContainer>
  );
}
