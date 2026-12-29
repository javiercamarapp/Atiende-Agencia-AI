// Selector de la sucursal activa en la barra superior: el logo real de cada negocio, su nombre y una línea de apoyo. En escritorio es una lista flotante;
// en el teléfono, una hoja inferior. Con más de seis hay un campo para buscar. Teclado completo (flechas, Inicio/Fin, Enter, Escape) y el foco vuelve al botón.
//
// Contrato de siempre: `id` en el disparador (`role=combobox` con su `<label for>`), `onCambia(valor)`, `data-valor` en cada opción y, con una sola, un bloque
// de solo lectura.
import * as React from "react";
import { Check, ChevronDown, Layers, Store } from "../iconos.ts";
import { cn } from "../lib/utils";
import { sinAcentos } from "../lib/sin-acentos";
import { useT } from "../i18n/proveedor";
import { shell } from "../i18n/mensajes/shell.ts";
import { Drawer } from "./ui/drawer";
import { Input } from "./ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { LogoNegocio } from "./navegacion/MarcaNegocio";

export interface SelectorSucursalOpcion {
  readonly valor: string;
  readonly etiqueta: string;
  /** Logo público; `null` = su monograma. Sin el campo no se pinta ninguno. */
  readonly logoUrl?: string | null;
  /** «Última venta hace 12 min». Sin dato, nada. */
  readonly detalle?: string | null;
  /** «Todo el grupo»: lleva ícono, no logo. */
  readonly grupo?: boolean;
}

export interface SelectorSucursalProps {
  /** Rótulo del control ("Sucursal activa"). Es el `<label>` del disparador y el título de la hoja. */
  readonly etiqueta: string;
  readonly opciones: readonly SelectorSucursalOpcion[];
  readonly valor: string;
  readonly onCambia: (valor: string) => void;
  /** `id` del disparador (cada copia en el DOM lleva el suyo para no duplicar ids). */
  readonly id: string;
  readonly className?: string;
}

const FORMA = "flex w-full min-w-0 items-center gap-2 text-left text-ui";
/** Desde cuántas opciones conviene buscar en vez de recorrer. */
const CON_BUSCADOR_DESDE = 7;

const enTelefono = (): boolean => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 860px)").matches;

function Marca({ opcion }: { readonly opcion: SelectorSucursalOpcion }) {
  if (opcion.grupo)
    return (
      <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-[9px] bg-primary text-primary-foreground">
        <Layers className="size-4" />
      </span>
    );
  return opcion.logoUrl === undefined ? null : <LogoNegocio nombre={opcion.etiqueta} logoUrl={opcion.logoUrl} />;
}

export function SelectorSucursal({ etiqueta, opciones, valor, onCambia, id, className }: SelectorSucursalProps) {
  const t = useT(shell);
  const [abierto, setAbierto] = React.useState(false);
  const [hoja, setHoja] = React.useState(false);
  const [q, setQ] = React.useState("");
  const disparador = React.useRef<HTMLButtonElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const idLista = `${id}-lista`;
  const actual = opciones.find((o) => o.valor === valor) ?? opciones[0];
  const icono = <Store aria-hidden="true" className="hidden size-3.5 shrink-0 text-muted-foreground md:block" strokeWidth={1.75} />;
  if (opciones.length <= 1) {
    return (
      <div className={className}>
        <p className="mb-1 text-xs text-muted-foreground">{etiqueta}</p>
        <div data-testid="selector-sucursal-unica" title={actual?.etiqueta} className={FORMA}>
          {icono}
          <span className="min-w-0 flex-1 truncate max-md:line-clamp-2 max-md:whitespace-normal max-md:break-words max-md:leading-tight">{actual?.etiqueta}</span>
        </div>
      </div>
    );
  }

  const conBuscador = opciones.length >= CON_BUSCADOR_DESDE;
  const n = sinAcentos(q.trim());
  const visibles = n ? opciones.filter((o) => sinAcentos(o.etiqueta).includes(n)) : opciones;
  const cambiar = (v: boolean) => {
    if (v) {
      setHoja(enTelefono());
      setQ("");
    }
    setAbierto(v);
  };
  const elegir = (v: string) => {
    setAbierto(false);
    if (v !== valor) onCambia(v);
  };
  const filas = () => [...(panel.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
  const enfocarInicial = () => {
    const destino = conBuscador && !hoja ? panel.current?.querySelector<HTMLElement>("input") : (filas().find((o) => o.dataset.state === "checked") ?? filas()[0]);
    destino?.focus();
  };
  const alTeclear = (e: React.KeyboardEvent) => {
    const lista = filas();
    const i = lista.indexOf(document.activeElement as HTMLElement);
    const destino = e.key === "ArrowDown" ? Math.min(lista.length - 1, i + 1) : e.key === "ArrowUp" ? i - 1 : e.key === "Home" && i >= 0 ? 0 : e.key === "End" && i >= 0 ? lista.length - 1 : null;
    if (destino === null) return;
    e.preventDefault();
    (destino < 0 ? panel.current?.querySelector<HTMLElement>("input") : lista[destino])?.focus();
  };

  const contenido = (
    <div ref={panel} onKeyDown={alTeclear} className="grid min-w-0 gap-2">
      {conBuscador ? <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("shell.sucursal.buscar")} placeholder={t("shell.sucursal.buscar")} aria-controls={idLista} /> : null}
      <div role="listbox" id={idLista} aria-label={etiqueta} className="grid min-w-0 gap-0.5">
        {visibles.map((o) => {
          const elegida = o.valor === actual?.valor;
          return (
            <div
              key={o.valor}
              role="option"
              tabIndex={-1}
              aria-selected={elegida}
              data-state={elegida ? "checked" : "unchecked"}
              data-valor={o.valor}
              onClick={() => elegir(o.valor)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                elegir(o.valor);
              }}
              className={cn("flex min-h-14 min-w-0 cursor-pointer items-center gap-3 rounded-md px-3 py-1.5 outline-none hover:bg-muted focus:bg-muted focus-visible:ring-2 focus-visible:ring-ring", elegida && "bg-primary-soft")}
            >
              <Marca opcion={o} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-foreground">{o.etiqueta}</span>
                {o.detalle ? <span className="block truncate text-xs text-muted-foreground">{o.detalle}</span> : null}
              </span>
              {elegida ? <Check aria-hidden="true" className="size-4 shrink-0 text-primary" /> : null}
            </div>
          );
        })}
      </div>
      {visibles.length === 0 ? (
        <p role="status" className="m-0 px-3 py-4 text-ui text-muted-foreground">
          {t("shell.sucursal.sinResultados")}
        </p>
      ) : null}
    </div>
  );

  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-xs text-muted-foreground">
        {etiqueta}
      </label>
      <Popover open={abierto && !hoja} onOpenChange={cambiar}>
        <PopoverTrigger asChild>
          <button
            ref={disparador}
            id={id}
            type="button"
            role="combobox"
            aria-haspopup="listbox"
            aria-expanded={abierto}
            aria-controls={abierto ? idLista : undefined}
            data-testid="selector-sucursal"
            data-valor={actual?.valor}
            title={actual?.etiqueta}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== " " && e.key !== "ArrowDown") return;
              e.preventDefault();
              cambiar(true);
            }}
            className={cn(FORMA, "cursor-pointer hover:border-border-strong")}
          >
            {/* Donde la barra ya no enseña la marca del negocio (tableta y teléfono), su logo va aquí y cambia con la sucursal. */}
            {actual && (actual.grupo || actual.logoUrl !== undefined) ? (
              <>
                <span key={actual.valor} className="shrink-0 min-[1661px]:hidden motion-safe:animate-[fadein_160ms_ease-out_both] [&>*]:!size-6 [&>*]:!rounded-md">
                  <Marca opcion={actual} />
                </span>
                <Store aria-hidden="true" className="hidden size-3.5 shrink-0 text-muted-foreground min-[1661px]:block" strokeWidth={1.75} />
              </>
            ) : (
              icono
            )}
            <span data-slot="valor" className="min-w-0 flex-1 truncate">
              {actual?.etiqueta}
            </span>
            <ChevronDown aria-hidden="true" className={cn("size-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:duration-fast", abierto && "rotate-180")} />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="max-h-[min(480px,70dvh)] w-80 overflow-y-auto p-2"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            enfocarInicial();
          }}
        >
          {contenido}
        </PopoverContent>
      </Popover>
      <Drawer open={abierto && hoja} onOpenChange={cambiar} titulo={etiqueta}>
        {abierto && hoja ? contenido : null}
      </Drawer>
    </div>
  );
}
