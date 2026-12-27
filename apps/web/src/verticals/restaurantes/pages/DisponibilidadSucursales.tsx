// Disponibilidad por sucursal (`/menu/disponibilidad`): matriz producto x sucursal de la MISMA cuenta con precio, disponible y «agotado hasta».
// Lectura: GET admin/catalogo/matriz (alcance general, migracion 116). Edicion (solo owner/admin): los endpoints existentes del catalogo —
// PATCH products/:id/branch-availability (precio y disponible, con bitacora) y POST autopiloto/agotado (agotado hasta manana, con bitacora) — con la
// sucursal de la celda en la ruta. El staff la ve en solo lectura.
import { useEffect, useMemo, useState } from "react";
import { Button, CargandoLogo, DataTable, EstadoError, EstadoVacio, FormDialog, FormField, Input, PageContainer, PageHeader, StatusBadge, Switch, notify, useT, type DataTableColumna } from "@atiende/ui";
import { useFormatos } from "@atiende/ui/i18n/formato";
import { restaurantesReportesOps } from "@atiende/ui/i18n/restaurantes/reportesOps";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import { setBranchAvailability } from "../lib/catalog-client.ts";
import { marcarAgotadoHastaManana } from "../lib/autopiloto-client.ts";
import { fetchMatrizDisponibilidad, type CeldaMatriz, type MatrizDisponibilidad } from "../lib/reportes-ops-client.ts";

type Estado = { readonly fase: "cargando" } | { readonly fase: "error"; readonly mensaje: string } | { readonly fase: "ok"; readonly datos: MatrizDisponibilidad };

interface FilaProducto {
  readonly id: string;
  readonly nombre: string;
  readonly categoria: string | null;
  readonly precioBase: number;
  readonly celdas: ReadonlyMap<string, CeldaMatriz>;
}

interface Edicion {
  readonly producto: FilaProducto;
  readonly sucursal: { readonly id: string; readonly nombre: string };
  readonly celda: CeldaMatriz | null;
}

/** Filas de la matriz: cada producto con sus celdas por sucursal (puro: con test). */
export function filasDeMatriz(m: Extract<MatrizDisponibilidad, { disponible: true }>): readonly FilaProducto[] {
  const porProducto = new Map<string, Map<string, CeldaMatriz>>();
  for (const c of m.celdas) {
    const mapa = porProducto.get(c.productoId) ?? new Map<string, CeldaMatriz>();
    mapa.set(c.sucursalId, c);
    porProducto.set(c.productoId, mapa);
  }
  return m.productos.map((p) => ({ ...p, celdas: porProducto.get(p.id) ?? new Map() }));
}

export interface DisponibilidadSucursalesPageProps extends RestaurantesShellContext {
  readonly fetchImpl?: typeof fetch;
}

export function DisponibilidadSucursalesPage({ apiBaseUrl, token, propertyId, fetchImpl = fetch }: DisponibilidadSucursalesPageProps) {
  const t = useT(restaurantesReportesOps);
  const f = useFormatos();
  const [estado, setEstado] = useState<Estado>({ fase: "cargando" });
  const [vuelta, setVuelta] = useState(0);
  const [edicion, setEdicion] = useState<Edicion | null>(null);

  useEffect(() => {
    let vivo = true;
    setEstado({ fase: "cargando" });
    fetchMatrizDisponibilidad(fetchImpl, apiBaseUrl, token, propertyId)
      .then((datos) => vivo && setEstado({ fase: "ok", datos }))
      .catch((err: unknown) => vivo && setEstado({ fase: "error", mensaje: err instanceof Error ? err.message : String(err) }));
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, vuelta, fetchImpl]);

  const matriz = estado.fase === "ok" && estado.datos.disponible ? estado.datos : null;
  const filas = useMemo(() => (matriz ? filasDeMatriz(matriz) : []), [matriz]);

  const columnas = useMemo<readonly DataTableColumna<FilaProducto>[]>(() => {
    if (!matriz) return [];
    return [
      {
        id: "producto",
        encabezado: t("restaurantes.reportesOps.disp.col.producto"),
        principal: true,
        valorOrden: (p) => p.nombre,
        celda: (p) => (
          <span className="flex flex-col">
            <span className="font-medium text-foreground">{p.nombre}</span>
            <span className="text-xs text-muted-foreground">{p.categoria ?? t("restaurantes.reportesOps.disp.sinCategoria")}</span>
          </span>
        ),
      },
      ...matriz.sucursales.map<DataTableColumna<FilaProducto>>((s) => ({
        id: `sucursal-${s.id}`,
        encabezado: s.nombre,
        celda: (p) => {
          const celda = p.celdas.get(s.id) ?? null;
          const contenido = (
            <span className="flex flex-col items-start gap-0.5" data-testid={`celda-${p.id}-${s.id}`}>
              {celda ? <span className="text-sm tabular-nums text-foreground">{f.moneda(celda.precio)}</span> : null}
              <StatusBadge tone={!celda ? "neutral" : celda.disponible ? "success" : "warning"}>
                {t(!celda ? "restaurantes.reportesOps.disp.noVende" : celda.disponible ? "restaurantes.reportesOps.disp.disponible" : "restaurantes.reportesOps.disp.agotado")}
              </StatusBadge>
              {celda && !celda.disponible && celda.agotadoHasta ? (
                <span className="text-xs text-muted-foreground">{t("restaurantes.reportesOps.disp.agotadoHasta", { fecha: f.fecha(`${celda.agotadoHasta}T12:00:00`, "diaMes") })}</span>
              ) : null}
            </span>
          );
          if (!matriz.puedeEditar) return contenido;
          return (
            <Button variant="ghost" size="xs" className="-mx-3 h-auto py-1" aria-label={t("restaurantes.reportesOps.disp.editar", { producto: p.nombre, sucursal: s.nombre })} onClick={() => setEdicion({ producto: p, sucursal: s, celda })}>
              {contenido}
            </Button>
          );
        },
      })),
    ];
  }, [matriz, t, f]);

  return (
    <PageContainer padding="none" className="gap-3">
      <PageHeader titulo={t("restaurantes.reportesOps.disp.titulo")} descripcion={t("restaurantes.reportesOps.disp.descripcion")} />
      {estado.fase === "cargando" ? <CargandoLogo tamano="panel" etiqueta={t("restaurantes.reportesOps.disp.titulo")} /> : null}
      {estado.fase === "error" ? <EstadoError titulo={t("restaurantes.reportesOps.disp.error")} mensaje={estado.mensaje} onReintentar={() => setVuelta((n) => n + 1)} /> : null}
      {estado.fase === "ok" && !estado.datos.disponible ? <EstadoVacio titulo={t("restaurantes.reportesOps.noDisponible")} mensaje={estado.datos.motivo} /> : null}
      {matriz && !matriz.puedeEditar ? <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.reportesOps.disp.soloLectura")}</p> : null}
      {matriz ? (
        <DataTable
          etiqueta={t("restaurantes.reportesOps.disp.tabla")}
          columnas={columnas}
          filas={filas}
          obtenerId={(p) => p.id}
          vacio={{ mensaje: t("restaurantes.reportesOps.disp.vacio") }}
          paginacion={{ tamano: 25 }}
        />
      ) : null}
      {edicion ? (
        <DialogoCelda
          edicion={edicion}
          onCerrar={() => setEdicion(null)}
          onGuardar={async (cambio) => {
            if (cambio.tipo === "agotar") {
              await marcarAgotadoHastaManana(fetchImpl, apiBaseUrl, token, edicion.sucursal.id, edicion.producto.id);
              notify.success(t("restaurantes.reportesOps.disp.agotadoManana"));
            } else {
              await setBranchAvailability(fetchImpl, apiBaseUrl, token, edicion.sucursal.id, edicion.producto.id, {
                ...(cambio.precio !== undefined ? { price: cambio.precio } : {}),
                ...(cambio.disponible !== undefined ? { isAvailable: cambio.disponible } : {}),
              });
              notify.success(t("restaurantes.reportesOps.disp.guardado"));
            }
            setEdicion(null);
            setVuelta((n) => n + 1);
          }}
        />
      ) : null}
    </PageContainer>
  );
}

type Cambio = { readonly tipo: "agotar" } | { readonly tipo: "guardar"; readonly precio?: number; readonly disponible?: boolean };

function DialogoCelda({ edicion, onCerrar, onGuardar }: { readonly edicion: Edicion; readonly onCerrar: () => void; readonly onGuardar: (c: Cambio) => Promise<void> }) {
  const t = useT(restaurantesReportesOps);
  const { producto, sucursal, celda } = edicion;
  const [precioTexto, setPrecioTexto] = useState(String(celda?.precio ?? producto.precioBase));
  const [disponible, setDisponible] = useState(celda?.disponible ?? true);
  const [guardando, setGuardando] = useState(false);
  const precio = Number(precioTexto.trim().replace(",", "."));
  const precioValido = precioTexto.trim() !== "" && Number.isFinite(precio) && precio >= 0;

  const ejecutar = async (cambio: Cambio) => {
    setGuardando(true);
    try {
      await onGuardar(cambio);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.reportesOps.disp.errorGuardar"));
    } finally {
      setGuardando(false);
    }
  };

  // Solo viaja lo que cambio: repetir «no disponible» cancelaba la reposicion automatica de lo agotado por hoy.
  function guardar() {
    if (!precioValido) return;
    const cambio: Cambio = {
      tipo: "guardar",
      ...(!celda || precio !== celda.precio ? { precio } : {}),
      ...(!celda || disponible !== celda.disponible ? { disponible } : {}),
    };
    if (cambio.precio === undefined && cambio.disponible === undefined) onCerrar();
    else void ejecutar(cambio);
  }

  return (
    <FormDialog
      open
      onOpenChange={(abierto) => (abierto ? undefined : onCerrar())}
      titulo={producto.nombre}
      subtitulo={sucursal.nombre}
      onGuardar={guardar}
      guardando={guardando}
      guardarDeshabilitado={!precioValido}
      textoBotonGuardar={t("restaurantes.reportesOps.disp.guardar")}
      anchoClase="max-w-2xl"
    >
      <div className="flex flex-col gap-3">
        <FormField label={t("restaurantes.reportesOps.disp.precio")} error={precioValido ? undefined : t("restaurantes.reportesOps.disp.precioInvalido")}>
          <Input inputMode="decimal" value={precioTexto} onChange={(e) => setPrecioTexto(e.target.value)} />
        </FormField>
        <label className="flex items-center justify-between gap-3 text-sm text-foreground">
          {t("restaurantes.reportesOps.disp.disponibleEtiqueta")}
          <Switch checked={disponible} onCheckedChange={setDisponible} aria-label={t("restaurantes.reportesOps.disp.disponibleEtiqueta")} />
        </label>
        {celda && celda.disponible ? (
          <Button type="button" variant="outline" disabled={guardando} onClick={() => void ejecutar({ tipo: "agotar" })}>
            {t("restaurantes.reportesOps.disp.agotarManana")}
          </Button>
        ) : null}
      </div>
    </FormDialog>
  );
}
