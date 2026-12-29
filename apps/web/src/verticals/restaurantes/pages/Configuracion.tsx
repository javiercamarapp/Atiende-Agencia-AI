// FASE 3 (producto) — hallazgo real: hasta ahora no existía ninguna ruta que
// permitiera al staff de restaurantes EDITAR desde el panel la configuración de
// WhatsApp (número/canal) ni las zonas conocidas usadas para emparejar la
// sucursal más cercana. Ambas tablas YA EXISTÍAN (migrations/001/005) sin ninguna
// ruta de escritura — ver el comentario de cabecera de
// packages/domain-restaurantes/migrations/
// 021_restaurantes_config_editable_y_search_path_fix.sql. Esta página conecta
// admin-config.ts con una pantalla real.
//
// Gateada por STAFF_INVITE_ROLES (owner/admin) del lado del CLIENTE (cosmético,
// ver RestaurantesShellContext.role) — el servidor (admin-config.ts) es SIEMPRE
// el enforcement real, tanto en la policy RLS como en assertVerticalRole.
//
// Huecos conocidos, deliberadamente fuera de esta página (ver knownGaps del PR):
// configuración de voz (ninguna tabla existe para restaurantes) y horarios de
// atención (ninguna tabla existe en el schema base) — ambos requieren una
// migración de esquema nueva más una decisión de producto que esta fase no debe
// inventar sin dirección explícita.
import { LogoServicio } from "../../../components/LogoServicio.tsx";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Button, EstadoCargando, EstadoError, Input, Label, Selector, notify, PageContainer, PageHeader, Plegado, Tarjeta, useConfirm, StatusBadge, FormField, useT } from "@atiende/ui";
import type { Clave } from "@atiende/ui";
import { restaurantesConfiguracion } from "@atiende/ui/i18n/restaurantes/configuracion";
import { Clock, MapPin, MessageCircle, Trash2 } from "@atiende/ui/iconos";
import { SinPermiso } from "../components/SinPermiso.tsx";
import { createKnownZone, deleteKnownZone, fetchBranchTimezone, fetchKnownZones, fetchWhatsappConfig, updateBranchTimezone, updateWhatsappConfig } from "../lib/config-client.ts";
import type { BranchTimezoneConfig, KnownZone, WhatsappChannelConfig } from "../lib/config-client.ts";
import { AvisoEnCaminoTarjeta } from "../components/AvisoEnCaminoTarjeta.tsx";
import { ParadasWhatsapp, useAvancePlantillas } from "../components/AvancePlantillasWhatsapp.tsx";
import { ConectarWhatsappMeta } from "../components/ConectarWhatsappMeta.tsx";
import { DatosTransferenciaTarjeta } from "../components/DatosTransferenciaTarjeta.tsx";
import { AgenteWhatsappSeccion } from "./AgenteWhatsappSeccion.tsx";
import { ElegirPunto } from "../components/sucursales/ElegirPunto.tsx";
import { esEnlaceCortoDeMaps, interpretarCoordenadasPegadas, urlVerEnMapa, validarPar } from "../lib/coordenadas.ts";
import { restaurantesSucursales } from "@atiende/ui/i18n/restaurantes/sucursales";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

const STAFF_INVITE_ROLES: ReadonlySet<string> = new Set(["owner", "admin"]);

// FASE 3 (producto) -- "select de timezone IANA común en México" (mandato
// explícito de esta fase) -- mismo criterio de validación en el servidor
// (Intl.DateTimeFormat, ver admin-config.ts::optionalNullableTimeZone), como
// `<select>` con las 7 zonas reales del país:
// ninguna otra existe hoy que un negocio mexicano real necesite.
const ZONA_HORARIA_OPTIONS: readonly { readonly value: string; readonly clave: Clave }[] = [
  { value: "America/Mexico_City", clave: "restaurantes.configuracion.tz.mexicoCity" },
  { value: "America/Merida", clave: "restaurantes.configuracion.tz.merida" },
  { value: "America/Cancun", clave: "restaurantes.configuracion.tz.cancun" },
  { value: "America/Tijuana", clave: "restaurantes.configuracion.tz.tijuana" },
  { value: "America/Chihuahua", clave: "restaurantes.configuracion.tz.chihuahua" },
  { value: "America/Hermosillo", clave: "restaurantes.configuracion.tz.hermosillo" },
  { value: "America/Mazatlan", clave: "restaurantes.configuracion.tz.mazatlan" },
];

/** Valor especial del `<select>` para "sin configurar" (`zonaHoraria: null` real)
 * -- nunca se manda como timezone IANA, `handleSaveZonaHoraria` lo traduce a
 * `null` antes de llamar a la API. */
const SIN_CONFIGURAR = "";

export function ConfiguracionPage({ apiBaseUrl, token, propertyId, role, nombreSucursal, capacidades }: RestaurantesShellContext) {
  const t = useT(restaurantesConfiguracion, restaurantesSucursales);
  const canManage = STAFF_INVITE_ROLES.has(role);
  const { confirmar, dialogo } = useConfirm();

  const [whatsapp, setWhatsapp] = useState<WhatsappChannelConfig | null>(null);
  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [savingWhatsapp, setSavingWhatsapp] = useState(false);
  const [whatsappSaved, setWhatsappSaved] = useState(false);
  const [conexiones, setConexiones] = useState(0);
  const avance = useAvancePlantillas(apiBaseUrl, token, propertyId, canManage, conexiones);
  /** ¿Va primero y abierta? Se decide al cargar y no cambia al conectar: el PIN que entrega Meta se ve una sola vez y no puede irse con un cambio de lugar. */
  const [conectarPrimero, setConectarPrimero] = useState<boolean | null>(null);
  if (conectarPrimero === null && whatsapp !== null && avance !== undefined) setConectarPrimero(!whatsapp.phoneNumberId && avance?.conectada !== true);

  const [zonas, setZonas] = useState<readonly KnownZone[] | null>(null);
  const [zoneName, setZoneName] = useState("");
  const [zoneLat, setZoneLat] = useState("");
  const [zoneLng, setZoneLng] = useState("");
  const [erroresZona, setErroresZona] = useState<{ readonly nombre?: string | null; readonly lat?: string | null; readonly lng?: string | null }>({});
  /** Lo que se pega de Google Maps; si trae un punto, llena la latitud y la longitud. */
  const [zonePegado, setZonePegado] = useState("");
  const [errorPegado, setErrorPegado] = useState<string | null>(null);
  const [creatingZone, setCreatingZone] = useState(false);
  const [deletingZoneId, setDeletingZoneId] = useState<string | null>(null);

  const [zonaHoraria, setZonaHoraria] = useState<BranchTimezoneConfig | null>(null);
  const [zonaHorariaSelect, setZonaHorariaSelect] = useState<string>(SIN_CONFIGURAR);
  const [savingZonaHoraria, setSavingZonaHoraria] = useState(false);
  const [zonaHorariaSaved, setZonaHorariaSaved] = useState(false);

  /** Solo de la carga: su «Reintentar» vuelve a leer. Un guardado fallido sale como aviso y lo escrito se queda. */
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (!canManage) return;
    setError(null);
    try {
      const [config, zonasList, timezoneConfig] = await Promise.all([
        fetchWhatsappConfig(fetch, apiBaseUrl, token, propertyId),
        fetchKnownZones(fetch, apiBaseUrl, token, propertyId),
        fetchBranchTimezone(fetch, apiBaseUrl, token, propertyId),
      ]);
      setWhatsapp(config);
      setPhoneNumberId(config.phoneNumberId ?? "");
      setZonas(zonasList);
      setZonaHoraria(timezoneConfig);
      setZonaHorariaSelect(timezoneConfig.zonaHoraria ?? SIN_CONFIGURAR);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.configuracion.error.cargar"));
    }
  }

  useEffect(() => {
    void load();
  }, [apiBaseUrl, token, propertyId, canManage]);

  async function handleSaveWhatsapp(e: FormEvent) {
    e.preventDefault();
    setSavingWhatsapp(true);
    setWhatsappSaved(false);
    try {
      const updated = await updateWhatsappConfig(fetch, apiBaseUrl, token, propertyId, phoneNumberId.trim());
      setWhatsapp(updated);
      setWhatsappSaved(true);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.configuracion.error.whatsapp"));
    } finally {
      setSavingWhatsapp(false);
    }
  }

  async function handleSaveZonaHoraria(e: FormEvent) {
    e.preventDefault();
    setSavingZonaHoraria(true);
    setZonaHorariaSaved(false);
    try {
      const updated = await updateBranchTimezone(fetch, apiBaseUrl, token, propertyId, zonaHorariaSelect === SIN_CONFIGURAR ? null : zonaHorariaSelect);
      setZonaHoraria(updated);
      setZonaHorariaSaved(true);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.configuracion.error.zonaHoraria"));
    } finally {
      setSavingZonaHoraria(false);
    }
  }

  function pegarPunto(texto: string) {
    setZonePegado(texto);
    const c = interpretarCoordenadasPegadas(texto);
    setErrorPegado(!texto.trim() || c ? null : t(esEnlaceCortoDeMaps(texto) ? "restaurantes.sucursales.error.enlaceCorto" : "restaurantes.configuracion.zonas.pegadoError"));
    if (c) ponerPunto(c.lat, c.lng);
  }
  function ponerPunto(lat: number, lng: number) {
    setZoneLat(String(lat));
    setZoneLng(String(lng));
    setErroresZona((e) => ({ ...e, lat: null, lng: null }));
  }
  const puntoZona = (() => {
    const { lat, lng, errorLat, errorLng } = validarPar(zoneLat, zoneLng);
    return lat !== null && lng !== null && !errorLat && !errorLng ? { lat, lng } : null;
  })();

  async function handleCreateZone(e: FormEvent) {
    e.preventDefault();
    const { lat, lng, errorLat, errorLng } = validarPar(zoneLat, zoneLng);
    const faltan = { nombre: zoneName.trim() ? null : t("restaurantes.configuracion.zonas.faltaNombre"), lat: errorLat ?? (lat === null ? t("restaurantes.configuracion.zonas.faltaCoordenada") : null), lng: errorLng ?? (lng === null ? t("restaurantes.configuracion.zonas.faltaCoordenada") : null) };
    setErroresZona(faltan);
    if (faltan.nombre || faltan.lat || faltan.lng || lat === null || lng === null) return;
    setCreatingZone(true);
    try {
      const created = await createKnownZone(fetch, apiBaseUrl, token, propertyId, { name: zoneName.trim(), lat, lng });
      setZonas((prev) => (prev ? [created, ...prev] : [created]));
      setZoneName("");
      setZoneLat("");
      setZoneLng("");
      setZonePegado("");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.configuracion.error.agregarZona"));
    } finally {
      setCreatingZone(false);
    }
  }

  async function handleDeleteZone(zone: KnownZone) {
    const ok = await confirmar({
      titulo: t("restaurantes.configuracion.quitar.titulo", { zona: zone.name }),
      descripcion: t("restaurantes.configuracion.quitar.descripcion"),
      tono: "danger",
      confirmar: t("restaurantes.configuracion.quitar.confirmar"),
    });
    if (!ok) return;
    setDeletingZoneId(zone.id);
    try {
      await deleteKnownZone(fetch, apiBaseUrl, token, propertyId, zone.id);
      setZonas((prev) => (prev ? prev.filter((z) => z.id !== zone.id) : prev));
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.configuracion.error.quitarZona"));
    } finally {
      setDeletingZoneId(null);
    }
  }

  const textoZona = (valor: string | null): string => {
    const clave = ZONA_HORARIA_OPTIONS.find((o) => o.value === valor)?.clave;
    return clave ? t(clave) : (valor ?? t("restaurantes.configuracion.tz.porDefecto"));
  };

  if (!canManage) {
    return (
      <PageContainer padding="none">
        <PageHeader titulo={t("restaurantes.configuracion.titulo")} />
        <SinPermiso titulo={t("restaurantes.configuracion.sinAcceso")} mensaje={t("restaurantes.configuracion.soloAdmin")} />
      </PageContainer>
    );
  }

  const conexion = (
    <>
      <ParadasWhatsapp conNumero={Boolean(whatsapp?.phoneNumberId) || avance?.conectada === true} avance={avance ?? null} />
      <ConectarWhatsappMeta
        apiBaseUrl={apiBaseUrl}
        token={token}
        propertyId={propertyId}
        branchId={null}
        onConectado={(numero) => {
          setWhatsapp({ phoneNumberId: numero });
          setPhoneNumberId(numero);
          setConexiones((n) => n + 1);
        }}
      />
      <Plegado titulo={t("restaurantes.configuracion.whatsapp.yaTengo")}>
        <p className="m-0 mb-3 text-xs text-muted-foreground">{t("restaurantes.configuracion.whatsapp.descripcion")}</p>
        <form onSubmit={handleSaveWhatsapp} className="flex flex-wrap items-end gap-2">
          <FormField label={t("restaurantes.configuracion.whatsapp.campo")} className="min-w-0 flex-1">
            <Input
              id="config-whatsapp-phone-number-id"
              value={phoneNumberId}
              onChange={(e) => {
                setPhoneNumberId(e.target.value);
                setWhatsappSaved(false);
              }}
              placeholder="109876543210123"
              required
            />
          </FormField>
          <Button type="submit" loading={savingWhatsapp}>
            {t("restaurantes.configuracion.guardar")}
          </Button>
          {whatsappSaved && <StatusBadge tone="success" dot={false}>{t("restaurantes.configuracion.guardado")}</StatusBadge>}
        </form>
      </Plegado>
    </>
  );

  return (
    <PageContainer padding="none" className="pb-24">
      <PageHeader titulo={t("restaurantes.configuracion.titulo")} />

      {error && <EstadoError mensaje={error} onReintentar={() => void load()} />}

      {conectarPrimero === null && !error ? <EstadoCargando etiqueta={t("restaurantes.configuracion.cargando")} /> : null}
      {conectarPrimero ? (
        <Tarjeta titulo={<span className="flex items-center gap-2.5"><LogoServicio nombre="WhatsApp" />{t("restaurantes.configuracion.whatsapp.conecta")}</span>} etiqueta={t("restaurantes.configuracion.whatsapp.conecta")}>
          <div className="flex flex-col gap-4">
            <p className="m-0 text-ui text-muted-foreground">{t("restaurantes.configuracion.whatsapp.conectaTexto")}</p>
            {conexion}
          </div>
        </Tarjeta>
      ) : null}

      <Tarjeta variante="flush" titulo={t("restaurantes.configuracion.grupo.negocio")}>
        <div>
          {conectarPrimero === false ? (
            <Plegado
              titulo={t("restaurantes.configuracion.whatsapp.titulo")}
              icono={MessageCircle}
              valor={avance && avance.total > 0 ? t("restaurantes.configuracion.whatsapp.conectadoAvance", { n: avance.aprobados, total: avance.total }) : t("restaurantes.configuracion.whatsapp.conectado")}
            >
              <div className="flex flex-col gap-4">{conexion}</div>
            </Plegado>
          ) : null}
          {capacidades?.transferencias !== false && <DatosTransferenciaTarjeta apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} puedeEditar={role === "owner"} />}
          <Plegado titulo={t("restaurantes.configuracion.tz.titulo")} icono={Clock} valor={zonaHoraria ? textoZona(zonaHoraria.zonaHoraria) : ""}>
            <p className="m-0 mb-3 text-xs text-muted-foreground">{t("restaurantes.configuracion.tz.descripcion")}</p>
          {!zonaHoraria && !error && <EstadoCargando etiqueta={t("restaurantes.configuracion.cargando")} />}
          {zonaHoraria && (
            <form onSubmit={handleSaveZonaHoraria} className="flex flex-wrap items-end gap-2">
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Label htmlFor="config-zona-horaria">{t("restaurantes.configuracion.tz.campo")}</Label>
                <Selector
                  id="config-zona-horaria"
                  value={zonaHorariaSelect}
                  onChange={(e) => {
                    setZonaHorariaSelect(e.target.value);
                    setZonaHorariaSaved(false);
                  }}
                >
                  <option value={SIN_CONFIGURAR}>{t("restaurantes.configuracion.tz.porDefecto")}</option>
                  {ZONA_HORARIA_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {t(opt.clave)}
                    </option>
                  ))}
                </Selector>
              </div>
              <Button type="submit" loading={savingZonaHoraria}>
                {t("restaurantes.configuracion.guardar")}
              </Button>
              {zonaHorariaSaved && <StatusBadge tone="success" dot={false}>{t("restaurantes.configuracion.guardado")}</StatusBadge>}
            </form>
          )}
          </Plegado>
          <Plegado
            titulo={t("restaurantes.configuracion.zonas.titulo")}
            icono={MapPin}
            valor={!zonas ? "" : zonas.length === 0 ? t("restaurantes.configuracion.zonas.ninguna") : t("restaurantes.configuracion.zonas.cuenta", { count: zonas.length })}
          >
            <p className="m-0 mb-3 text-xs text-muted-foreground">{t("restaurantes.configuracion.zonas.descripcion")}</p>
          <form onSubmit={handleCreateZone} noValidate className="grid grid-cols-2 items-start gap-2">
            <FormField label={t("restaurantes.configuracion.zonas.nombre")} error={erroresZona.nombre} className="col-span-2">
              {/* // i18n-ignorar: ejemplo de colonia (dato), igual en ingles */}
              <Input id="config-zona-nombre" value={zoneName} onChange={(e) => setZoneName(e.target.value)} placeholder="Altabrisa" required />
            </FormField>
            <FormField label={t("restaurantes.configuracion.zonas.pegado")} hint={t("restaurantes.configuracion.zonas.pegadoAyuda")} error={errorPegado} className="col-span-2">
              <Input id="config-zona-pegado" value={zonePegado} onChange={(e) => pegarPunto(e.target.value)} />
            </FormField>
            <div className="col-span-2">
              <ElegirPunto valor={puntoZona} nombre={zoneName} alElegir={(c) => ponerPunto(c.lat, c.lng)} centro={zonas?.flatMap((z) => (z.lat !== null && z.lng !== null ? [{ lat: z.lat, lng: z.lng }] : []))[0] ?? null} />
            </div>
            <div className="col-span-2">
              <Plegado titulo={t("restaurantes.configuracion.zonas.escribir")} abierto={Boolean(erroresZona.lat || erroresZona.lng)}>
                <div className="grid grid-cols-2 items-start gap-2">
            <FormField label={t("restaurantes.configuracion.zonas.latitud")} error={erroresZona.lat}>
              <Input id="config-zona-lat" value={zoneLat} onChange={(e) => setZoneLat(e.target.value)} placeholder="21.0619" required />
            </FormField>
            <FormField label={t("restaurantes.configuracion.zonas.longitud")} error={erroresZona.lng}>
              <Input id="config-zona-lng" value={zoneLng} onChange={(e) => setZoneLng(e.target.value)} placeholder="-89.6216" required />
            </FormField>
                </div>
              </Plegado>
            </div>
            <Button type="submit" variant="outline" loading={creatingZone} className="col-span-2 justify-self-start">
              {t("restaurantes.configuracion.zonas.agregar")}
            </Button>
          </form>

          <div className="filas mt-3 flex flex-col">
            {!zonas && !error && <EstadoCargando etiqueta={t("restaurantes.configuracion.zonas.cargando")} />}
            {zonas && zonas.length === 0 && <p className="m-0 py-2 text-ui text-muted-foreground">{t("restaurantes.configuracion.zonas.vacio")}</p>}
            {zonas &&
              zonas.map((z) => (
                <div key={z.id} className="flex items-center justify-between gap-3 py-2">
                  <div>
                    <p className="li-t">{z.name}</p>
                    {z.lat === null || z.lng === null ? (
                      <p className="mt-0.5 text-xs text-muted-foreground">{t("restaurantes.configuracion.zonas.sinCoordenadas")}</p>
                    ) : (
                      <a href={urlVerEnMapa(z.lat, z.lng)!} target="_blank" rel="noopener noreferrer" title={`${z.lat}, ${z.lng}`} className="mt-0.5 inline-flex items-center text-xs text-primary underline max-md:min-h-11">
                        {t("restaurantes.configuracion.zonas.verEnMapa")}
                      </a>
                    )}
                  </div>
                  <Button type="button" variant="ghost" size="icon-sm" className="max-md:size-11" aria-label={t("restaurantes.configuracion.zonas.quitarAria", { zona: z.name })} onClick={() => void handleDeleteZone(z)} disabled={deletingZoneId === z.id}>
                    <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                  </Button>
                </div>
              ))}
          </div>
          </Plegado>
          <AvisoEnCaminoTarjeta apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} puedeEditar={STAFF_INVITE_ROLES.has(role)} />
        </div>
      </Tarjeta>

      <Tarjeta variante="flush" titulo={t("restaurantes.configuracion.grupo.agente")}>
        <AgenteWhatsappSeccion apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} {...(nombreSucursal ? { nombreSucursal } : {})} />
      </Tarjeta>
      {dialogo}
    </PageContainer>
  );
}
