// Solicitudes (`/reportes/solicitudes`, owner y admin de alcance general): bitacora de solo lectura de importaciones (clientes, SoftRestaurant, menu),
// cierres (incluidos los automaticos) y exportaciones de toda la cuenta, con tipo, estado, quien y cuando. API: GET admin/solicitudes (migracion 116).
import { useEffect, useMemo, useState } from "react";
import { DataTable, EstadoVacio, FormField, PageContainer, PageHeader, Selector, StatusBadge, useT, type DataTableColumna, type StatusTone } from "@atiende/ui";
import { useFormatos } from "@atiende/ui/i18n/formato";
import { restaurantesReportesOps } from "@atiende/ui/i18n/restaurantes/reportesOps";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import { TIPOS_SOLICITUD, fetchSolicitudes, type ListaSolicitudes, type Solicitud, type TipoSolicitud } from "../lib/reportes-ops-client.ts";

const GESTION = new Set(["owner", "admin"]);
const TONO: Record<Solicitud["estado"], StatusTone> = { completada: "success", aplicada: "success", con_rechazos: "warning", reemplazada: "neutral" };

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
      { id: "detalle", encabezado: t("restaurantes.reportesOps.sol.col.detalle"), celda: (s) => <span className="text-xs text-muted-foreground">{s.detalle ?? ""}</span> },
      { id: "cuando", encabezado: t("restaurantes.reportesOps.sol.col.cuando"), celda: (s) => f.fechaHora(s.creadaAt), valorOrden: (s) => s.creadaAt, alinear: "right" },
    ],
    [t, f],
  );

  const estadoTabla = estado.fase === "cargando" ? "loading" : estado.fase === "error" ? "error" : undefined;
  const filas = estado.fase === "ok" ? estado.datos.items : [];

  return (
    <PageContainer padding="none" className="gap-3">
      <PageHeader titulo={t("restaurantes.reportesOps.sol.titulo")} descripcion={t("restaurantes.reportesOps.sol.descripcion")} />
      {!gestion ? <EstadoVacio mensaje={t("restaurantes.reportesOps.sol.soloGestion")} /> : null}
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
      {gestion && !(estado.fase === "ok" && !estado.datos.disponible) ? (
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
