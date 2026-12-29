// Cobros y conciliacion (N4, migracion 117; paridad Rappi): lo cobrado por dia, sucursal y metodo, contra el cierre del dia, SoftRestaurant y
// las liquidaciones de Uber Eats, Rappi y DiDi importadas A MANO (CSV), mas el % de ventas por apps contra directo. Solo owner/admin (`cfo.ver`).
// Una comparacion sin dato del otro lado se pinta «—» (nunca 0). La importacion pasa por una vista previa que muestra la organizacion y la
// sucursal destino antes de guardar; solo viajan fecha, numero de pedido y montos.
import { ConLogo, LogosServicio } from "../../../components/LogoServicio.tsx";
import { useCallback, useEffect, useId, useState } from "react";
import { Banknote, CalendarCheck, ChevronDown, Receipt, Upload } from "@atiende/ui/iconos";
import {
  Button,
  CifraKpi,
  CifraTexto,
  DataTable,
  EstadoCargando,
  EstadoError,
  EstadoVacio,
  FormDialog,
  Label,
  PageContainer,
  PageHeader,
  Plegado,
  Selector,
  Tarjeta,
  cn,
  notify,
  useT, DialogClose } from "@atiende/ui";
import { BarraPartes, partesCuadran, type ParteBarra } from "@atiende/ui/plan/BarraPartes";
import { CampoFecha } from "@atiende/ui/plan/CampoFecha";
import { CuadreDia, type FilaCuadre } from "@atiende/ui/plan/CuadreDia";
import { ZonaArchivo } from "@atiende/ui/plan/ZonaArchivo";
import { useFormatos } from "@atiende/ui/i18n/formato";
import { comun } from "@atiende/ui/i18n/comun";
import { restaurantesCobros } from "@atiende/ui/i18n/restaurantes/cobros";
import { SinPermiso } from "../components/SinPermiso.tsx";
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
  const [consulta, setConsulta] = useState<{ readonly desde: string; readonly hasta: string; readonly alcance: "sucursal" | "cuenta" }>(() => ({ desde: haceDias(hoyIso(), 6), hasta: hoyIso(), alcance: "sucursal" }));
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
    <PageContainer padding="none">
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
        <SinPermiso titulo={t("restaurantes.cobros.sinAcceso")} mensaje={t("restaurantes.cobros.soloGestion")} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2" data-testid="cobros-filtros">
            <CampoFecha
              rango
              etiqueta={t("restaurantes.cobros.fechas")}
              valor={{ desde: consulta.desde, hasta: consulta.hasta }}
              max={hoyIso()}
              alCambiar={({ desde, hasta }) => setConsulta((c) => ({ ...c, desde, hasta }))}
              className="h-11 w-auto sm:h-9"
              data-testid="cobros-fechas"
            />
            <Label htmlFor="cobros-alcance" className="sr-only">
              {t("restaurantes.cobros.alcance")}
            </Label>
            <Selector id="cobros-alcance" value={consulta.alcance} wrapperClassName="w-auto min-w-44" onChange={(e) => setConsulta((c) => ({ ...c, alcance: e.target.value === "cuenta" ? "cuenta" : "sucursal" }))}>
              <option value="sucursal">{t("restaurantes.cobros.alcance.sucursal")}</option>
              <option value="cuenta">{t("restaurantes.cobros.alcance.cuenta")}</option>
            </Selector>
          </div>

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

/** «$1,385.00 de más» o «de menos»: lo que el otro registro tiene frente a lo cobrado (la diferencia del servidor es cobrado menos el otro). */
function useSobra() {
  const t = useT(restaurantesCobros);
  return (dif: number) => t(dif < 0 ? "restaurantes.cobros.demas" : "restaurantes.cobros.demenos", { monto: formatoMxn(Math.abs(dif)) });
}

/** Un día y sucursal: lo cobrado contra el cierre y contra SoftRestaurant, a la misma escala; al abrir, los métodos de pago, las apps y las diferencias con su signo. */
function FilaDia({ d, sucursal, dia }: { readonly d: DiaCobros; readonly sucursal: string; readonly dia: string }) {
  const t = useT(restaurantesCobros);
  const sobra = useSobra();
  const id = useId();
  const [abierta, setAbierta] = useState(false);
  const detalle: readonly (readonly [string, string])[] = [
    [t("restaurantes.cobros.col.efectivo"), formatoMxn(d.porMetodo.efectivo)],
    [t("restaurantes.cobros.col.tarjeta"), formatoMxn(d.porMetodo.tarjeta)],
    [t("restaurantes.cobros.col.transferencia"), formatoMxn(d.porMetodo.transferencia)],
    [t("restaurantes.cobros.col.plataformas"), formatoMxn(d.plataformasBrutoCentavos)],
    [t("restaurantes.cobros.col.contraCierre"), diferencia(d.diferenciaCierreCentavos)],
    [t("restaurantes.cobros.col.contraSr"), diferencia(d.diferenciaSrCentavos)],
  ];
  const cierre: FilaCuadre = {
    id: "cierre",
    etiqueta: t("restaurantes.cobros.col.cierre"),
    valor: d.cierreCentavos,
    texto: d.cierreCentavos === null ? t("restaurantes.cobros.sinCierre") : formatoMxn(d.cierreCentavos),
    ...(d.diferenciaCierreCentavos === null ? {} : d.diferenciaCierreCentavos === 0 ? { veredicto: t("restaurantes.cobros.cuadra") } : { veredicto: t("restaurantes.cobros.noCuadra", { monto: sobra(d.diferenciaCierreCentavos) }), alerta: true }),
  };
  // Contra SoftRestaurant una diferencia es «Distinto», no un error: su reporte puede incluir mostrador.
  const sr: FilaCuadre = {
    id: "sr",
    etiqueta: t("restaurantes.cobros.col.sr"),
    valor: d.softrestaurantCentavos,
    texto: d.softrestaurantCentavos === null ? t("restaurantes.cobros.sinReporte") : formatoMxn(d.softrestaurantCentavos),
    ...(d.diferenciaSrCentavos === null ? {} : { veredicto: d.diferenciaSrCentavos === 0 ? t("restaurantes.cobros.cuadra") : t("restaurantes.cobros.distinto", { monto: sobra(d.diferenciaSrCentavos) }) }),
  };
  return (
    <li data-testid="cobros-dia" data-dia={d.dia} className="border-b border-border last:border-0">
      <button type="button" aria-expanded={abierta} aria-controls={id} onClick={() => setAbierta((v) => !v)} className="relative grid w-full gap-x-6 gap-y-2 px-[18px] py-3 pr-11 text-left transition-colors duration-fast hover:bg-canvas lg:grid-cols-[11rem_minmax(0,1fr)] lg:items-center">
        <span className="flex min-w-0 items-baseline gap-2 text-ui lg:block">
          <span className="font-semibold tabular-nums text-foreground">{dia}</span>
          <span className="block min-w-0 truncate text-xs text-muted-foreground">{sucursal}</span>
        </span>
        <CuadreDia base={{ id: "cobrado", etiqueta: t("restaurantes.cobros.kpi.cobrado"), valor: d.cobradoCentavos, texto: formatoMxn(d.cobradoCentavos) }} contra={[cierre, sr]} />
        <ChevronDown className={cn("absolute right-[18px] top-3.5 size-[18px] text-muted-foreground motion-safe:transition-transform motion-safe:duration-fast", abierta && "rotate-180")} aria-hidden="true" />
      </button>
      <div id={id} hidden={!abierta} className="bg-canvas px-[18px] py-3">
        <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-6">
          {detalle.map(([etiqueta, monto]) => (
            <div key={etiqueta}>
              <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
              <dd className="m-0 text-ui font-medium tabular-nums text-foreground">{monto}</dd>
            </div>
          ))}
        </dl>
        {d.diferenciaCierreCentavos !== null || d.diferenciaSrCentavos !== null ? <p className="m-0 mt-2 text-xs text-muted-foreground">{t("restaurantes.cobros.tabla.signo")}</p> : null}
      </div>
    </li>
  );
}

/** Lo cobrado, partido en cómo se pagó. Si los métodos no suman el total, la barra no se dibuja y quedan escritos. */
function Cobrado({ totales }: { readonly totales: CobrosVista["totales"] }) {
  const t = useT(restaurantesCobros);
  const { efectivo, tarjeta, transferencia, sin_dato: sinDato } = totales.porMetodo;
  const partes: readonly ParteBarra[] = [
    { id: "efectivo", etiqueta: t("restaurantes.cobros.kpi.efectivo"), valor: efectivo, tono: "acento" },
    { id: "tarjeta", etiqueta: t("restaurantes.cobros.kpi.tarjeta"), valor: tarjeta, tono: "medio" },
    { id: "transferencia", etiqueta: t("restaurantes.cobros.kpi.transferencia"), valor: transferencia, tono: "suave" },
    { id: "sin_dato", etiqueta: t("restaurantes.cobros.metodo.sinDato"), valor: sinDato ?? 0, tono: "contorno" },
  ];
  const lista = partes.filter((p) => p.valor !== 0).map((p) => `${p.etiqueta} ${formatoMxn(p.valor)}`);
  const cuadran = partesCuadran(totales.cobradoCentavos, partes);
  return (
    <section className="kpi acc" aria-label={t("restaurantes.cobros.kpi.cobrado")} data-testid="cobros-cobrado">
      <span className="kpi-c">
        <span className="kpi-l">{t("restaurantes.cobros.kpi.cobrado")}</span>
        <span className="placa placa-s" aria-hidden="true">
          <Banknote />
        </span>
      </span>
      <span className="flex flex-wrap items-baseline gap-x-3">
        <b className="kpi-v">
          <CifraTexto texto={formatoMxn(totales.cobradoCentavos)} />
        </b>
        <span className="kpi-s">{t("restaurantes.cobros.kpi.pedidos", { n: totales.pedidos })}</span>
      </span>
      {cuadran ? (
        <div className="mt-2">
          <BarraPartes total={totales.cobradoCentavos} partes={partes} formato={formatoMxn} texto={t("restaurantes.cobros.partes.aria", { lista: lista.join(", ") })} />
        </div>
      ) : (
        <p className="m-0 mt-1 text-xs text-muted-foreground">{lista.join(" · ")}</p>
      )}
    </section>
  );
}

function Contenido({ vista, lotes, nombreSucursal }: { readonly vista: CobrosVista; readonly lotes: readonly LoteLiquidacion[]; readonly nombreSucursal: (id: string) => string }) {
  const t = useT(restaurantesCobros);
  const dia = useDia();
  const { totales, canales } = vista;
  const cuadre = resumenCuadre(vista.dias);
  const conCierre = cuadre.cuadran + cuadre.noCuadran;
  const deQuien = canales.appsFuente === "liquidaciones" ? t("restaurantes.cobros.kpi.appsLiquidaciones") : canales.appsFuente === "softrestaurant" ? t("restaurantes.cobros.kpi.appsSr") : t("restaurantes.cobros.kpi.sinApps");
  return (
    <div className="stack" data-testid="cobros">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Cobrado totales={totales} />
        <div data-testid="cobros-cuadre" className="grid">
          <CifraKpi
            icono={CalendarCheck}
            etiqueta={t("restaurantes.cobros.cuadre.dias")}
            valor={conCierre === 0 ? null : t("restaurantes.cobros.cuadre.valor", { n: cuadre.cuadran, total: conCierre })}
            sub={
              conCierre === 0
                ? t("restaurantes.cobros.cuadre.sinCierres")
                : [cuadre.noCuadran > 0 ? t("restaurantes.cobros.cuadre.noCuadran", { n: cuadre.noCuadran }) : t("restaurantes.cobros.cuadre.conCierre"), cuadre.sinCierre > 0 ? t("restaurantes.cobros.cuadre.sinCierre", { n: cuadre.sinCierre }) : ""].filter(Boolean).join(" · ")
            }
          />
        </div>
      </div>

      <Tarjeta variante="flush" titulo={t("restaurantes.cobros.tabla.titulo")}>
        {vista.dias.length === 0 ? (
          <p role="status" className="px-[18px] pb-4 text-ui text-muted-foreground">
            {t("restaurantes.cobros.vacio")} {t("restaurantes.cobros.vacioMensaje")}
          </p>
        ) : (
          <ul className="m-0 list-none border-t border-border p-0" aria-label={t("restaurantes.cobros.tabla.etiqueta")}>
            {vista.dias.map((d) => (
              <FilaDia key={`${d.dia}|${d.propertyId}`} d={d} dia={dia(d.dia, "diaMes")} sucursal={nombreSucursal(d.propertyId)} />
            ))}
          </ul>
        )}
      </Tarjeta>

      <Tarjeta variante="flush" titulo={t("restaurantes.cobros.plataformas.titulo")} accion={<LogosServicio nombres={Object.values(NOMBRE_PLATAFORMA)} />}>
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
              { id: "plataforma", encabezado: t("restaurantes.cobros.col.plataforma"), principal: true, celda: (p) => <ConLogo nombre={NOMBRE_PLATAFORMA[p.plataforma]} /> },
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
                { id: "plataforma", encabezado: t("restaurantes.cobros.col.plataforma"), celda: (l) => <ConLogo nombre={NOMBRE_PLATAFORMA[l.plataforma]} /> },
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
  const t = useT(comun, restaurantesCobros);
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
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={trabajando}>
              {t("comun.cancelar")}
            </Button>
          </DialogClose>
          <Button type="button" variant="ghost" disabled={trabajando || !archivo} onClick={() => void previsualizar()}>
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
          <ZonaArchivo
            id="cobros-archivo"
            accept=".csv,.txt,.tsv,text/csv"
            alElegir={(a) => void elegirArchivo(a)}
            elegido={archivo?.nombre ?? null}
            deshabilitado={trabajando}
            textos={{ invita: t("restaurantes.cobros.archivo.invita"), ayuda: t("restaurantes.cobros.archivo.ayuda"), cambiar: t("restaurantes.cobros.archivo.cambiar") }}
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
