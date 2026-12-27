// Disponibilidad por sucursal (`/menu/disponibilidad`): matriz producto x sucursal de la MISMA cuenta con precio, disponible y «agotado hasta».
// Lectura: GET admin/catalogo/matriz (alcance general, migracion 116). Edicion (solo owner/admin): los endpoints existentes del catalogo —
// PATCH products/:id/branch-availability (precio y disponible, con bitacora) y POST autopiloto/agotado (agotado hasta manana, con bitacora) — con la
// sucursal de la celda en la ruta. El staff la ve en solo lectura.
import { useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, CircleAlert, Search } from "lucide-react";
import { Button, CargandoLogo, DataTable, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, EstadoError, EstadoVacio, FormField, FotoPlatillo, Input, PageContainer, PageHeader, StatusBadge, cn, notify, sinAcentos, useT, type DataTableColumna } from "@atiende/ui";
import { useFormatos } from "@atiende/ui/i18n/formato";
import { restaurantesProductos } from "@atiende/ui/i18n/restaurantes/productos";
import { restaurantesReportesOps } from "@atiende/ui/i18n/restaurantes/reportesOps";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import { setBranchAvailability } from "../lib/catalog-client.ts";
import { marcarAgotadoHastaManana } from "../lib/autopiloto-client.ts";
import { useAngosto, useTelefono } from "../components/operacion/useEscritorio.ts";
import { fetchFotosCatalogo } from "../lib/fotos-platillo.ts";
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
}

/** Cuántos agotados hay y en cuántas sucursales (puro: con test). Lo que no se vende ahí no cuenta. */
export function contarAgotados(celdas: readonly CeldaMatriz[]): { readonly agotados: number; readonly sucursales: number } {
  const faltan = celdas.filter((c) => !c.disponible);
  return { agotados: faltan.length, sucursales: new Set(faltan.map((c) => c.sucursalId)).size };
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

const conAgotado = (p: FilaProducto): boolean => [...p.celdas.values()].some((c) => !c.disponible);

/** Primero lo que falta en alguna sucursal; el resto, en el orden del menú (puro: con test). */
export function agotadosPrimero(filas: readonly FilaProducto[]): readonly FilaProducto[] {
  return [...filas].sort((a, b) => Number(conAgotado(b)) - Number(conAgotado(a)));
}

export interface DisponibilidadSucursalesPageProps extends RestaurantesShellContext {
  readonly fetchImpl?: typeof fetch;
}

export function DisponibilidadSucursalesPage({ apiBaseUrl, token, propertyId, fetchImpl = fetch }: DisponibilidadSucursalesPageProps) {
  const t = useT(restaurantesReportesOps, restaurantesProductos);
  const f = useFormatos();
  const [estado, setEstado] = useState<Estado>({ fase: "cargando" });
  const [vuelta, setVuelta] = useState(0);
  const [edicion, setEdicion] = useState<Edicion | null>(null);
  /** En el teléfono se toca el platillo y luego la sucursal. */
  const [elegido, setElegido] = useState<FilaProducto | null>(null);
  const [busca, setBusca] = useState("");
  const telefono = useTelefono();
  const angosto = useAngosto();
  const [fotos, setFotos] = useState<Readonly<Record<string, string>>>({});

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

  useEffect(() => {
    let vivo = true;
    void fetchFotosCatalogo(fetchImpl, apiBaseUrl, token, propertyId).then((f) => vivo && setFotos(f.fotos));
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, fetchImpl]);

  const matriz = estado.fase === "ok" && estado.datos.disponible ? estado.datos : null;
  const filas = useMemo(() => (matriz ? agotadosPrimero(filasDeMatriz(matriz)) : []), [matriz]);
  // En tableta, más de tres sucursales no caben en columnas: la última quedaba cortada.
  const enTelefono = telefono || (angosto && (matriz?.sucursales.length ?? 0) > 3);
  const buscado = sinAcentos(busca.trim());
  const visibles = useMemo(() => (buscado === "" ? filas : filas.filter((p) => sinAcentos(`${p.nombre} ${p.categoria ?? ""}`).includes(buscado))), [filas, buscado]);
  const cuenta = matriz ? contarAgotados(matriz.celdas) : null;

  const columnas = useMemo<readonly DataTableColumna<FilaProducto>[]>(() => {
    if (!matriz) return [];
    return [
      {
        id: "producto",
        encabezado: t("restaurantes.reportesOps.disp.col.producto"),
        principal: true,
        valorOrden: (p) => p.nombre,
        celda: (p) => (
          <span className="flex items-center gap-3">
            <FotoPlatillo src={fotos[p.id] ?? null} nombre={p.nombre} categoria={p.categoria} />
            <span className="flex min-w-0 flex-col">
              <span className="font-medium text-foreground">{p.nombre}</span>
              <span className="text-xs text-muted-foreground">{p.categoria ?? t("restaurantes.reportesOps.disp.sinCategoria")}</span>
            </span>
          </span>
        ),
      },
      ...matriz.sucursales.map<DataTableColumna<FilaProducto>>((s) => ({
        id: `sucursal-${s.id}`,
        encabezado: s.nombre,
        celda: (p) => {
          const celda = p.celdas.get(s.id) ?? null;
          const idCelda = `celda-${p.id}-${s.id}`;
          // Solo lo que falta lleva color: lo disponible es su precio y lo que no se vende, un guion; el estado se lee en voz alta.
          const contenido = (
            <span id={idCelda} className="flex min-h-7 min-w-16 flex-col items-start justify-center gap-1 max-md:items-end" data-testid={idCelda}>
              {!celda ? (
                <span className="text-muted-foreground">
                  <span aria-hidden="true">—</span>
                  <span className="sr-only">{t("restaurantes.disp.noVende")}</span>
                </span>
              ) : (
                <span className="text-sm tabular-nums text-foreground">
                  {f.moneda(celda.precio)}
                  {celda.disponible ? <span className="sr-only"> {t("restaurantes.disp.disponibleEn")}</span> : null}
                </span>
              )}
              {celda && !celda.disponible ? (
                <>
                  <StatusBadge tone="warning">{t("restaurantes.reportesOps.disp.agotado")}</StatusBadge>
                  {celda.agotadoHasta ? <span className="text-xs text-muted-foreground">{t("restaurantes.reportesOps.disp.agotadoHasta", { fecha: f.fecha(`${celda.agotadoHasta}T12:00:00`, "diaMes") })}</span> : null}
                </>
              ) : null}
            </span>
          );
          if (!matriz.puedeEditar) return contenido;
          return (
            <Button variant="ghost" size="xs" className="-mx-3 h-auto py-1 max-md:mx-0 max-md:px-0" aria-label={t("restaurantes.reportesOps.disp.editar", { producto: p.nombre, sucursal: s.nombre })} aria-describedby={idCelda} onClick={() => setEdicion({ producto: p, sucursal: s })}>
              {contenido}
            </Button>
          );
        },
      })),
    ];
  }, [matriz, t, f, fotos]);

  /** Segunda línea del renglón en el teléfono: dónde falta o en cuántas sucursales se vende. */
  const resumenDe = (p: FilaProducto): { readonly texto: string; readonly falta: boolean } => {
    const faltan = (matriz?.sucursales ?? []).filter((x) => p.celdas.get(x.id)?.disponible === false).map((x) => x.nombre);
    if (faltan.length > 0) return { texto: t("restaurantes.disp.agotadoEn", { sucursales: faltan.join(", ") }), falta: true };
    return { texto: p.celdas.size === 0 ? t("restaurantes.disp.noSeVende") : t("restaurantes.disp.seVendeEn", { count: p.celdas.size }), falta: false };
  };
  const abrirPlatillo = (p: FilaProducto) => (matriz && matriz.sucursales.length === 1 && matriz.puedeEditar ? setEdicion({ producto: p, sucursal: matriz.sucursales[0]! }) : setElegido(p));

  return (
    <PageContainer padding="none" className="gap-3">
      <PageHeader titulo={t("restaurantes.reportesOps.disp.titulo")} descripcion={t("restaurantes.reportesOps.disp.descripcion")} />
      {estado.fase === "cargando" ? <CargandoLogo tamano="panel" etiqueta={t("restaurantes.reportesOps.disp.titulo")} /> : null}
      {estado.fase === "error" ? <EstadoError titulo={t("restaurantes.reportesOps.disp.error")} mensaje={estado.mensaje} onReintentar={() => setVuelta((n) => n + 1)} /> : null}
      {estado.fase === "ok" && !estado.datos.disponible ? <EstadoVacio imagen="carta" titulo={t("restaurantes.reportesOps.noDisponible")} mensaje={estado.datos.motivo} /> : null}
      {matriz && !matriz.puedeEditar ? <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.reportesOps.disp.soloLectura")}</p> : null}
      {matriz && filas.length === 0 ? <EstadoVacio imagen="carta" titulo={t("restaurantes.productos.sinProductos")} mensaje={t("restaurantes.reportesOps.disp.vacio")} /> : null}
      {matriz && filas.length > 0 && cuenta ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 flex items-center gap-2 text-base font-semibold text-foreground" data-testid="resumen-agotados">
            {cuenta.agotados > 0 ? (
              <>
                <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-warning" />
                {t("restaurantes.disp.resumen", { productos: t("restaurantes.disp.resumen.agotados", { count: cuenta.agotados }), sucursales: t("restaurantes.disp.resumen.sucursales", { count: cuenta.sucursales }) })}
              </>
            ) : (
              t("restaurantes.disp.resumen.nada")
            )}
          </p>
          <label className="relative block w-full sm:w-72">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" aria-label={t("restaurantes.disp.buscar")} placeholder={t("restaurantes.disp.buscar")} value={busca} onChange={(e) => setBusca(e.target.value)} className="pl-9" />
          </label>
        </div>
      ) : null}
      {matriz && filas.length > 0 && visibles.length === 0 ? (
        <p role="status" className="m-0 text-sm text-muted-foreground">
          {t("restaurantes.disp.sinCoincidencias")}
        </p>
      ) : null}
      {matriz && visibles.length > 0 && !enTelefono ? (
        <DataTable
          key={buscado}
          etiqueta={t("restaurantes.reportesOps.disp.tabla")}
          columnas={columnas}
          filas={visibles}
          obtenerId={(p) => p.id}
          paginacion={{ tamano: 25 }}
        />
      ) : null}
      {matriz && visibles.length > 0 && enTelefono ? (
        <ul className="card m-0 list-none overflow-hidden p-0" aria-label={t("restaurantes.reportesOps.disp.tabla")}>
          {visibles.map((p) => {
            const { texto, falta } = resumenDe(p);
            return (
              <li key={p.id} className="border-t border-border first:border-t-0">
                <button type="button" data-platillo={p.id} onClick={() => abrirPlatillo(p)} className="flex min-h-16 w-full items-center gap-3 px-4 py-2 text-left">
                  <FotoPlatillo src={fotos[p.id] ?? null} nombre={p.nombre} categoria={p.categoria} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground">{p.nombre}</span>
                    <span className={cn("flex min-w-0 items-center gap-1 text-xs", falta ? "font-semibold text-warning" : "text-muted-foreground")}>
                      {falta ? <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" /> : null}
                      <span className="truncate">{texto}</span>
                    </span>
                  </span>
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {matriz && elegido && !edicion ? (
        <Dialog open onOpenChange={(a) => !a && setElegido(null)}>
          <DialogContent size="sm" className="overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{elegido.nombre}</DialogTitle>
              <DialogDescription>{t(matriz.puedeEditar ? "restaurantes.disp.elige" : "restaurantes.reportesOps.disp.soloLectura")}</DialogDescription>
            </DialogHeader>
            <ul className="m-0 list-none p-0">
              {matriz.sucursales.map((suc) => {
                const c = elegido.celdas.get(suc.id) ?? null;
                const cuerpo = (
                  <>
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{suc.nombre}</span>
                    <span className={cn("shrink-0 text-sm tabular-nums", c && !c.disponible ? "font-semibold text-warning" : "text-muted-foreground")}>
                      {!c ? t("restaurantes.disp.noVende") : c.disponible ? f.moneda(c.precio) : t("restaurantes.reportesOps.disp.agotado")}
                    </span>
                  </>
                );
                return (
                  <li key={suc.id} className="border-t border-border first:border-t-0">
                    {matriz.puedeEditar ? (
                      <button type="button" className="flex min-h-14 w-full items-center gap-3 text-left" onClick={() => setEdicion({ producto: elegido, sucursal: suc })}>
                        {cuerpo}
                        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                      </button>
                    ) : (
                      <span className="flex min-h-14 items-center gap-3">{cuerpo}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </DialogContent>
        </Dialog>
      ) : null}
      {edicion ? (
        <DialogoCelda
          edicion={edicion}
          onCerrar={() => {
            setEdicion(null);
            setElegido(null);
          }}
          {...(elegido ? { onVolver: () => setEdicion(null) } : {})}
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
            setElegido(null);
            setVuelta((n) => n + 1);
          }}
        />
      ) : null}
    </PageContainer>
  );
}

type Cambio = { readonly tipo: "agotar" } | { readonly tipo: "guardar"; readonly precio?: number; readonly disponible?: boolean };

/** Agotar en dos toques: el platillo y la opción. El precio es texto; solo se vuelve campo si se pide cambiarlo. */
function DialogoCelda({ edicion, onCerrar, onVolver, onGuardar }: { readonly edicion: Edicion; readonly onCerrar: () => void; readonly onVolver?: () => void; readonly onGuardar: (c: Cambio) => Promise<void> }) {
  const t = useT(restaurantesReportesOps, restaurantesProductos);
  const f = useFormatos();
  const { producto, sucursal } = edicion;
  const celda = producto.celdas.get(sucursal.id) ?? null;
  const vigente = celda?.precio ?? producto.precioBase;
  const [precioTexto, setPrecioTexto] = useState(String(vigente));
  const [conPrecio, setConPrecio] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const precio = Number(precioTexto.trim().replace(",", "."));
  const precioValido = precioTexto.trim() !== "" && Number.isFinite(precio) && precio >= 0;

  const ejecutar = async (cambio: Cambio) => {
    setGuardando(true);
    try {
      await onGuardar(cambio);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("restaurantes.reportesOps.disp.errorGuardar"));
      setGuardando(false);
    }
  };

  const actual = !celda ? null : celda.disponible ? "disponible" : celda.agotadoHasta ? "manana" : "no";
  // Tocar la que ya está solo cierra: repetir «no disponible» cancelaba la reposición automática de lo agotado por hoy.
  const elegir = (id: "disponible" | "manana" | "no") => {
    if (id === actual) return onCerrar();
    void ejecutar(id === "manana" ? { tipo: "agotar" } : { tipo: "guardar", disponible: id === "disponible" });
  };
  const opciones = [
    { id: "disponible", ayuda: null },
    { id: "manana", ayuda: t("restaurantes.disp.opcion.mananaAyuda") },
    { id: "no", ayuda: t("restaurantes.disp.opcion.noAyuda") },
  ] as const;

  return (
    <Dialog open onOpenChange={(abierto) => !abierto && !guardando && onCerrar()}>
      <DialogContent size="sm" className="overflow-y-auto" data-testid="dialogo-celda">
        <DialogHeader>
          <DialogTitle>{producto.nombre}</DialogTitle>
          <DialogDescription>{sucursal.nombre}</DialogDescription>
        </DialogHeader>
        {celda ? (
          <div role="group" aria-label={t("restaurantes.reportesOps.disp.disponibleEtiqueta")} className="grid gap-2">
            {opciones.map((o) => (
              <button
                key={o.id}
                type="button"
                aria-pressed={actual === o.id}
                // Lo que ya está fuera no se puede «agotar hasta mañana»: primero se pone disponible.
                disabled={guardando || (o.id === "manana" && actual === "no")}
                onClick={() => elegir(o.id)}
                className={cn("flex min-h-14 items-center gap-3 rounded-xl border px-4 text-left disabled:opacity-50", actual === o.id ? "border-2 border-primary bg-primary-soft" : "border-border-strong hover:bg-muted")}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-foreground">{t(`restaurantes.disp.opcion.${o.id}`)}</span>
                  {o.ayuda ? <span className="block text-xs text-muted-foreground">{o.ayuda}</span> : null}
                </span>
                {actual === o.id ? <Check aria-hidden="true" className="size-5 shrink-0 text-primary" /> : null}
              </button>
            ))}
          </div>
        ) : null}
        {conPrecio ? (
          <form
            noValidate
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!precioValido) return;
              if (celda && precio === celda.precio) onCerrar();
              else void ejecutar({ tipo: "guardar", precio, ...(celda ? {} : { disponible: true }) });
            }}
          >
            <FormField label={t("restaurantes.reportesOps.disp.precio")} error={precioValido ? undefined : t("restaurantes.reportesOps.disp.precioInvalido")}>
              <Input inputMode="decimal" autoFocus value={precioTexto} onChange={(e) => setPrecioTexto(e.target.value)} />
            </FormField>
            <Button type="submit" className="max-md:h-11" loading={guardando} disabled={!precioValido}>
              {celda ? t("restaurantes.reportesOps.disp.guardar") : t("restaurantes.disp.empezar", { sucursal: sucursal.nombre })}
            </Button>
          </form>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
              <span className="text-sm text-muted-foreground">
                {t("restaurantes.reportesOps.disp.precio")}: <b className="font-semibold tabular-nums text-foreground">{f.moneda(vigente)}</b>
              </span>
              <Button type="button" variant="ghost" className="max-md:h-11" disabled={guardando} onClick={() => setConPrecio(true)}>
                {t("restaurantes.disp.cambiarPrecio")}
              </Button>
            </div>
            {celda ? null : (
              <Button type="button" className="h-auto min-h-14 whitespace-normal py-2" loading={guardando} onClick={() => void ejecutar({ tipo: "guardar", precio: producto.precioBase, disponible: true })}>
                {t("restaurantes.disp.empezar", { sucursal: sucursal.nombre })}
              </Button>
            )}
          </>
        )}
        {onVolver ? (
          <Button type="button" variant="ghost" className="justify-self-start max-md:h-11" disabled={guardando} onClick={onVolver}>
            <ChevronLeft aria-hidden="true" />
            {t("restaurantes.disp.volver")}
          </Button>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
