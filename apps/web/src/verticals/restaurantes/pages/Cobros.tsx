// Cobros y conciliacion (N4, migracion 117; paridad Rappi): lo cobrado por dia, sucursal y metodo, contra el cierre del dia, SoftRestaurant y
// las liquidaciones de Uber Eats, Rappi y DiDi importadas A MANO (CSV), mas el % de ventas por apps contra directo. Solo owner/admin (`cfo.ver`).
// Una comparacion sin dato del otro lado se pinta «—» (nunca 0). La importacion pasa por una vista previa que muestra la organizacion y la
// sucursal destino antes de guardar; solo viajan fecha, numero de pedido y montos.
import { useCallback, useEffect, useId, useState } from "react";
import { ChevronDown, Lock, Receipt, TriangleAlert, Upload } from "lucide-react";
import {
  Button,
  CifraKpi,
  DataTable,
  EstadoCargando,
  EstadoError,
  EstadoVacio,
  FilaKpi,
  FormDialog,
  FormField,
  Input,
  Label,
  PageContainer,
  PageHeader,
  Plegado,
  Selector,
  Tarjeta,
  cn,
  notify,
  useT,
} from "@atiende/ui";
import { useFormatos } from "@atiende/ui/i18n/formato";
import { restaurantesCobros } from "@atiende/ui/i18n/restaurantes/cobros";
import { fechaHoraEsMx } from "../../../lib/formato-fecha.ts";
import { CAMPOS_MAPEO, NOMBRE_PLATAFORMA, PLATAFORMAS_COBRO, fetchCobros, fetchLotes, importarLiquidacion, vistaPreviaLiquidacion } from "../lib/cobros-client.ts";
import type { CobrosVista, CuerpoLiquidacion, LoteLiquidacion, MapeoLiquidacion, Plataforma, VistaPreviaLiquidacion } from "../lib/cobros-client.ts";
import { puedeEn } from "../lib/permisos.ts";
import { desdeError } from "../voz/carga.ts";
import type { Carga } from "../voz/carga.ts";
import { formatoMxn, formatoPct } from "../voz/formato-kpi.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import type { DiaCobros } from "@atiende/domain-restaurantes";

const MAX_BYTES = 2.5 * 1024 * 1024;

function hoyIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function haceDias(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/** Diferencia con signo para la tabla; null = sin dato del otro lado (puro: con test). */
export function diferencia(centavos: number | null): string {
  if (centavos === null) return "—";
  if (centavos === 0) return formatoMxn(0);
  return `${centavos > 0 ? "+" : "−"}${formatoMxn(Math.abs(centavos))}`;
}

export function CobrosPage({ apiBaseUrl, token, propertyId, role, orgSlug, fetchImpl }: RestaurantesShellContext & { readonly fetchImpl?: typeof fetch }) {
  const t = useT(restaurantesCobros);
  const f = fetchImpl ?? fetch;
  const puedeVer = puedeEn(role, "cfo.ver");
  const puedeImportar = puedeEn(role, "cfo.importar_sr");
  const [alcance, setAlcance] = useState<"sucursal" | "cuenta">("sucursal");
  const [hasta, setHasta] = useState(hoyIso);
  const [desde, setDesde] = useState(() => haceDias(hoyIso(), 6));
  // Los tres filtros se aplican juntos con «Consultar».
  const [consulta, setConsulta] = useState<{ readonly desde: string; readonly hasta: string; readonly alcance: "sucursal" | "cuenta" }>({ desde, hasta, alcance: "sucursal" });
  const [datos, setDatos] = useState<Carga<CobrosVista>>({ estado: "cargando" });
  const [lotes, setLotes] = useState<readonly LoteLiquidacion[]>([]);
  const [version, setVersion] = useState(0);
  const [importando, setImportando] = useState(false);
  const recargar = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!puedeVer) return undefined;
    let vivo = true;
    setDatos({ estado: "cargando" });
    Promise.all([fetchCobros(f, apiBaseUrl, token, propertyId, consulta), fetchLotes(f, apiBaseUrl, token, propertyId).catch(() => [] as const)])
      .then(([vista, l]) => {
        if (!vivo) return;
        setDatos({ estado: "listo", datos: vista });
        setLotes(l);
      })
      .catch((err: unknown) => vivo && setDatos(desdeError(err, t("restaurantes.cobros.error"))));
    return () => {
      vivo = false;
    };
    // `t` es estable por idioma; `f` solo cambia con fetchImpl (prop de prueba).
  }, [apiBaseUrl, token, propertyId, consulta, version, puedeVer, f]);

  const nombreSucursal = (id: string) => (datos.estado === "listo" ? (datos.datos.sucursales.find((s) => s.propertyId === id)?.nombre ?? "—") : "—");

  return (
    <PageContainer padding="none" className="gap-3">
      <PageHeader
        titulo={t("restaurantes.cobros.titulo")}
        descripcion={t("restaurantes.cobros.descripcion")}
        acciones={
          puedeImportar && datos.estado === "listo" ? (
            <Button type="button" onClick={() => setImportando(true)}>
              <Upload className="size-4" aria-hidden />
              {t("restaurantes.cobros.importar.boton")}
            </Button>
          ) : null
        }
      />
      {!puedeVer ? (
        <EstadoVacio icon={Lock} titulo={t("restaurantes.cobros.sinAcceso")} mensaje={t("restaurantes.cobros.soloGestion")} />
      ) : (
        <>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setConsulta({ desde, hasta, alcance });
            }}
          >
            <FormField label={t("restaurantes.cobros.desde")}>{(p) => <Input {...p} type="date" value={desde} max={hasta} onChange={(e) => setDesde(e.target.value)} />}</FormField>
            <FormField label={t("restaurantes.cobros.hasta")}>{(p) => <Input {...p} type="date" value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)} />}</FormField>
            <FormField label={t("restaurantes.cobros.alcance")}>
              <Selector id="cobros-alcance" value={alcance} onChange={(e) => setAlcance(e.target.value === "cuenta" ? "cuenta" : "sucursal")}>
                <option value="sucursal">{t("restaurantes.cobros.alcance.sucursal")}</option>
                <option value="cuenta">{t("restaurantes.cobros.alcance.cuenta")}</option>
              </Selector>
            </FormField>
            <Button type="submit" variant="outline">
              {t("restaurantes.cobros.consultar")}
            </Button>
          </form>

          {datos.estado === "cargando" ? (
            <EstadoCargando etiqueta={t("restaurantes.cobros.titulo")} />
          ) : datos.estado === "no_disponible" ? (
            <EstadoVacio icon={Receipt} titulo={t("restaurantes.cobros.noDisponibleTitulo")} mensaje={t("restaurantes.cobros.noDisponible")} />
          ) : datos.estado === "error" ? (
            <EstadoError mensaje={datos.mensaje} onReintentar={recargar} />
          ) : (
            <Contenido vista={datos.datos} lotes={lotes} nombreSucursal={nombreSucursal} />
          )}
        </>
      )}
      {importando && datos.estado === "listo" ? (
        <ImportarDialogo
          abierto={importando}
          onCerrar={() => setImportando(false)}
          onTerminado={recargar}
          sucursales={datos.datos.sucursales}
          sucursalInicial={propertyId}
          orgSlug={orgSlug}
          enviar={(cuerpo, confirmar) => (confirmar ? importarLiquidacion(f, apiBaseUrl, token, propertyId, cuerpo) : vistaPreviaLiquidacion(f, apiBaseUrl, token, propertyId, cuerpo))}
        />
      ) : null}
    </PageContainer>
  );
}

/** Un dia `YYYY-MM-DD` del servidor en el formato del idioma (al mediodia: sin corrimiento de zona). */
function useDia(): (iso: string, estilo?: "diaMes" | "media") => string {
  const f = useFormatos();
  return (iso, estilo = "media") => f.fecha(`${iso}T12:00:00`, estilo);
}

/** Cuántos días cuadran con su cierre; `null` = ninguno tiene cierre con qué comparar (puro: con test). */
export function resumenCuadre(dias: readonly Pick<DiaCobros, "diferenciaCierreCentavos">[]): { readonly cuadran: number; readonly noCuadran: number; readonly sinCierre: number } {
  return {
    cuadran: dias.filter((d) => d.diferenciaCierreCentavos === 0).length,
    noCuadran: dias.filter((d) => d.diferenciaCierreCentavos !== null && d.diferenciaCierreCentavos !== 0).length,
    sinCierre: dias.filter((d) => d.diferenciaCierreCentavos === null).length,
  };
}

/** Contra el cierre: «Cuadra» solo con 0; sin cierre se dice. */
function ContraCierre({ d }: { readonly d: DiaCobros }) {
  const t = useT(restaurantesCobros);
  if (d.diferenciaCierreCentavos === null) return <span className="text-muted-foreground">{t("restaurantes.cobros.sinCierre")}</span>;
  if (d.diferenciaCierreCentavos === 0) return <span>{t("restaurantes.cobros.cuadra")}</span>;
  return (
    <span className="inline-flex items-center gap-1 font-medium text-warning">
      <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
      {t("restaurantes.cobros.noCuadra", { monto: diferencia(d.diferenciaCierreCentavos) })}
    </span>
  );
}

/** Contra SoftRestaurant: una diferencia es «Distinto», no un error: su reporte puede incluir mostrador. */
function ContraSr({ d }: { readonly d: DiaCobros }) {
  const t = useT(restaurantesCobros);
  if (d.diferenciaSrCentavos === null) return <span className="text-muted-foreground">{t("restaurantes.cobros.sinReporte")}</span>;
  return <span>{d.diferenciaSrCentavos === 0 ? t("restaurantes.cobros.cuadra") : t("restaurantes.cobros.distinto", { monto: diferencia(d.diferenciaSrCentavos) })}</span>;
}

const COLUMNAS_DIA = "md:grid md:grid-cols-[5rem_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.4fr)_1.25rem] md:items-center md:gap-4";

/** Un día y sucursal: lo cobrado y contra qué cuadra; al abrir, los métodos de pago, las apps y los montos del otro lado. */
function FilaDia({ d, sucursal, dia }: { readonly d: DiaCobros; readonly sucursal: string; readonly dia: string }) {
  const t = useT(restaurantesCobros);
  const id = useId();
  const [abierta, setAbierta] = useState(false);
  const detalle: readonly (readonly [string, number | null])[] = [
    [t("restaurantes.cobros.col.efectivo"), d.porMetodo.efectivo],
    [t("restaurantes.cobros.col.tarjeta"), d.porMetodo.tarjeta],
    [t("restaurantes.cobros.col.transferencia"), d.porMetodo.transferencia],
    [t("restaurantes.cobros.col.cierre"), d.cierreCentavos],
    [t("restaurantes.cobros.col.sr"), d.softrestaurantCentavos],
    [t("restaurantes.cobros.col.plataformas"), d.plataformasBrutoCentavos],
  ];
  return (
    <li data-testid="cobros-dia" data-dia={d.dia} className="border-b border-border last:border-0">
      <button type="button" aria-expanded={abierta} aria-controls={id} onClick={() => setAbierta((v) => !v)} className={cn("relative block min-h-12 w-full px-[18px] py-2.5 pr-11 text-left text-ui transition-colors duration-fast hover:bg-canvas md:pr-[18px]", COLUMNAS_DIA)}>
        <span className="flex items-baseline justify-between gap-3 md:contents">
          <span className="font-semibold tabular-nums text-foreground">{dia}</span>
          <span className="hidden min-w-0 truncate md:block">{sucursal}</span>
          <span className="font-semibold tabular-nums text-foreground md:text-right">{formatoMxn(d.cobradoCentavos)}</span>
        </span>
        <span className="mt-0.5 block text-xs md:contents md:text-ui">
          <span className="block text-muted-foreground md:hidden">{sucursal}</span>
          <span className="block tabular-nums">
            <span className="text-muted-foreground md:sr-only">{t("restaurantes.cobros.col.contraCierre")}: </span>
            <ContraCierre d={d} />
          </span>
          <span className="block tabular-nums">
            <span className="text-muted-foreground md:sr-only">{t("restaurantes.cobros.col.contraSr")}: </span>
            <ContraSr d={d} />
          </span>
        </span>
        <ChevronDown className={cn("absolute right-[18px] top-3.5 size-[18px] text-muted-foreground motion-safe:transition-transform motion-safe:duration-fast md:static", abierta && "rotate-180")} aria-hidden="true" />
      </button>
      <dl id={id} hidden={!abierta} className={cn("m-0 grid-cols-2 gap-x-6 gap-y-3 bg-canvas px-[18px] py-3 sm:grid-cols-3 lg:grid-cols-6", abierta && "grid")}>
        {detalle.map(([etiqueta, monto]) => (
          <div key={etiqueta}>
            <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
            <dd className="m-0 text-ui font-medium tabular-nums text-foreground">{formatoMxn(monto)}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
}

function Contenido({ vista, lotes, nombreSucursal }: { readonly vista: CobrosVista; readonly lotes: readonly LoteLiquidacion[]; readonly nombreSucursal: (id: string) => string }) {
  const t = useT(restaurantesCobros);
  const dia = useDia();
  const { totales, canales } = vista;
  const cuadre = resumenCuadre(vista.dias);
  const conCierre = cuadre.cuadran + cuadre.noCuadran;
  const hayComparacion = conCierre > 0 || vista.dias.some((d) => d.diferenciaSrCentavos !== null);
  const deQuien = canales.appsFuente === "liquidaciones" ? t("restaurantes.cobros.kpi.appsLiquidaciones") : canales.appsFuente === "softrestaurant" ? t("restaurantes.cobros.kpi.appsSr") : t("restaurantes.cobros.kpi.sinApps");
  return (
    <div className="stack" data-testid="cobros">
      <FilaKpi>
        <CifraKpi tono="dark" etiqueta={t("restaurantes.cobros.kpi.cobrado")} valor={formatoMxn(totales.cobradoCentavos)} sub={t("restaurantes.cobros.kpi.pedidos", { n: totales.pedidos })} />
        {(["efectivo", "tarjeta", "transferencia"] as const).map((m) => (
          <CifraKpi key={m} etiqueta={t(`restaurantes.cobros.kpi.${m}`)} valor={formatoMxn(totales.porMetodo[m])} />
        ))}
      </FilaKpi>

      <Tarjeta variante="flush" titulo={t("restaurantes.cobros.tabla.titulo")}>
        {vista.dias.length === 0 ? (
          <p role="status" className="px-[18px] pb-4 text-ui text-muted-foreground">
            {t("restaurantes.cobros.vacio")} {t("restaurantes.cobros.vacioMensaje")}
          </p>
        ) : (
          <>
            <div className="px-[18px] pb-3">
              <p className="text-xl font-semibold leading-snug tracking-[-.4px] text-foreground" data-testid="cobros-cuadre">
                {conCierre === 0 ? t("restaurantes.cobros.cuadre.sinCierres") : cuadre.noCuadran === 0 ? t("restaurantes.cobros.cuadre.todos", { count: conCierre, n: conCierre }) : t("restaurantes.cobros.cuadre.faltan", { count: cuadre.noCuadran, n: cuadre.noCuadran, total: conCierre })}
              </p>
              {hayComparacion && <p className="text-xs text-muted-foreground">{t("restaurantes.cobros.tabla.signo")}</p>}
            </div>
            <div aria-hidden="true" className={cn("hidden border-y border-border bg-canvas px-[18px] py-2 text-xs font-semibold text-muted-foreground", COLUMNAS_DIA)}>
              <span>{t("restaurantes.cobros.col.dia")}</span>
              <span>{t("restaurantes.cobros.col.sucursal")}</span>
              <span className="text-right">{t("restaurantes.cobros.kpi.cobrado")}</span>
              <span>{t("restaurantes.cobros.col.contraCierre")}</span>
              <span>{t("restaurantes.cobros.col.contraSr")}</span>
              <span />
            </div>
            <ul className="m-0 list-none border-t border-border p-0 md:border-t-0" aria-label={t("restaurantes.cobros.tabla.etiqueta")}>
              {vista.dias.map((d) => (
                <FilaDia key={`${d.dia}|${d.propertyId}`} d={d} dia={dia(d.dia, "diaMes")} sucursal={nombreSucursal(d.propertyId)} />
              ))}
            </ul>
          </>
        )}
      </Tarjeta>

      <Tarjeta variante="flush" titulo={t("restaurantes.cobros.plataformas.titulo")}>
        <p className="px-[18px] pb-3 text-ui text-muted-foreground" data-testid="cobros-apps">
          {canales.pctApps === null ? "" : `${t("restaurantes.cobros.kpi.apps")}: ${formatoPct(canales.pctApps)}. `}
          {deQuien}.{vista.plataformas.length === 0 && lotes.length === 0 ? ` ${t("restaurantes.cobros.plataformas.vacioMensaje")}` : ""}
        </p>
        {vista.plataformas.length > 0 ? (
          <DataTable
            etiqueta={t("restaurantes.cobros.plataformas.etiqueta")}
            filas={[...vista.plataformas]}
            obtenerId={(p) => p.plataforma}
            paginacion={false}
            columnas={[
              { id: "plataforma", encabezado: t("restaurantes.cobros.col.plataforma"), principal: true, celda: (p) => NOMBRE_PLATAFORMA[p.plataforma] },
              { id: "filas", encabezado: t("restaurantes.cobros.col.filas"), alinear: "right", className: "whitespace-nowrap tabular-nums", celda: (p) => p.filas },
              { id: "bruto", encabezado: t("restaurantes.cobros.col.bruto"), alinear: "right", className: "whitespace-nowrap tabular-nums", celda: (p) => formatoMxn(p.brutoCentavos) },
              { id: "comision", encabezado: t("restaurantes.cobros.col.comision"), alinear: "right", className: "whitespace-nowrap tabular-nums", celda: (p) => formatoMxn(p.comisionCentavos) },
              { id: "ajustes", encabezado: t("restaurantes.cobros.col.ajustes"), alinear: "right", className: "whitespace-nowrap tabular-nums", celda: (p) => formatoMxn(p.ajustesCentavos) },
              { id: "neto", encabezado: t("restaurantes.cobros.col.neto"), alinear: "right", className: "whitespace-nowrap tabular-nums font-semibold", celda: (p) => formatoMxn(p.netoCentavos) },
            ]}
          />
        ) : null}
        {lotes.length > 0 ? (
          <Plegado titulo={t("restaurantes.cobros.lotes.titulo")} cuenta={lotes.length}>
            <DataTable<LoteLiquidacion>
              etiqueta={t("restaurantes.cobros.lotes.etiqueta")}
              filas={[...lotes]}
              obtenerId={(l) => l.id}
              paginacion={false}
              columnas={[
                { id: "archivo", encabezado: t("restaurantes.cobros.col.archivo"), principal: true, celda: (l) => l.archivoNombre },
                { id: "plataforma", encabezado: t("restaurantes.cobros.col.plataforma"), celda: (l) => NOMBRE_PLATAFORMA[l.plataforma] },
                { id: "sucursal", encabezado: t("restaurantes.cobros.col.sucursal"), celda: (l) => nombreSucursal(l.propertyId) },
                { id: "periodo", encabezado: t("restaurantes.cobros.col.periodo"), className: "whitespace-nowrap tabular-nums", celda: (l) => t("restaurantes.cobros.periodo", { desde: dia(l.periodoDesde), hasta: dia(l.periodoHasta) }) },
                { id: "neto", encabezado: t("restaurantes.cobros.col.neto"), alinear: "right", className: "whitespace-nowrap tabular-nums", celda: (l) => formatoMxn(l.netoCentavos) },
                { id: "importado", encabezado: t("restaurantes.cobros.col.importado"), alinear: "right", className: "whitespace-nowrap", celda: (l) => fechaHoraEsMx(l.importadoAt, "America/Merida") },
              ]}
            />
          </Plegado>
        ) : null}
      </Tarjeta>
    </div>
  );
}

interface ImportarDialogoProps {
  readonly abierto: boolean;
  readonly onCerrar: () => void;
  readonly onTerminado: () => void;
  readonly sucursales: readonly { readonly propertyId: string; readonly nombre: string }[];
  readonly sucursalInicial: string;
  readonly orgSlug: string;
  readonly enviar: (cuerpo: CuerpoLiquidacion, confirmar: boolean) => Promise<unknown>;
}

function ImportarDialogo({ abierto, onCerrar, onTerminado, sucursales, sucursalInicial, orgSlug, enviar }: ImportarDialogoProps) {
  const t = useT(restaurantesCobros);
  const dia = useDia();
  const [plataforma, setPlataforma] = useState<Plataforma>("rappi");
  const [sucursal, setSucursal] = useState(sucursales.some((s) => s.propertyId === sucursalInicial) ? sucursalInicial : (sucursales[0]?.propertyId ?? ""));
  const [archivo, setArchivo] = useState<{ nombre: string; contenido: string } | null>(null);
  const [mapeo, setMapeo] = useState<MapeoLiquidacion | null>(null);
  const [vista, setVista] = useState<VistaPreviaLiquidacion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [valida, setValida] = useState(false);
  const [trabajando, setTrabajando] = useState(false);

  const cuerpo = (): CuerpoLiquidacion | null =>
    archivo ? { orgSlug, propertyId: sucursal, plataforma, archivoNombre: archivo.nombre.slice(0, 120), contenido: archivo.contenido, ...(mapeo ? { mapeo } : {}) } : null;

  async function elegirArchivo(file: File | undefined) {
    // El anterior se suelta antes de validar: si el nuevo no sirve, no queda nada que enviar bajo su nombre.
    setArchivo(null);
    setValida(false);
    setVista(null);
    setMapeo(null);
    setError(null);
    if (!file) return;
    if (file.size > MAX_BYTES) return setError(t("restaurantes.cobros.importar.muyGrande"));
    try {
      setArchivo({ nombre: file.name, contenido: await file.text() });
    } catch {
      setError(t("restaurantes.cobros.importar.errorLeer"));
    }
  }

  async function previsualizar(m: MapeoLiquidacion | null = mapeo) {
    const c = cuerpo();
    if (!c) return setError(t("restaurantes.cobros.importar.elegirArchivo"));
    setTrabajando(true);
    setError(null);
    try {
      const v = (await enviar({ ...c, ...(m ? { mapeo: m } : {}) }, false)) as VistaPreviaLiquidacion;
      setVista(v);
      setMapeo(v.mapeo);
      setValida(true);
    } catch (err) {
      // Se conserva la vista anterior (encabezados y mapeo) para corregir la columna; importar queda bloqueado hasta una vista valida.
      setValida(false);
      setError(err instanceof Error ? err.message : t("restaurantes.cobros.importar.errorLeer"));
    } finally {
      setTrabajando(false);
    }
  }

  async function importar() {
    const c = cuerpo();
    if (!c) return;
    setTrabajando(true);
    try {
      const r = (await enviar(c, true)) as { creado: boolean; filas: number };
      notify.success(r.creado ? t("restaurantes.cobros.importar.listo", { n: r.filas }) : t("restaurantes.cobros.importar.repetido"));
      onTerminado();
      onCerrar();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.cobros.importar.errorLeer"));
    } finally {
      setTrabajando(false);
    }
  }

  return (
    <FormDialog
      open={abierto}
      onOpenChange={(o) => {
        if (!o) onCerrar();
      }}
      titulo={t("restaurantes.cobros.importar.titulo")}
      subtitulo={t("restaurantes.cobros.importar.subtitulo")}
      anchoClase="max-w-2xl"
      bloquearCierre={trabajando}
      footer={
        <>
          <Button type="button" variant="outline" disabled={trabajando || !archivo} onClick={() => void previsualizar()}>
            {t("restaurantes.cobros.importar.vistaPrevia")}
          </Button>
          <Button type="button" loading={trabajando} disabled={!vista || !valida || vista.aceptados === 0} onClick={() => void importar()} data-testid="cobros-importar-confirmar">
            {t("restaurantes.cobros.importar.confirmar")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="cobros-plataforma">{t("restaurantes.cobros.importar.plataforma")}</Label>
            <Selector
              id="cobros-plataforma"
              value={plataforma}
              onChange={(e) => {
                setPlataforma(e.target.value as Plataforma);
                setVista(null);
              }}
            >
              {PLATAFORMAS_COBRO.map((p) => (
                <option key={p} value={p}>
                  {NOMBRE_PLATAFORMA[p]}
                </option>
              ))}
            </Selector>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="cobros-sucursal">{t("restaurantes.cobros.importar.sucursal")}</Label>
            <Selector
              id="cobros-sucursal"
              value={sucursal}
              onChange={(e) => {
                setSucursal(e.target.value);
                setVista(null);
              }}
            >
              {sucursales.map((s) => (
                <option key={s.propertyId} value={s.propertyId}>
                  {s.nombre}
                </option>
              ))}
            </Selector>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cobros-archivo">{t("restaurantes.cobros.importar.archivo")}</Label>
          <input
            id="cobros-archivo"
            type="file"
            accept=".csv,.txt,.tsv,text/csv"
            className="block w-full text-sm text-foreground file:mr-3 file:rounded-full file:border file:border-border file:bg-canvas file:px-3 file:py-1.5 file:text-xs file:font-medium"
            onChange={(e) => void elegirArchivo(e.target.files?.[0])}
            disabled={trabajando}
          />
        </div>
        {error ? (
          <p role="alert" className="m-0 text-sm text-destructive" data-testid="cobros-importar-error">
            {error}
          </p>
        ) : null}
        {vista ? (
          <div className="flex flex-col gap-2" data-testid="cobros-vista-previa">
            <p className="m-0 rounded-xl bg-secondary px-3 py-2 text-ui font-semibold text-foreground">
              {t("restaurantes.cobros.importar.destino", { organizacion: vista.organizacion.nombre, sucursal: vista.sucursal.nombre })}
            </p>
            <p className="m-0 text-sm">
              {t("restaurantes.cobros.importar.resumen", { aceptados: vista.aceptados, rechazados: vista.rechazados, desde: vista.periodoDesde ? dia(vista.periodoDesde) : "—", hasta: vista.periodoHasta ? dia(vista.periodoHasta) : "—" })}
            </p>
            <p className="m-0 text-sm tabular-nums text-muted-foreground">
              {t("restaurantes.cobros.importar.totales", { bruto: formatoMxn(vista.totales.bruto), comision: formatoMxn(vista.totales.comision), neto: formatoMxn(vista.totales.neto) })}
            </p>
            <fieldset className="m-0 grid grid-cols-1 gap-2 border-0 p-0 sm:grid-cols-3">
              <legend className="mb-1 text-xs font-semibold text-muted-foreground">{t("restaurantes.cobros.importar.mapeo")}</legend>
              {CAMPOS_MAPEO.map((campo) => (
                <div key={campo} className="flex flex-col gap-1">
                  <Label htmlFor={`cobros-mapeo-${campo}`}>{t(`restaurantes.cobros.campo.${campo}`)}</Label>
                  <Selector
                    id={`cobros-mapeo-${campo}`}
                    value={mapeo?.[campo] ?? ""}
                    disabled={trabajando}
                    onChange={(e) => {
                      const nuevo: MapeoLiquidacion = { ...(mapeo ?? {}), [campo]: e.target.value === "" ? undefined : e.target.value };
                      setMapeo(nuevo);
                      void previsualizar(nuevo);
                    }}
                  >
                    <option value="">{t("restaurantes.cobros.importar.sinColumna")}</option>
                    {vista.encabezados.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </Selector>
                </div>
              ))}
            </fieldset>
            {vista.errores.length > 0 ? (
              <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                <span className="font-semibold">{t("restaurantes.cobros.importar.errores")}</span>
                {vista.errores.slice(0, 5).map((e) => (
                  <span key={`${e.renglon}-${e.campo}`}>{t("restaurantes.cobros.importar.errorRenglon", { renglon: e.renglon, motivo: e.motivo })}</span>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </FormDialog>
  );
}
