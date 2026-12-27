// CFO-08 · «Importar reporte de SoftRestaurant»: sucursal -> tipo de reporte -> archivo (.csv o .xlsx, máx. 5 MB) -> mapeo asistido -> vista previa
// (aceptados, rechazados y errores por renglón, sin escribir nada) -> confirmar. La importación es idempotente: el mismo archivo con el mismo mapeo responde
// «Este archivo ya estaba cargado». Las columnas de cliente NO se suben (se excluyen en el navegador y el servidor las vuelve a rechazar).
import { useMemo, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { MAX_RENGLONES_SR } from "@atiende/domain-restaurantes/cfo";
import type { AlcanceVista, ImportacionSrVista, TipoLayoutSr, VistaPreviaSr } from "@atiende/domain-restaurantes/cfo";
import { Button, Callout, Checkbox, DataTable, FormDialog, FormField, Label, Selector, notify, traductorActivo, useT } from "@atiende/ui";
import type { Clave } from "@atiende/ui";
import { restaurantesCfoSr } from "@atiende/ui/i18n/restaurantes/cfoSr";
import { importarSr, vistaPreviaSr, type ContextoCfo, type CuerpoImportarSr } from "./cfo-client.ts";
import { MapeoColumnasSr } from "./MapeoColumnasSr.tsx";
import {
  ArchivoImportacionError,
  IMPORTACION_MAX_BYTES,
  TIPOS_REPORTE_SR,
  camposFaltantes,
  camposRepetidos,
  columnasPersonales,
  nombresPersonales,
  MENSAJE_ERROR_LOCAL,
  construirTablaSr,
  detectarFilaEncabezado,
  leerArchivoSr,
  sugerirMapeoSr,
  sugerirTipo,
  type ArchivoSrLeido,
  type MapeoSr,
} from "./sr-importacion-navegador.ts";
import { entero, pesosExactos } from "./formato.ts";
import { diaCorto } from "./piezas-b.tsx";

const tr = traductorActivo(restaurantesCfoSr);
/** Renglones de la vista previa: nombre de cada columna en palabras (las llaves son las que se guardan). */
const COLUMNA_MUESTRA: Readonly<Record<string, Clave>> = {
  folio: "restaurantes.cfoSr.campo.folio",
  dia_negocio: "restaurantes.cfoSr.col.diaVenta",
  hora_local: "restaurantes.cfoSr.campo.hora",
  tipo_servicio: "restaurantes.cfoSr.campo.servicio",
  forma_pago: "restaurantes.cfoSr.campo.forma_pago",
  tickets: "restaurantes.cfoSr.campo.tickets",
  total_centavos: "restaurantes.cfoSr.campo.total",
  bruta_centavos: "restaurantes.cfoSr.col.bruta",
  descuento_centavos: "restaurantes.cfoSr.campo.descuento",
  cancelado_centavos: "restaurantes.cfoSr.campo.cancelado",
  propina_centavos: "restaurantes.cfoSr.campo.propina",
  iva_centavos: "restaurantes.cfoSr.campo.impuesto",
  neta_centavos: "restaurantes.cfoSr.col.neta",
  cancelado: "restaurantes.cfoSr.campo.cancelada",
};
const SERVICIO_MUESTRA: Readonly<Record<string, Clave>> = {
  comedor: "restaurantes.cfoSr.servicio.comedor",
  para_llevar: "restaurantes.cfoSr.servicio.para_llevar",
  domicilio: "restaurantes.cfoSr.servicio.domicilio",
  rapido: "restaurantes.cfoSr.servicio.rapido",
  otro: "restaurantes.cfoSr.servicio.otro",
};

function valorMuestra(columna: string, v: string | number | boolean | null | undefined): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return tr(v ? "restaurantes.cfoSr.si" : "restaurantes.cfoSr.no");
  if (columna.endsWith("_centavos")) return pesosExactos(Number(v));
  if (columna === "dia_negocio") return diaCorto(String(v));
  if (columna === "tipo_servicio") return SERVICIO_MUESTRA[String(v)] ? tr(SERVICIO_MUESTRA[String(v)]!) : String(v);
  return String(v);
}

// i18n-ignorar: referencia en espanol; en pantalla sale restaurantes.cfoSr.yaCargado
export const MENSAJE_YA_CARGADO = "Este archivo ya estaba cargado";

export interface ImportarSrDialogoProps {
  readonly abierto: boolean;
  readonly onCerrar: () => void;
  readonly api: ContextoCfo;
  readonly sucursales: AlcanceVista["sucursales"];
  /** Se llama tras una importación (nueva o repetida): la pestaña recarga lotes y cuadre. */
  readonly onTerminado: () => void;
}

const mensajeDe = (err: unknown, porDefecto: string): string => (err instanceof Error ? err.message : porDefecto);
const MB = IMPORTACION_MAX_BYTES / (1024 * 1024);

export function ImportarSrDialogo({ abierto, onCerrar, api, sucursales, onTerminado }: ImportarSrDialogoProps) {
  const t = useT(restaurantesCfoSr);
  const [propertyId, setPropertyId] = useState<string>(sucursales.length === 1 ? sucursales[0]!.propertyId : "");
  const [tipo, setTipo] = useState<TipoLayoutSr>("resumen_servicio");
  const [archivo, setArchivo] = useState<ArchivoSrLeido | null>(null);
  const [filaEnc, setFilaEnc] = useState(0);
  const [mapeo, setMapeo] = useState<MapeoSr>({});
  const [vista, setVista] = useState<VistaPreviaSr | null>(null);
  const [resultado, setResultado] = useState<ImportacionSrVista | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmarFolio, setConfirmarFolio] = useState(false);
  /** Columnas que la ayuda de UX excluyó y la persona recuperó («Esta columna NO es de clientes»): siguen sometidas al parser de su campo. */
  const [incluidas, setIncluidas] = useState<ReadonlySet<number>>(new Set());
  const inputRef = useRef<HTMLInputElement | null>(null);

  function reiniciar() {
    setArchivo(null);
    setFilaEnc(0);
    setMapeo({});
    setVista(null);
    setResultado(null);
    setError(null);
    setConfirmarFolio(false);
    setIncluidas(new Set());
    if (inputRef.current) inputRef.current.value = "";
  }

  const encabezados = archivo ? (archivo.filas[filaEnc] ?? []) : [];
  const nombresPers = archivo ? nombresPersonales(archivo.filas, filaEnc) : new Map<number, string>();
  const personales = new Set([...nombresPers.keys()].filter((i) => !incluidas.has(i)));
  const filasDatos = archivo ? Math.max(0, archivo.filas.length - filaEnc - 1) : 0;
  const maximo = MAX_RENGLONES_SR[tipo];
  const excedeTope = filasDatos > maximo;
  const mapeoListo = archivo !== null && camposFaltantes(tipo, mapeo).length === 0 && camposRepetidos(mapeo).length === 0;
  // Cada celda pasa por el parser de su campo: lo que no pasa no viaja (el renglón va en blanco) y se informa sin mostrar el valor.
  // El folio nunca puede ser una columna que el encabezado marcó como personal, ni siquiera recuperada con la casilla.
  const todasPersonales = useMemo(() => new Set(nombresPers.keys()), [archivo, filaEnc]);
  const construida = useMemo(() => (archivo && mapeoListo ? construirTablaSr(archivo.filas, filaEnc, tipo, mapeo, { confirmarFolio, columnasPersonales: todasPersonales }) : null), [archivo, mapeoListo, filaEnc, tipo, mapeo, confirmarFolio, todasPersonales]);
  const erroresLocales = construida?.errores ?? [];
  const descartadosLocales = construida?.renglonesDescartados ?? 0;
  const vaciadosLocales = construida?.datosVaciados ?? 0;
  const desplazamiento = construida?.desplazamiento ?? 0;
  const puedeRevisar = propertyId !== "" && mapeoListo && !excedeTope && !trabajando;

  function sugerir(filas: readonly (readonly string[])[], f: number, t: TipoLayoutSr) {
    setMapeo(sugerirMapeoSr(filas[f] ?? [], t, new Set(columnasPersonales(filas, f))));
    setVista(null);
    // Otro renglón de encabezados u otro tipo de reporte es otro análisis: se pierden las confirmaciones.
    setConfirmarFolio(false);
    setIncluidas(new Set());
  }

  async function elegirArchivo(file: File | undefined) {
    setVista(null);
    setResultado(null);
    setError(null);
    if (!file) {
      setArchivo(null);
      return;
    }
    setLeyendo(true);
    try {
      const leido = await leerArchivoSr(file);
      const f = detectarFilaEncabezado(leido.filas);
      const t = sugerirTipo(leido.filas[f] ?? []);
      setArchivo(leido);
      setFilaEnc(f);
      setTipo(t);
      sugerir(leido.filas, f, t);
    } catch (err) {
      setArchivo(null);
      setError(err instanceof ArchivoImportacionError ? err.message : mensajeDe(err, t("restaurantes.cfoSr.errorLeer")));
    } finally {
      setLeyendo(false);
    }
  }

  function cuerpo(): CuerpoImportarSr {
    const { tabla } = construirTablaSr(archivo!.filas, filaEnc, tipo, mapeo, { confirmarFolio, columnasPersonales: todasPersonales });
    return { propertyId, nombreArchivo: archivo!.nombre.replace(/[/\\]/g, "_").slice(0, 120), tabla, tipo };
  }

  async function revisar() {
    if (!archivo) return;
    setError(null);
    setTrabajando(true);
    try {
      setVista(await vistaPreviaSr(api, cuerpo()));
    } catch (err) {
      setVista(null);
      setError(mensajeDe(err, t("restaurantes.cfoSr.errorRevisar")));
    } finally {
      setTrabajando(false);
    }
  }

  async function confirmar() {
    if (!archivo || !vista) return;
    setError(null);
    setTrabajando(true);
    try {
      const r = await importarSr(api, cuerpo());
      setResultado(r);
      if (r.creado) notify.success(t("restaurantes.cfoSr.toastImportado", { n: entero(r.aceptados) }));
      else notify.info(t("restaurantes.cfoSr.toastYaCargado"));
      onTerminado();
    } catch (err) {
      setError(mensajeDe(err, t("restaurantes.cfoSr.errorImportar")));
    } finally {
      setTrabajando(false);
    }
  }

  const cerrar = () => {
    if (trabajando) return;
    reiniciar();
    onCerrar();
  };

  return (
    <FormDialog
      open={abierto}
      onOpenChange={(o) => {
        if (!o) cerrar();
      }}
      titulo={t("restaurantes.cfoSr.importarReporte")}
      subtitulo={t("restaurantes.cfoSr.dialogoSub")}
      anchoClase="max-w-3xl"
      bloquearCierre={trabajando}
      footer={
        resultado ? (
          <>
            <Button type="button" variant="outline" className="rounded-full px-6" onClick={reiniciar}>
              {t("restaurantes.cfoSr.importarOtro")}
            </Button>
            <Button type="button" className="rounded-full px-6" onClick={cerrar}>
              {t("restaurantes.cfoSr.cerrar")}
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="outline" className="rounded-full px-6" onClick={cerrar} disabled={trabajando}>
              {t("restaurantes.cfoSr.cancelar")}
            </Button>
            <Button type="button" variant="outline" className="rounded-full px-6" onClick={() => void revisar()} disabled={!puedeRevisar} loading={trabajando && !vista}>
              {t("restaurantes.cfoSr.revisar")}
            </Button>
            <Button type="button" className="rounded-full px-6" onClick={() => void confirmar()} disabled={!vista || vista.aceptados === 0 || trabajando} loading={trabajando && vista !== null}>
              <Upload />
              {vista ? t("restaurantes.cfoSr.importarN", { count: vista.aceptados, n: entero(vista.aceptados) }) : t("restaurantes.cfoSr.importarReporte")}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3" data-testid="importar-sr">
        {!resultado && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label={t("restaurantes.cfoSr.sucursalReporte")} required hint={t("restaurantes.cfoSr.sucursalAyuda")}>
                <Selector
                  id="sr-sucursal"
                  size="sm"
                  value={propertyId}
                  onChange={(e) => {
                    setPropertyId(e.target.value);
                    setVista(null);
                  }}
                  data-testid="sr-sucursal"
                >
                  <option value="">{t("restaurantes.cfoSr.eligeSucursal")}</option>
                  {sucursales.map((s) => (
                    <option key={s.propertyId} value={s.propertyId}>
                      {s.nombre}
                    </option>
                  ))}
                </Selector>
              </FormField>
              <FormField label={t("restaurantes.cfoSr.tipoReporte")} required hint={TIPOS_REPORTE_SR.find((t) => t.valor === tipo)?.ayuda}>
                <Selector
                  id="sr-tipo"
                  size="sm"
                  value={tipo}
                  onChange={(e) => {
                    const t = e.target.value as TipoLayoutSr;
                    setTipo(t);
                    if (archivo) sugerir(archivo.filas, filaEnc, t);
                  }}
                  data-testid="sr-tipo"
                >
                  {TIPOS_REPORTE_SR.map((t) => (
                    <option key={t.valor} value={t.valor}>
                      {t.etiqueta}
                    </option>
                  ))}
                </Selector>
              </FormField>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="sr-archivo">{t("restaurantes.cfoSr.archivo", { mb: MB })}</Label>
              <input
                id="sr-archivo"
                ref={inputRef}
                type="file"
                accept=".csv,.txt,.tsv,.xlsx,text/csv"
                className="block w-full text-sm text-foreground file:mr-3 file:rounded-full file:border file:border-border file:bg-canvas file:px-3 file:py-1.5 file:text-xs file:font-medium"
                onChange={(e) => void elegirArchivo(e.target.files?.[0])}
                disabled={trabajando}
              />
              {leyendo && <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.cfoSr.leyendo")}</p>}
            </div>
          </>
        )}

        {error && (
          <p role="alert" className="m-0 text-sm text-destructive" data-testid="sr-error">
            {error}
          </p>
        )}

        {archivo && !resultado && (
          <div className="flex flex-col gap-3">
            <p className="m-0 text-xs text-muted-foreground">
              {archivo.nombre}: {t("restaurantes.cfoSr.filasDatos", { count: filasDatos, n: entero(filasDatos) })}
            </p>
            {(erroresLocales.length > 0 || confirmarFolio) && (
              <div className="flex flex-col gap-1.5" data-testid="sr-errores-locales">
                {erroresLocales.length > 0 && (
                  <>
                    <p role="alert" className="m-0 text-sm font-semibold text-destructive">
                      {descartadosLocales > 0 ? t("restaurantes.cfoSr.descartados", { count: descartadosLocales, n: entero(descartadosLocales) }) : ""}
                      {descartadosLocales > 0 && vaciadosLocales > 0 ? "; " : ""}
                      {vaciadosLocales > 0 ? t("restaurantes.cfoSr.vaciados", { count: vaciadosLocales, n: entero(vaciadosLocales) }) : ""}
                    </p>
                    <ul className="m-0 max-h-32 list-disc overflow-auto pl-5 text-xs text-foreground">
                      {erroresLocales.slice(0, 20).map((e) => (
                        <li key={`${e.renglon}-${e.campo}`}>{MENSAJE_ERROR_LOCAL(e)}</li>
                      ))}
                    </ul>
                  </>
                )}
                {(confirmarFolio || erroresLocales.some((e) => e.confirmable)) && (
                  <Checkbox
                    checked={confirmarFolio}
                    onChange={(e) => {
                      setConfirmarFolio(e.target.checked);
                      setVista(null);
                    }}
                    label={t("restaurantes.cfoSr.confirmoFolio")}
                    wrapperClassName="text-sm"
                    data-testid="sr-confirmar-folio"
                  />
                )}
              </div>
            )}
            {excedeTope && (
              <p role="alert" className="m-0 text-sm text-destructive">
                {t("restaurantes.cfoSr.excedeTope", { n: entero(maximo) })}
              </p>
            )}
            <FormField label={t("restaurantes.cfoSr.filaEncabezado")} hint={t("restaurantes.cfoSr.filaEncabezadoAyuda")}>
              <Selector
                id="sr-fila-encabezado"
                size="sm"
                value={String(filaEnc)}
                onChange={(e) => {
                  const f = Number(e.target.value);
                  // El tipo de reporte se ajusta al renglón elegido (un encabezado más abajo puede ser de otro layout).
                  const t = sugerirTipo(archivo.filas[f] ?? []);
                  setFilaEnc(f);
                  setTipo(t);
                  sugerir(archivo.filas, f, t);
                }}
              >
                {archivo.filas.slice(0, 40).map((f, i) => (
                  <option key={i} value={i}>
                    {t("restaurantes.cfoSr.opcionRenglon", { n: String(i + 1), vista: f.filter((c) => c.trim() !== "").slice(0, 3).join(" · ").slice(0, 60) || t("restaurantes.cfoSr.vacio") })}
                  </option>
                ))}
              </Selector>
            </FormField>
            <MapeoColumnasSr
              tipo={tipo}
              encabezados={encabezados}
              personales={personales}
              personalesFolio={todasPersonales}
              excluidas={[...nombresPers.entries()].map(([indice, nombre]) => ({ indice, nombre, incluida: incluidas.has(indice) }))}
              onIncluir={(indice, incluir) => {
                setIncluidas((prev) => {
                  const sig = new Set(prev);
                  if (incluir) sig.add(indice);
                  else sig.delete(indice);
                  return sig;
                });
                if (!incluir) setMapeo((m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v === indice ? null : v])));
                setVista(null);
              }}
              mapeo={mapeo}
              onCambiar={(campo, indice) => {
                setMapeo((m) => ({ ...m, [campo]: indice }));
                setVista(null);
                setConfirmarFolio(false);
              }}
              {...(vista ? { avisoAlias: vista.avisoAlias } : {})}
            />
          </div>
        )}

        {vista && !resultado && (
          <div className="flex flex-col gap-2" data-testid="sr-vista-previa">
            <p className="m-0 text-sm text-foreground">
              <strong>{entero(vista.aceptados)}</strong> {t("restaurantes.cfoSr.aceptados", { count: vista.aceptados })} {t("restaurantes.cfoSr.y")} <strong>{entero(vista.rechazados + descartadosLocales)}</strong> {t("restaurantes.cfoSr.rechazados", { count: vista.rechazados + descartadosLocales })}
              {descartadosLocales > 0 ? t("restaurantes.cfoSr.noEnviados", { n: entero(descartadosLocales) }) : ""}
              {vista.omitidos > 0 ? t("restaurantes.cfoSr.omitidos", { n: entero(vista.omitidos) }) : ""}
              {vista.fechaMin && vista.fechaMax ? t("restaurantes.cfoSr.fechas", { desde: diaCorto(vista.fechaMin), hasta: diaCorto(vista.fechaMax) }) : ""}.
            </p>
            <p className="m-0 text-xs text-muted-foreground">{vista.avisoAlias}</p>
            {vista.advertencias.length > 0 && (
              <Callout tone="warning">
                <ul className="m-0 list-disc pl-4">
                  {vista.advertencias.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </Callout>
            )}
            {vista.errores.length > 0 && (
              <div className="flex flex-col gap-1" data-testid="sr-errores">
                <p className="m-0 text-sm font-semibold text-destructive">
                  {t("restaurantes.cfoSr.erroresPorRenglon", { count: vista.errores.length, n: entero(vista.errores.length) })}
                </p>
                <ul className="m-0 max-h-40 list-disc overflow-auto pl-5 text-xs text-foreground">
                  {vista.errores.map((e, i) => (
                    <li key={`${e.renglon}-${e.campo}-${i}`}>
                      {t("restaurantes.cfoSr.errorRenglon", { renglon: String(e.renglon + desplazamiento), campo: e.campo, motivo: e.motivo })}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {vista.aceptados === 0 && <p className="m-0 text-sm text-destructive">{t("restaurantes.cfoSr.ningunoValido")}</p>}
            {vista.muestra.length > 0 && (
              <div data-testid="sr-muestra">
                <DataTable<Readonly<Record<string, string | number | boolean | null>>>
                  etiqueta={t("restaurantes.cfoSr.muestra")}
                  filas={vista.muestra.slice(0, 5)}
                  obtenerId={(f) => JSON.stringify(f)}
                  paginacion={false}
                  vista="tabla"
                  columnas={Object.keys(vista.muestra[0]!).map((k, i) => ({ id: k, encabezado: COLUMNA_MUESTRA[k] ? t(COLUMNA_MUESTRA[k]!) : k, ...(i === 0 ? { principal: true } : {}), ...(k.endsWith("_centavos") ? { alinear: "right" as const } : {}), className: "whitespace-nowrap tabular-nums", celda: (f) => valorMuestra(k, f[k]) }))}
                />
              </div>
            )}
          </div>
        )}

        {resultado && (
          <div className="flex flex-col gap-2" data-testid="sr-resultado">
            {resultado.creado ? (
              <Callout tone="success" titulo={t("restaurantes.cfoSr.importado")}>
                {t("restaurantes.cfoSr.importadoTexto", { a: entero(resultado.aceptados), r: entero(resultado.rechazados + descartadosLocales) })}
                {descartadosLocales > 0 ? t("restaurantes.cfoSr.noEnviados", { n: entero(descartadosLocales) }) : ""}
                {t("restaurantes.cfoSr.importadoFin")}
              </Callout>
            ) : (
              <Callout tone="info" titulo={t("restaurantes.cfoSr.yaCargado")} data-testid="sr-ya-cargado">
                {t("restaurantes.cfoSr.yaCargadoTexto", { a: entero(resultado.aceptados), r: entero(resultado.rechazados + descartadosLocales) })}
              </Callout>
            )}
            {resultado.errores.length > 0 && (
              <ul className="m-0 max-h-32 list-disc overflow-auto pl-5 text-xs">
                {resultado.errores.map((e, i) => (
                  <li key={`${e.renglon}-${i}`}>
                    {t("restaurantes.cfoSr.errorRenglon", { renglon: String(e.renglon + desplazamiento), campo: e.campo, motivo: e.motivo })}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </FormDialog>
  );
}
