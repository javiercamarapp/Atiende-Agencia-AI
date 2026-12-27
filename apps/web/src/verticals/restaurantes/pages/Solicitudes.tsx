// Solicitudes (`/reportes/solicitudes`, owner y admin de alcance general): bitacora de solo lectura de importaciones (clientes, SoftRestaurant, menu),
// cierres (incluidos los automaticos) y exportaciones de toda la cuenta, con tipo, estado, quien y cuando. API: GET admin/solicitudes (migracion 116).
import { useEffect, useMemo, useState } from "react";
import { DataTable, EstadoVacio, FormField, PageContainer, PageHeader, Selector, StatusBadge, useT, type DataTableColumna, type StatusTone, type Traductor } from "@atiende/ui";
import { useFormatos, type Formatos } from "@atiende/ui/i18n/formato";
import { BarraPartes } from "@atiende/ui/plan/BarraPartes";
import { restaurantesReportesOps } from "@atiende/ui/i18n/restaurantes/reportesOps";
import { SinPermiso } from "../components/SinPermiso.tsx";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import { TIPOS_SOLICITUD, fetchSolicitudes, type ListaSolicitudes, type Solicitud, type TipoSolicitud } from "../lib/reportes-ops-client.ts";

const GESTION = new Set(["owner", "admin"]);
const TONO: Record<Solicitud["estado"], StatusTone> = { completada: "neutral", aplicada: "neutral", con_rechazos: "warning", reemplazada: "neutral" };

/** Claves `clave=valor` que la bitacora escribe en el detalle (clientes.importados, cfo.sr_importado y las exportaciones) y su etiqueta. */
const CLAVES_DETALLE = ["creados", "actualizados", "sin_cambios", "rechazados", "renglones", "aceptados", "dias", "formato"] as const;
type ClaveDetalle = (typeof CLAVES_DETALLE)[number];
const UUID = /,?\s*(?:sucursal\s+)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * El detalle de la bitacora en texto para personas: «creados=120 actualizados=4» -> «Creados: 120 · Actualizados: 4», la fecha de un cierre
 * en el formato del idioma, sin la huella del archivo ni identificadores internos. Lo que no reconoce se muestra tal cual (puro: con test).
 */
export function detalleLegible(detalle: string | null, t: Traductor, f: Pick<Formatos, "fecha">): string {
  if (detalle === null) return "";
  const limpio = detalle.replace(UUID, "").trim();
  const dia = (iso: string) => f.fecha(`${iso}T12:00:00`, "media");
  // Cierre a mano: la fecha sola. Cierre automatico: «dia AAAA-MM-DD» o «semana AAAA-MM-DD a AAAA-MM-DD».
  if (/^\d{4}-\d{2}-\d{2}$/.test(limpio)) return dia(limpio);
  const cierre = /^(dia|semana) (\d{4}-\d{2}-\d{2})(?: a (\d{4}-\d{2}-\d{2}))?$/.exec(limpio);
  if (cierre) {
    const [, tipo, desde = "", hasta] = cierre;
    return tipo === "dia" || hasta === undefined
      ? t("restaurantes.reportesOps.sol.det.cierreDia", { fecha: dia(desde) })
      : t("restaurantes.reportesOps.sol.det.cierreSemana", { desde: dia(desde), hasta: dia(hasta) });
  }
  const tokens = limpio.split(/[;\s]+/).filter((x) => x !== "");
  const pares = tokens.map((x) => /^([a-z_]+)=(\S*)$/.exec(x));
  if (tokens.length === 0 || pares.some((m) => m === null)) return limpio;
  return pares
    .flatMap((m) => {
      const [, clave = "", valor = ""] = m ?? [];
      if (clave === "archivo") return [];
      if (!(CLAVES_DETALLE as readonly string[]).includes(clave)) return [`${clave}: ${valor}`];
      const etiqueta = t(`restaurantes.reportesOps.sol.det.${clave as ClaveDetalle}`);
      return [`${etiqueta}: ${clave === "formato" ? valor.toUpperCase() : valor}`];
    })
    .join(" · ");
}

/** Aceptados y rechazados de una importación, si la bitácora los trae; `null` = no hay con qué partir la barra (puro: con test). */
export function partesDeImportacion(detalle: string | null): { readonly aceptados: number; readonly rechazados: number } | null {
  if (detalle === null) return null;
  const n = (clave: string): number | null => {
    const m = new RegExp(`(?:^|[;\\s])${clave}=(\\d{1,9})(?=[;\\s]|$)`).exec(detalle);
    return m ? Number(m[1]) : null;
  };
  const rechazados = n("rechazados");
  if (rechazados === null) return null;
  const directos = n("aceptados");
  const [creados, actualizados] = [n("creados"), n("actualizados")];
  const aceptados = directos ?? (creados === null && actualizados === null ? null : (creados ?? 0) + (actualizados ?? 0) + (n("sin_cambios") ?? 0));
  return aceptados === null || aceptados + rechazados === 0 ? null : { aceptados, rechazados };
}

/** El detalle en palabras y, en una importación, la parte que entró. Solo lo rechazado lleva color. */
function Detalle({ s }: { readonly s: Solicitud }) {
  const t = useT(restaurantesReportesOps);
  const f = useFormatos();
  const partes = partesDeImportacion(s.detalle);
  const texto = detalleLegible(s.detalle, t, f);
  if (!partes) return <span className="text-xs text-muted-foreground">{texto}</span>;
  return (
    <div className="w-full min-w-52 max-w-80 text-left">
      <BarraPartes
        total={partes.aceptados + partes.rechazados}
        texto={texto}
        partes={[
          { id: "aceptados", etiqueta: t("restaurantes.reportesOps.sol.det.aceptados"), valor: partes.aceptados, tono: "medio" },
          { id: "rechazados", etiqueta: t("restaurantes.reportesOps.sol.det.rechazados"), valor: partes.rechazados, tono: "aviso" },
        ]}
      />
      <span className="mt-1 block text-xs text-muted-foreground">{texto}</span>
    </div>
  );
}

type Estado = { readonly fase: "cargando" } | { readonly fase: "error"; readonly mensaje: string } | { readonly fase: "ok"; readonly datos: ListaSolicitudes };

export interface SolicitudesPageProps extends RestaurantesShellContext {
  readonly fetchImpl?: typeof fetch;
}

export function SolicitudesPage({ apiBaseUrl, token, propertyId, role, fetchImpl = fetch }: SolicitudesPageProps) {
  const t = useT(restaurantesReportesOps);
  const f = useFormatos();
  const gestion = GESTION.has(role);
  const [tipo, setTipo] = useState<TipoSolicitud | null>(null);
  const [estado, setEstado] = useState<Estado>({ fase: "cargando" });
  const [vuelta, setVuelta] = useState(0);

  useEffect(() => {
    if (!gestion) return undefined;
    let vivo = true;
    setEstado({ fase: "cargando" });
    fetchSolicitudes(fetchImpl, apiBaseUrl, token, propertyId, tipo)
      .then((datos) => vivo && setEstado({ fase: "ok", datos }))
      .catch((err: unknown) => vivo && setEstado({ fase: "error", mensaje: err instanceof Error ? err.message : String(err) }));
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, gestion, tipo, vuelta, fetchImpl]);

  const columnas = useMemo<readonly DataTableColumna<Solicitud>[]>(
    () => [
      { id: "tipo", encabezado: t("restaurantes.reportesOps.sol.col.tipo"), principal: true, celda: (s) => t(`restaurantes.reportesOps.sol.tipo.${s.tipo}`), valorOrden: (s) => s.tipo },
      {
        id: "estado",
        encabezado: t("restaurantes.reportesOps.sol.col.estado"),
        celda: (s) => <StatusBadge tone={TONO[s.estado]}>{t(`restaurantes.reportesOps.sol.estado.${s.estado}`)}</StatusBadge>,
      },
      {
        id: "quien",
        encabezado: t("restaurantes.reportesOps.sol.col.quien"),
        celda: (s) => (s.origen === "sistema" ? t("restaurantes.reportesOps.sol.automatico") : (s.actorNombre ?? t("restaurantes.reportesOps.sol.sinNombre"))),
      },
      { id: "sucursal", encabezado: t("restaurantes.reportesOps.sol.col.sucursal"), celda: (s) => s.sucursal ?? t("restaurantes.reportesOps.sol.todaLaCuenta") },
      { id: "detalle", encabezado: t("restaurantes.reportesOps.sol.col.detalle"), celda: (s) => <Detalle s={s} /> },
      { id: "cuando", encabezado: t("restaurantes.reportesOps.sol.col.cuando"), celda: (s) => f.fechaHora(s.creadaAt), valorOrden: (s) => s.creadaAt, alinear: "right" },
    ],
    [t, f],
  );

  const estadoTabla = estado.fase === "cargando" ? "loading" : estado.fase === "error" ? "error" : undefined;
  const filas = estado.fase === "ok" ? estado.datos.items : [];

  return (
    <PageContainer padding="none" className="gap-3">
      <PageHeader titulo={t("restaurantes.reportesOps.sol.titulo")} descripcion={t("restaurantes.reportesOps.sol.descripcion")} />
      {!gestion ? <SinPermiso titulo={t("restaurantes.reportesOps.sinAcceso")} mensaje={t("restaurantes.reportesOps.sol.soloGestion")} /> : null}
      {gestion ? (
        <div className="max-w-xs">
          <FormField label={t("restaurantes.reportesOps.sol.tipo")}>
            <Selector id="solicitudes-tipo" value={tipo ?? ""} onChange={(e) => setTipo(e.target.value === "" ? null : (e.target.value as TipoSolicitud))}>
              <option value="">{t("restaurantes.reportesOps.sol.tipo.todas")}</option>
              {TIPOS_SOLICITUD.map((x) => (
                <option key={x} value={x}>
                  {t(`restaurantes.reportesOps.sol.tipo.${x}`)}
                </option>
              ))}
            </Selector>
          </FormField>
        </div>
      ) : null}
      {gestion && estado.fase === "ok" && !estado.datos.disponible ? <EstadoVacio titulo={t("restaurantes.reportesOps.noDisponible")} mensaje={estado.datos.motivo} /> : null}
      {gestion && estado.fase === "ok" && estado.datos.disponible && tipo === null && filas.length === 0 ? <EstadoVacio imagen="archivo" titulo={t("restaurantes.reportesOps.sol.ninguna")} mensaje={t("restaurantes.reportesOps.sol.ningunaMensaje")} /> : gestion && !(estado.fase === "ok" && !estado.datos.disponible) ? (
        <DataTable
          etiqueta={t("restaurantes.reportesOps.sol.tabla")}
          columnas={columnas}
          filas={filas}
          obtenerId={(s) => s.id}
          estado={estadoTabla}
          vacio={{ mensaje: t("restaurantes.reportesOps.sol.vacio") }}
          error={{ titulo: t("restaurantes.reportesOps.sol.error"), mensaje: estado.fase === "error" ? estado.mensaje : undefined, onReintentar: () => setVuelta((n) => n + 1) }}
          paginacion={{ tamano: 25 }}
          atributosFila={(s) => ({ "data-tipo": s.tipo })}
        />
      ) : null}
    </PageContainer>
  );
}
