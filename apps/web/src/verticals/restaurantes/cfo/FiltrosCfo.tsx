// CFO-07 · barra de filtros del CFO en un renglón: rango (atajos y calendario, máx. 400 días), selector múltiple de sucursales con «Todas»
// (para el admin acotado dice «Tus N sucursales») y «Filtros», que guarda «Comparar contra», Total / Por sucursal y Exportar.
// Todo es un control real: el estado vive en la URL (la dueña de ese estado es `CfoLayout`), nada es maqueta.
import { LogoServicio } from "../../../components/LogoServicio.tsx";
import { useState } from "react";
import { Download, SlidersHorizontal, Store } from "@atiende/ui/iconos";
import { COMPARAR_CFO } from "@atiende/domain-restaurantes/cfo";
import type { AlcanceVista, CompararCfo } from "@atiende/domain-restaurantes/cfo";
import { Button, Checkbox, Selector, Popover, PopoverContent, PopoverTrigger, RadioSegmentado, Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger, traductorActivo, useT } from "@atiende/ui";
import { CampoFecha } from "@atiende/ui/plan/CampoFecha";
import { restaurantesCfo } from "@atiende/ui/i18n/restaurantes/cfo";
import { ATAJOS_RANGO, ETIQUETA_COMPARAR, errorDeRango, type FiltrosCfo, type VistaCfo } from "./filtros-url.ts";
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
        <Button type="button" variant="outline" className="h-11 min-w-0 flex-1 justify-start gap-1.5 px-3 min-[861px]:h-9 sm:max-w-56 sm:flex-none" aria-label={t("restaurantes.cfo.filtros.sucursalesAria", { etiqueta: etiquetaSucursales(alcance, elegidas) })} data-testid="filtro-sucursales">
          <Store className="size-3.5" aria-hidden="true" />
          <span className="truncate max-sm:hidden">{etiquetaSucursales(alcance, elegidas)}</span>
          <span className="truncate sm:hidden">{elegidas === null && alcance.organizacionCompleta ? t("restaurantes.cfo.filtros.todasCorto") : etiquetaSucursales(alcance, elegidas)}</span>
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

function SelectorRango({ filtros, hoy, onCambiar, onError }: Pick<FiltrosCfoProps, "filtros" | "hoy" | "onCambiar"> & { readonly onError: (error: string | null) => void }) {
  const t = useT(restaurantesCfo);
  return (
    <CampoFecha
      rango
      etiqueta={t("restaurantes.cfo.filtros.rango")}
      valor={{ desde: filtros.desde, hasta: filtros.hasta }}
      max={hoy}
      atajos={ATAJOS_RANGO.map((a) => ({ id: a.id, etiqueta: a.etiqueta, ...a.rango(hoy) }))}
      alCambiar={(r) => {
        const error = errorDeRango(r.desde, r.hasta);
        onError(error);
        if (error === null) onCambiar({ desde: r.desde, hasta: r.hasta });
      }}
      className="h-11 w-auto min-w-0 shrink-0 px-3 max-sm:max-w-[60%] min-[861px]:h-9"
      data-testid="filtro-rango"
    />
  );
}

/** Lo que va dentro de «Filtros»: comparación, vista y exportar. `en` separa los id del globo (escritorio) y de la hoja (teléfono). */
function FiltrosSecundarios({ en, filtros, onCambiar, exportar, porSucursal }: Omit<FiltrosCfoProps, "alcance" | "hoy"> & { readonly en: "globo" | "hoja" }) {
  const t = useT(restaurantesCfo);
  const idComparar = `cfo-comparar-${en}`;
  return (
    <>
      <div className="grid w-full gap-1.5">
        <label htmlFor={idComparar} className="text-xs font-medium text-muted-foreground">
          {t("restaurantes.cfo.filtros.comparar")}
        </label>
        <Selector id={idComparar} size="sm" value={filtros.comparar} onChange={(e) => onCambiar({ comparar: e.target.value as CompararCfo })} wrapperClassName="w-full" data-testid={en === "globo" ? "filtro-comparar" : "filtro-comparar-hoja"}>
          {COMPARAR_CFO.map((c) => (
            <option key={c} value={c}>
              {ETIQUETA_COMPARAR[c]}
            </option>
          ))}
        </Selector>
      </div>
      {porSucursal && <div className="min-w-0 max-w-full">
        <RadioSegmentado<VistaCfo>
          name={en === "globo" ? "cfo-vista" : "cfo-vista-hoja"}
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
        <div className="flex w-full items-center gap-2 border-t border-border pt-3" role="group" aria-label={t("restaurantes.cfo.filtros.exportar")}>
          <Button type="button" variant="outline" loading={exportar.exportando === "xlsx"} disabled={exportar.exportando !== null} onClick={() => exportar.onExportar("xlsx")} className="h-11 flex-1 gap-1.5 min-[861px]:h-9" aria-label={t("restaurantes.cfo.filtros.exportarExcel")} title={t("restaurantes.cfo.filtros.exportarExcel")}>
            <LogoServicio nombre="Excel" tam="s" />
            {t("restaurantes.cfo.filtros.excel")}
          </Button>
          {exportar.pdf && <Button type="button" variant="outline" loading={exportar.exportando === "pdf"} disabled={exportar.exportando !== null} onClick={() => exportar.onExportar("pdf")} className="h-11 flex-1 gap-1.5 min-[861px]:h-9" aria-label={t("restaurantes.cfo.filtros.exportarPdf")} title={t("restaurantes.cfo.filtros.exportarPdf")}>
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
  const [error, setError] = useState<string | null>(null);
  const secundarios = { filtros, onCambiar, exportar, porSucursal };
  // Lo que está guardado en «Filtros» y no es lo de siempre se cuenta en el botón: nada cambia las cifras sin decirse.
  const activos = Number(filtros.comparar !== "periodo_anterior") + Number(porSucursal && filtros.vista === "sucursal");
  const nombre = activos === 0 ? t("restaurantes.cfo.filtros.mas") : t("restaurantes.cfo.filtros.masN", { n: activos });
  const contenido = (
    <>
      <SlidersHorizontal className="size-4" aria-hidden="true" />
      <span className="max-[430px]:sr-only">{t("restaurantes.cfo.filtros.mas")}</span>
      {activos > 0 && <span className="grid size-[18px] place-items-center rounded-full bg-primary text-xs font-semibold tabular-nums text-primary-foreground">{activos}</span>}
    </>
  );
  return (
    <section aria-label={t("restaurantes.cfo.filtros.aria")} data-testid="cfo-filtros" className="flex w-full min-w-0 flex-wrap items-center gap-2 min-[1180px]:w-auto">
      <SelectorRango filtros={filtros} hoy={hoy} onCambiar={onCambiar} onError={setError} />
      <SelectorSucursales filtros={filtros} alcance={alcance} onCambiar={onCambiar} />
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" className="hidden shrink-0 gap-1.5 px-3 sm:inline-flex min-[861px]:h-9" aria-label={nombre} data-testid="filtros-mas-escritorio">
            {contenido}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="flex w-80 flex-col items-start gap-3" aria-label={t("restaurantes.cfo.filtros.mas")} data-testid="filtros-globo">
          <FiltrosSecundarios en="globo" {...secundarios} />
        </PopoverContent>
      </Popover>
      <Sheet>
        <SheetTrigger asChild>
          <Button type="button" variant="outline" className="h-11 shrink-0 gap-1.5 px-3 sm:hidden" aria-label={nombre} data-testid="filtros-mas">
            {contenido}
          </Button>
        </SheetTrigger>
        <SheetContent side="bottom" aria-describedby={undefined} data-testid="filtros-hoja" className="flex flex-col items-start gap-4">
          <SheetHeader>
            <SheetTitle>{t("restaurantes.cfo.filtros.mas")}</SheetTitle>
          </SheetHeader>
          <FiltrosSecundarios en="hoja" {...secundarios} />
        </SheetContent>
      </Sheet>
      {error ? (
        <p role="alert" data-testid="cfo-rango-error" className="basis-full pb-1.5 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}
