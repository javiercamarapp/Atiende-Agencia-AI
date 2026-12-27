// Cobros y conciliacion (N4, migracion 117; paridad Rappi): lo cobrado por dia, sucursal y metodo, contra el cierre del dia, SoftRestaurant y
// las liquidaciones de Uber Eats, Rappi y DiDi importadas A MANO (CSV), mas el % de ventas por apps contra directo. Solo owner/admin (`cfo.ver`).
// Una comparacion sin dato del otro lado se pinta «—» (nunca 0). La importacion pasa por una vista previa que muestra la organizacion y la
// sucursal destino antes de guardar; solo viajan fecha, numero de pedido y montos.
import { useCallback, useEffect, useState } from "react";
import { ArrowLeftRight, Banknote, CreditCard, Lock, Receipt, Smartphone, Upload } from "lucide-react";
import { Barras, ChartCard, Dona,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DataTable,
  EstadoCargando,
  EstadoError,
  EstadoVacio,
  FormDialog,
  FormField,
  Input,
  Label,
  PageContainer,
  PageHeader,
  Selector,
  StatCard,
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
  const [consulta, setConsulta] = useState({ desde, hasta });
  const [datos, setDatos] = useState<Carga<CobrosVista>>({ estado: "cargando" });
  const [lotes, setLotes] = useState<readonly LoteLiquidacion[]>([]);
  const [version, setVersion] = useState(0);
  const [importando, setImportando] = useState(false);
  const recargar = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!puedeVer) return undefined;
    let vivo = true;
    setDatos({ estado: "cargando" });
    Promise.all([fetchCobros(f, apiBaseUrl, token, propertyId, { ...consulta, alcance }), fetchLotes(f, apiBaseUrl, token, propertyId).catch(() => [] as const)])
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
  }, [apiBaseUrl, token, propertyId, consulta, alcance, version, puedeVer, f]);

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
              setConsulta({ desde, hasta });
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

/** Suma por fecha: con «toda la cuenta» hay un renglon por sucursal y dia. */
function cobradoPorDia(dias: readonly DiaCobros[]): { dia: string; valor: number }[] {
  const suma = new Map<string, number>();
  for (const d of dias) suma.set(d.dia, (suma.get(d.dia) ?? 0) + (d.cobradoCentavos ?? 0));
  return [...suma].sort(([a], [b]) => a.localeCompare(b)).map(([dia, valor]) => ({ dia, valor }));
}

function Contenido({ vista, lotes, nombreSucursal }: { readonly vista: CobrosVista; readonly lotes: readonly LoteLiquidacion[]; readonly nombreSucursal: (id: string) => string }) {
  const t = useT(restaurantesCobros);
  const dia = useDia();
  const { totales, canales } = vista;
  const porDia = cobradoPorDia(vista.dias);
  // Una comparación que ningún día trae (sin cierre, sin SoftRestaurant, sin apps) no ocupa columnas llenas de «—».
  const hayCierre = vista.dias.some((d) => d.cierreCentavos !== null);
  const haySr = vista.dias.some((d) => d.softrestaurantCentavos !== null);
  const hayApps = vista.dias.some((d) => d.plataformasBrutoCentavos !== null);
  return (
    <div className="stack" data-testid="cobros">
      <div className="kpis k5">
        <StatCard tono="dark" icon={Receipt} label={t("restaurantes.cobros.kpi.cobrado")} value={formatoMxn(totales.cobradoCentavos)} nota={t("restaurantes.cobros.kpi.pedidos", { n: totales.pedidos })} />
        <StatCard icon={Banknote} label={t("restaurantes.cobros.kpi.efectivo")} value={formatoMxn(totales.porMetodo.efectivo)} />
        <StatCard icon={CreditCard} label={t("restaurantes.cobros.kpi.tarjeta")} value={formatoMxn(totales.porMetodo.tarjeta)} />
        <StatCard icon={ArrowLeftRight} label={t("restaurantes.cobros.kpi.transferencia")} value={formatoMxn(totales.porMetodo.transferencia)} />
        <StatCard
          icon={Smartphone}
          label={t("restaurantes.cobros.kpi.apps")}
          value={formatoPct(canales.pctApps)}
          nota={
            canales.appsFuente === "liquidaciones"
              ? t("restaurantes.cobros.kpi.appsLiquidaciones")
              : canales.appsFuente === "softrestaurant"
                ? t("restaurantes.cobros.kpi.appsSr")
                : t("restaurantes.cobros.kpi.sinApps")
          }
        />
      </div>

      {vista.dias.length > 0 ? (
        <div className="grid g21">
          <ChartCard titulo={t("restaurantes.cobros.grafica.dias")}>
            <Barras
              valores={porDia.map((d) => d.valor)}
              etiquetas={porDia.map((d) => dia(d.dia, "diaMes"))}
              formato={formatoMxn}
              alto={150}
              aria={`${t("restaurantes.cobros.grafica.dias")}: ${porDia.map((d) => `${dia(d.dia, "diaMes")}, ${formatoMxn(d.valor)}`).join("; ")}`}
            />
          </ChartCard>
          <ChartCard titulo={t("restaurantes.cobros.grafica.metodo")}>
            <Dona
              segmentos={(["efectivo", "tarjeta", "transferencia"] as const).map((m) => ({ etiqueta: t(`restaurantes.cobros.kpi.${m}`), valor: totales.porMetodo[m] ?? 0 })).filter((x) => x.valor > 0)}
              formato={formatoMxn}
            />
          </ChartCard>
        </div>
      ) : null}

      <Card className="flush">
        <CardHeader className="pb-2">
          <CardTitle>{t("restaurantes.cobros.tabla.titulo")}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {hayCierre || haySr ? <p className="px-4 pb-2 text-xs text-muted-foreground">{t("restaurantes.cobros.tabla.signo")}</p> : null}
          <DataTable<DiaCobros>
            etiqueta={t("restaurantes.cobros.tabla.etiqueta")}
            filas={[...vista.dias]}
            obtenerId={(d) => `${d.dia}|${d.propertyId}`}
            vacio={{ titulo: t("restaurantes.cobros.vacio"), mensaje: t("restaurantes.cobros.vacioMensaje") }}
            paginacion={false}
            columnas={[
              { id: "dia", encabezado: t("restaurantes.cobros.col.dia"), principal: true, className: "whitespace-nowrap tabular-nums", celda: (d) => dia(d.dia, "diaMes"), valorOrden: (d) => d.dia },
              { id: "sucursal", encabezado: t("restaurantes.cobros.col.sucursal"), celda: (d) => nombreSucursal(d.propertyId) },
              { id: "efectivo", encabezado: t("restaurantes.cobros.col.efectivo"), alinear: "right", className: "whitespace-nowrap tabular-nums", celda: (d) => formatoMxn(d.porMetodo.efectivo) },
              { id: "tarjeta", encabezado: t("restaurantes.cobros.col.tarjeta"), alinear: "right", className: "whitespace-nowrap tabular-nums", celda: (d) => formatoMxn(d.porMetodo.tarjeta) },
              { id: "transferencia", encabezado: t("restaurantes.cobros.col.transferencia"), alinear: "right", className: "whitespace-nowrap tabular-nums", celda: (d) => formatoMxn(d.porMetodo.transferencia) },
              { id: "total", encabezado: t("restaurantes.cobros.col.total"), alinear: "right", className: "whitespace-nowrap tabular-nums font-semibold", celda: (d) => formatoMxn(d.cobradoCentavos) },
              ...(hayCierre ? [{ id: "cierre", encabezado: t("restaurantes.cobros.col.cierre"), alinear: "right" as const, className: "whitespace-nowrap tabular-nums", celda: (d: DiaCobros) => formatoMxn(d.cierreCentavos) },
              { id: "difCierre", encabezado: t("restaurantes.cobros.col.difCierre"), alinear: "right" as const, className: "whitespace-nowrap tabular-nums", celda: (d: DiaCobros) => diferencia(d.diferenciaCierreCentavos) }] : []),
              ...(haySr ? [{ id: "sr", encabezado: t("restaurantes.cobros.col.sr"), alinear: "right" as const, className: "whitespace-nowrap tabular-nums", celda: (d: DiaCobros) => formatoMxn(d.softrestaurantCentavos) },
              { id: "difSr", encabezado: t("restaurantes.cobros.col.difSr"), alinear: "right" as const, className: "whitespace-nowrap tabular-nums", celda: (d: DiaCobros) => diferencia(d.diferenciaSrCentavos) }] : []),
              ...(hayApps ? [{ id: "apps", encabezado: t("restaurantes.cobros.col.plataformas"), alinear: "right" as const, className: "whitespace-nowrap tabular-nums", celda: (d: DiaCobros) => formatoMxn(d.plataformasBrutoCentavos) }] : []),
            ]}
          />
        </CardContent>
      </Card>

      {vista.plataformas.length === 0 && lotes.length === 0 ? (
        <EstadoVacio icon={Upload} compacto titulo={t("restaurantes.cobros.plataformas.vacio")} mensaje={t("restaurantes.cobros.plataformas.vacioMensaje")} />
      ) : (
      <div className="grid g2 items-start max-[1280px]:grid-cols-1">
      <Card className="flush">
        <CardHeader className="pb-2">
          <CardTitle>{t("restaurantes.cobros.plataformas.titulo")}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <DataTable
            etiqueta={t("restaurantes.cobros.plataformas.etiqueta")}
            filas={[...vista.plataformas]}
            obtenerId={(p) => p.plataforma}
            vacio={{ titulo: t("restaurantes.cobros.plataformas.vacio"), mensaje: t("restaurantes.cobros.plataformas.vacioMensaje") }}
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
        </CardContent>
      </Card>

      <Card className="flush">
        <CardHeader className="pb-2">
          <CardTitle>{t("restaurantes.cobros.lotes.titulo")}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <DataTable<LoteLiquidacion>
            etiqueta={t("restaurantes.cobros.lotes.etiqueta")}
            filas={[...lotes]}
            obtenerId={(l) => l.id}
            vacio={{ titulo: t("restaurantes.cobros.lotes.vacio"), mensaje: "" }}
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
        </CardContent>
      </Card>
      </div>
      )}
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
