// Lo que le falta a una sucursal inactiva para abrir, con un botón por pendiente y «Activar». La lista sale de GET .../admin/alta-sucursal; la
// última palabra la tiene la base al activar (409 con lo que falte). Se usa en Sucursales y en el Inicio de un restaurante recién registrado.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Clock, MapPin, MessageCircle, Truck, UtensilsCrossed } from "@atiende/ui/iconos";
import { Button, FilaLista, Lista, StatusBadge, notify, useConfirm, useT } from "@atiende/ui";
import { restaurantesAltaSucursal } from "@atiende/ui/i18n/restaurantes/altaSucursal";
import { activarSucursal, fetchPorActivar } from "../../lib/alta-sucursal-client.ts";
import type { PorActivar, SucursalPorActivar } from "../../lib/alta-sucursal-client.ts";
import { AsistenteSucursal } from "./AsistenteSucursal.tsx";
import type { PasoAsistente, SucursalMinima } from "./AsistenteSucursal.tsx";

const ICONO = { menu: UtensilsCrossed, horario: Clock, zona_de_entrega: Truck } as const;

export type LecturaPorActivar = { readonly fase: "cargando" } | { readonly fase: "error" } | { readonly fase: "ok"; readonly datos: PorActivar };

/** Sucursales inactivas con sus pendientes. `activo: false` = el rol no las gestiona: no se pide nada. */
export function usePorActivar(apiBaseUrl: string, token: string, orgSlug: string, activo: boolean): { readonly lectura: LecturaPorActivar; readonly recargar: () => Promise<void> } {
  const [lectura, setLectura] = useState<LecturaPorActivar>({ fase: "cargando" });
  const recargar = useCallback(async () => {
    if (!activo) return;
    try {
      setLectura({ fase: "ok", datos: await fetchPorActivar(fetch, apiBaseUrl, token, orgSlug) });
    } catch {
      setLectura({ fase: "error" });
    }
  }, [apiBaseUrl, token, orgSlug, activo]);
  useEffect(() => {
    void recargar();
  }, [recargar]);
  return { lectura, recargar };
}

export interface ActivacionSucursalProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly orgSlug: string;
  /** Sucursal desde la que se opera. */
  readonly propertyId: string;
  readonly sucursal: SucursalPorActivar;
  readonly origenes: readonly SucursalMinima[];
  /** Le falta la dirección o el punto del mapa (recomendado, no obligatorio). `undefined` = no se sabe. */
  readonly sinUbicacion?: boolean;
  /** Ofrece conectar WhatsApp como siguiente paso (restaurante nuevo). */
  readonly conWhatsapp?: boolean;
  /** La cuenta ya tiene un número conectado. `undefined` = no se sabe. */
  readonly whatsappConectado?: boolean;
  /** Se guardó algo: quien la pinta vuelve a leer. */
  readonly onCambio: () => void;
  readonly onActivada: () => void;
}

export function ActivacionSucursal({ apiBaseUrl, token, orgSlug, propertyId, sucursal, origenes, sinUbicacion, conWhatsapp = false, whatsappConectado, onCambio, onActivada }: ActivacionSucursalProps) {
  const t = useT(restaurantesAltaSucursal);
  const [paso, setPaso] = useState<PasoAsistente | null>(null);
  const [activando, setActivando] = useState(false);
  const { confirmar, dialogo } = useConfirm();
  const faltan = sucursal.pasos.filter((p) => !p.hecho).length;
  // El único botón lleno es el del paso que sigue; cuando ya no falta nada, el de activar.
  const siguiente = sucursal.pasos.find((p) => !p.hecho)?.id;
  const minima: SucursalMinima = { propertyId: sucursal.propertyId, nombre: sucursal.nombre };

  if (!sucursal.seActivaDesdeElPanel) return <p className="m-0 text-ui text-muted-foreground">{t("restaurantes.alta.falta.pausa")}</p>;

  async function activar() {
    const ok = await confirmar({ titulo: t("restaurantes.alta.activarTitulo", { sucursal: sucursal.nombre }), descripcion: t("restaurantes.alta.activarTexto"), confirmar: t("restaurantes.alta.activar"), cancelar: t("restaurantes.alta.cancelar") });
    if (!ok) return;
    setActivando(true);
    try {
      await activarSucursal(fetch, apiBaseUrl, token, orgSlug, sucursal.propertyId);
      notify.success(t("restaurantes.alta.activada", { sucursal: sucursal.nombre }));
      onActivada();
    } catch (err) {
      notify.error(err instanceof Error && err.message ? err.message : t("restaurantes.alta.errorActivar"));
      onCambio(); // la base dijo que algo falta: la lista se pone al día
    } finally {
      setActivando(false);
    }
  }

  const boton = (id: PasoAsistente, hecho: boolean, nombre: string) => {
    const comunes = { size: "sm", variant: hecho ? "ghost" : id === siguiente ? "default" : "outline", className: "max-md:h-11" } as const;
    const aria = t(hecho ? "restaurantes.alta.falta.cambiarAria" : "restaurantes.alta.falta.completarAria", { paso: nombre, sucursal: sucursal.nombre });
    const texto = t(hecho ? "restaurantes.alta.falta.cambiar" : "restaurantes.alta.falta.completar");
    return (
      <span className="flex shrink-0 items-center gap-2">
        {hecho && <StatusBadge tone="neutral" dot={false}>{t("restaurantes.alta.falta.hecho")}</StatusBadge>}
        {/* El menú ya hecho, o sin otra sucursal de dónde copiarlo, se resuelve en Productos: directo. */}
        {id === "menu" && (hecho || origenes.length === 0) ? (
          <Button asChild {...comunes}>
            <Link to={`/restaurantes/${orgSlug}/productos?sucursal=${sucursal.propertyId}`} aria-label={aria}>
              {texto}
            </Link>
          </Button>
        ) : (
          <Button type="button" {...comunes} aria-label={aria} onClick={() => setPaso(id)}>
            {texto}
          </Button>
        )}
      </span>
    );
  };

  return (
    <div data-activacion={sucursal.propertyId}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <p className="sec-t">{t(faltan > 0 ? "restaurantes.alta.falta.titulo" : "restaurantes.alta.falta.listo")}</p>
        <p className="m-0 text-ui font-semibold text-muted-foreground">{t("restaurantes.alta.falta.avance", { hechos: sucursal.pasos.length - faltan, total: sucursal.pasos.length })}</p>
      </div>
      <Lista etiqueta={t("restaurantes.alta.falta.titulo")}>
        {sucursal.pasos.map((p) => (
          <FilaLista key={p.id} icono={p.hecho ? Check : ICONO[p.id]} titulo={t(`restaurantes.alta.falta.${p.id}`)} sub={t(`restaurantes.alta.falta.${p.id}Nota`)} fin={boton(p.id, p.hecho, t(`restaurantes.alta.falta.${p.id}`))} />
        ))}
        {sinUbicacion !== undefined && <FilaLista icono={sinUbicacion ? MapPin : Check} titulo={t("restaurantes.alta.falta.ubicacion")} sub={t("restaurantes.alta.falta.ubicacionNota")} fin={boton("ubicacion", !sinUbicacion, t("restaurantes.alta.falta.ubicacion"))} />}
        {conWhatsapp && (
          <FilaLista
            icono={whatsappConectado ? Check : MessageCircle}
            titulo={t("restaurantes.alta.falta.whatsapp")}
            sub={t("restaurantes.alta.falta.whatsappNota")}
            fin={
              <span className="flex shrink-0 items-center gap-2">
                {whatsappConectado ? <StatusBadge tone="neutral" dot={false}>{t("restaurantes.alta.falta.hecho")}</StatusBadge> : null}
                <Button asChild size="sm" variant={whatsappConectado ? "ghost" : "outline"} className="max-md:h-11">
                  <Link to={`/restaurantes/${orgSlug}/configuracion`}>{t(whatsappConectado ? "restaurantes.alta.falta.cambiar" : "restaurantes.alta.falta.abrir")}</Link>
                </Button>
              </span>
            }
          />
        )}
      </Lista>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="button" variant={faltan > 0 ? "outline" : "default"} className="max-md:h-11 max-md:w-full" disabled={faltan > 0} loading={activando} onClick={() => void activar()} aria-describedby={faltan > 0 ? `faltan-${sucursal.propertyId}` : undefined}>
          {t("restaurantes.alta.activar")}
        </Button>
        {faltan > 0 && (
          <span id={`faltan-${sucursal.propertyId}`} className="text-ui text-muted-foreground">
            {t("restaurantes.alta.falta.restan", { count: faltan, n: faltan })}
          </span>
        )}
      </div>
      {paso && (
        <AsistenteSucursal
          apiBaseUrl={apiBaseUrl}
          token={token}
          orgSlug={orgSlug}
          propertyId={propertyId}
          sucursal={minima}
          solo={paso}
          origenes={origenes}
          onCerrar={(cambio) => {
            setPaso(null);
            if (cambio) onCambio();
          }}
        />
      )}
      {dialogo}
    </div>
  );
}
