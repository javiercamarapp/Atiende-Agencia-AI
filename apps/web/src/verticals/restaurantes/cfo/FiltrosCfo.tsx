// CFO-07 · barra de filtros fija del CFO: rango (atajos + personalizado, máx. 400 días), selector múltiple de sucursales con «Todas»
// (para el admin acotado dice «Tus N sucursales»), «Comparar contra», conmutador Total / Por sucursal y Exportar.
// Todo es un control real: el estado vive en la URL (la dueña de ese estado es `CfoLayout`), nada es maqueta.
import { useEffect, useState } from "react";
import { Download, SlidersHorizontal, Store } from "lucide-react";
import { COMPARAR_CFO } from "@atiende/domain-restaurantes/cfo";
import type { AlcanceVista, CompararCfo } from "@atiende/domain-restaurantes/cfo";
import { Button, Checkbox, Input, Selector, Popover, PopoverContent, PopoverTrigger, RadioSegmentado, Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger, cn, traductorActivo, useT } from "@atiende/ui";
import { restaurantesCfo } from "@atiende/ui/i18n/restaurantes/cfo";
import { ATAJOS_RANGO, ETIQUETA_COMPARAR, atajoActivo, errorDeRango, etiquetaRango, type FiltrosCfo, type VistaCfo } from "./filtros-url.ts";
import type { FormatoExportacionCfo } from "./cfo-client.ts";

export interface ExportarProps {
  /** El rol puede exportar (`cfo.exportar`) y la ruta existe (si respondió 404 se oculta). */
  readonly visible: boolean;
  /** La sección también sale en el PDF. */
  readonly pdf: boolean;
  readonly exportando: FormatoExportacionCfo | null;
  readonly onExportar: (formato: FormatoExportacionCfo) => void;
}

export interface FiltrosCfoProps {
  readonly filtros: FiltrosCfo;
  readonly alcance: AlcanceVista;
  readonly hoy: string;
  readonly onCambiar: (cambios: Partial<FiltrosCfo>) => void;
  readonly exportar: ExportarProps;
  /** La pestaña responde a «Total / Por sucursal». */
  readonly porSucursal: boolean;
}

const tr = traductorActivo(restaurantesCfo);

/** «Todas» o «Tus N sucursales» (admin acotado) o los nombres elegidos (en el idioma activo). */
export function etiquetaSucursales(alcance: AlcanceVista, elegidas: readonly string[] | null): string {
  const permitidas = alcance.sucursales;
  if (elegidas === null) return alcance.organizacionCompleta ? tr("restaurantes.cfo.filtros.todasSucursales") : tr("restaurantes.cfo.tusSucursales", { n: permitidas.length });
  if (elegidas.length === 1) return permitidas.find((s) => s.propertyId === elegidas[0])?.nombre ?? tr("restaurantes.cfo.filtros.unaSucursal");
  return tr("restaurantes.cfo.filtros.nSucursales", { n: elegidas.length });
}

function SelectorSucursales({ filtros, alcance, onCambiar }: Pick<FiltrosCfoProps, "filtros" | "alcance" | "onCambiar">) {
  const t = useT(restaurantesCfo);
  const permitidas = alcance.sucursales;
  const elegidas = filtros.sucursales;
  const etiquetaTodas = alcance.organizacionCompleta ? t("restaurantes.cfo.filtros.todas") : t("restaurantes.cfo.tusSucursales", { n: permitidas.length });
  function alternar(id: string) {
    if (elegidas === null) return onCambiar({ sucursales: [id] });
    const sigue = elegidas.includes(id) ? elegidas.filter((x) => x !== id) : [...elegidas, id];
    onCambiar({ sucursales: sigue.length === 0 ? null : sigue });
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="min-w-0 flex-1 justify-start gap-1.5 sm:flex-none" aria-label={t("restaurantes.cfo.filtros.sucursalesAria", { etiqueta: etiquetaSucursales(alcance, elegidas) })} data-testid="filtro-sucursales">
          <Store className="size-3.5" aria-hidden="true" />
          <span className="truncate">{etiquetaSucursales(alcance, elegidas)}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72" aria-label={t("restaurantes.cfo.filtros.elegirSucursales")}>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-xs font-medium text-muted-foreground">{t("restaurantes.cfo.filtros.sucursales")}</legend>
          <Checkbox label={etiquetaTodas} checked={elegidas === null} onChange={() => onCambiar({ sucursales: null })} data-testid="sucursal-todas" />
          <div className="max-h-56 space-y-2 overflow-y-auto border-t border-line2 pt-2">
            {permitidas.map((s) => (
              <Checkbox
                key={s.propertyId}
                label={s.activa === false ? t("restaurantes.cfo.filtros.inactiva", { nombre: s.nombre }) : s.nombre}
                checked={elegidas !== null && elegidas.includes(s.propertyId)}
                onChange={() => alternar(s.propertyId)}
                data-testid={`sucursal-${s.propertyId}`}
              />
            ))}
          </div>
          {alcance.organizacionCompleta && elegidas !== null && <p className="text-xs text-muted-foreground">{t("restaurantes.cfo.filtros.parcial")}</p>}
        </fieldset>
      </PopoverContent>
    </Popover>
  );
}

function SelectorRango({ filtros, hoy, onCambiar }: Pick<FiltrosCfoProps, "filtros" | "hoy" | "onCambiar">) {
  const t = useT(restaurantesCfo);
  const activo = atajoActivo(filtros.desde, filtros.hasta, hoy);
  const [personalizado, setPersonalizado] = useState(activo === "personalizado");
  const [desde, setDesde] = useState(filtros.desde);
  const [hasta, setHasta] = useState(filtros.hasta);
  // Si la URL cambia desde fuera (enlace compartido, botón Atrás), los campos siguen al estado real.
  useEffect(() => {
    setDesde(filtros.desde);
    setHasta(filtros.hasta);
    if (atajoActivo(filtros.desde, filtros.hasta, hoy) === "personalizado") setPersonalizado(true);
  }, [filtros.desde, filtros.hasta, hoy]);

  const error = personalizado ? errorDeRango(desde, hasta) : null;
  function cambiarAtajo(id: string) {
    if (id === "personalizado") {
      setPersonalizado(true);
      return;
    }
    setPersonalizado(false);
    const a = ATAJOS_RANGO.find((x) => x.id === id);
    if (a) onCambiar(a.rango(hoy));
  }
  function editar(nuevoDesde: string, nuevoHasta: string) {
    setDesde(nuevoDesde);
    setHasta(nuevoHasta);
    if (errorDeRango(nuevoDesde, nuevoHasta) === null) onCambiar({ desde: nuevoDesde, hasta: nuevoHasta });
  }
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="cfo-rango" className="sr-only">
          {t("restaurantes.cfo.filtros.rango")}
        </label>
        <Selector id="cfo-rango" size="sm" value={personalizado ? "personalizado" : activo} onChange={(e) => cambiarAtajo(e.target.value)} wrapperClassName="w-full sm:w-40" data-testid="filtro-rango">
          {ATAJOS_RANGO.map((a) => (
            <option key={a.id} value={a.id}>
              {a.etiqueta}
            </option>
          ))}
          <option value="personalizado">{t("restaurantes.cfo.filtros.personalizado")}</option>
        </Selector>
        {personalizado && (
          <>
            <label htmlFor="cfo-desde" className="sr-only">
              {t("restaurantes.cfo.filtros.desde")}
            </label>
            <Input id="cfo-desde" type="date" value={desde} max={hoy} onChange={(e) => editar(e.target.value, hasta)} className="h-[var(--control-sm)] min-w-0 flex-1 sm:w-36 sm:flex-none" aria-invalid={error ? true : undefined} aria-describedby={error ? "cfo-rango-error" : undefined} />
            <span aria-hidden="true" className="text-xs text-muted-foreground">
              {t("restaurantes.cfo.filtros.separador")}
            </span>
            <label htmlFor="cfo-hasta" className="sr-only">
              {t("restaurantes.cfo.filtros.hasta")}
            </label>
            <Input id="cfo-hasta" type="date" value={hasta} max={hoy} onChange={(e) => editar(desde, e.target.value)} className="h-[var(--control-sm)] min-w-0 flex-1 sm:w-36 sm:flex-none" aria-invalid={error ? true : undefined} aria-describedby={error ? "cfo-rango-error" : undefined} />
          </>
        )}
        {!error && (
          <p className={cn("text-xs text-muted-foreground", personalizado && "sr-only")} data-testid="rango-actual">
            {etiquetaRango(filtros.desde, filtros.hasta)}
          </p>
        )}
      </div>
      {error ? (
        <p id="cfo-rango-error" role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Lo que en el teléfono va dentro de «Filtros»: comparación, vista y exportar. `en` separa los id cuando la hoja está abierta. */
function FiltrosSecundarios({ en, filtros, onCambiar, exportar, porSucursal }: Omit<FiltrosCfoProps, "alcance" | "hoy"> & { readonly en: "barra" | "hoja" }) {
  const t = useT(restaurantesCfo);
  const idComparar = `cfo-comparar-${en}`;
  return (
    <>
      <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:flex-nowrap">
        <label htmlFor={idComparar} className="shrink-0 text-xs text-muted-foreground">
          {t("restaurantes.cfo.filtros.comparar")}
        </label>
        <Selector id={idComparar} size="sm" value={filtros.comparar} onChange={(e) => onCambiar({ comparar: e.target.value as CompararCfo })} wrapperClassName="w-full sm:w-52" data-testid={en === "barra" ? "filtro-comparar" : "filtro-comparar-hoja"}>
          {COMPARAR_CFO.map((c) => (
            <option key={c} value={c}>
              {ETIQUETA_COMPARAR[c]}
            </option>
          ))}
        </Selector>
      </div>
      {/* Envuelto: el padre directo de un segmentado va en una sola linea (contenido.css §3); sin envoltura esa regla
          impedia que esta barra de filtros se partiera y en el movil la pagina CFO media ~950 px de ancho. */}
      {porSucursal && <div className="min-w-0 max-w-full">
        <RadioSegmentado<VistaCfo>
          name={en === "barra" ? "cfo-vista" : "cfo-vista-hoja"}
          label={t("restaurantes.cfo.filtros.vista")}
          opciones={[
            { id: "total", rotulo: t("restaurantes.cfo.filtros.total") },
            { id: "sucursal", rotulo: t("restaurantes.cfo.filtros.porSucursal") },
          ]}
          value={filtros.vista}
          onChange={(v) => onCambiar({ vista: v })}
          className="gap-1"
        />
      </div>}
      {exportar.visible && (
        <div className="flex items-center gap-1.5 md:ml-auto" role="group" aria-label={t("restaurantes.cfo.filtros.exportar")}>
          <Button type="button" variant="outline" size="sm" loading={exportar.exportando === "xlsx"} disabled={exportar.exportando !== null} onClick={() => exportar.onExportar("xlsx")} className="gap-1.5" aria-label={t("restaurantes.cfo.filtros.exportarExcel")} title={t("restaurantes.cfo.filtros.exportarExcel")}>
            <Download className="size-3.5" aria-hidden="true" />
            {t("restaurantes.cfo.filtros.excel")}
          </Button>
          {exportar.pdf && <Button type="button" variant="outline" size="sm" loading={exportar.exportando === "pdf"} disabled={exportar.exportando !== null} onClick={() => exportar.onExportar("pdf")} className="gap-1.5" aria-label={t("restaurantes.cfo.filtros.exportarPdf")} title={t("restaurantes.cfo.filtros.exportarPdf")}>
            <Download className="size-3.5" aria-hidden="true" />
            {t("restaurantes.cfo.filtros.pdf")}
          </Button>}
        </div>
      )}
    </>
  );
}

export function FiltrosCfoBarra({ filtros, alcance, hoy, onCambiar, exportar, porSucursal }: FiltrosCfoProps) {
  const t = useT(restaurantesCfo);
  const secundarios = { filtros, onCambiar, exportar, porSucursal };
  return (
    <section aria-label={t("restaurantes.cfo.filtros.aria")} data-testid="cfo-filtros" className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <SelectorRango filtros={filtros} hoy={hoy} onCambiar={onCambiar} />
        <div className="flex w-full min-w-0 items-center gap-2 sm:contents">
          <SelectorSucursales filtros={filtros} alcance={alcance} onCambiar={onCambiar} />
          <Sheet>
            <SheetTrigger asChild>
              <Button type="button" variant="outline" size="sm" className="shrink-0 gap-1.5 sm:hidden" data-testid="filtros-mas">
                <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                {t("restaurantes.cfo.filtros.mas")}
              </Button>
            </SheetTrigger>
            <SheetContent side="bottom" aria-describedby={undefined} data-testid="filtros-hoja" className="flex flex-col items-start gap-4">
              <SheetHeader>
                <SheetTitle>{t("restaurantes.cfo.filtros.mas")}</SheetTitle>
              </SheetHeader>
              <FiltrosSecundarios en="hoja" {...secundarios} />
            </SheetContent>
          </Sheet>
        </div>
        <div className="hidden w-full min-w-0 flex-wrap items-center gap-2 sm:flex xl:w-auto xl:flex-1">
          <FiltrosSecundarios en="barra" {...secundarios} />
        </div>
      </div>
    </section>
  );
}
