// Herramientas del tablero de Pedidos que el repo suelto no tiene (sondeo, sonido, auto-impresion, reglas del autopiloto y tiempo prometido),
// compactadas en un solo boton con menu para que la barra superior quede como la del original («N en total» + las 3 pildoras).
import { RefreshCw, SlidersHorizontal } from "@atiende/ui/iconos";
import { Button, Checkbox, Popover, PopoverContent, PopoverTrigger, StatusBadge, cn, useT } from "@atiende/ui";
import { restaurantesPedidos } from "@atiende/ui/i18n/restaurantes/pedidos";

export interface HerramientasPedidosProps {
  /** Texto del indicador: «Actualizado hace 5 s · cada 20 s», «En pausa (pestaña oculta)»… */
  readonly estadoActualizacion: string;
  /** En pausa o sin conexión: eso se ve también en el teléfono. */
  readonly atencion: boolean;
  readonly consultando: boolean;
  readonly onActualizar: () => void;
  readonly nuevos: number;
  readonly sonido: boolean;
  readonly sonidoPermitido: boolean;
  readonly onSonido: (activo: boolean) => void;
  readonly autoImprimir: boolean;
  readonly onAutoImprimir: (activo: boolean) => void;
  readonly intervaloAutoImpresionS: number;
  /** Solo owner/admin. */
  readonly onReglas: (() => void) | null;
  readonly tiempoPrometido: string | null;
}

export function HerramientasPedidos(p: HerramientasPedidosProps) {
  const t = useT(restaurantesPedidos);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span role="status" aria-live="polite" data-testid="indicador-actualizacion" className={cn("inline-flex items-center gap-1.5 text-xs tabular-nums text-muted-foreground", !p.atencion && "max-[700px]:sr-only")}>
        <RefreshCw className={`h-3 w-3 ${p.consultando ? "animate-spin" : ""}`} strokeWidth={1.75} aria-hidden="true" />
        {p.estadoActualizacion}
      </span>
      {p.nuevos > 0 && (
        <StatusBadge tone="neutral" dot={false} data-testid="aviso-nuevos">
          {t("restaurantes.pedidos.herramientas.nuevos", { count: p.nuevos })}
        </StatusBadge>
      )}
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" aria-label={t("restaurantes.pedidos.herramientas.aria")}>
            <SlidersHorizontal aria-hidden="true" />
            {t("restaurantes.pedidos.herramientas.boton")}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 space-y-3">
          <Button type="button" size="xs" variant="outline" onClick={p.onActualizar} disabled={p.consultando}>
            <RefreshCw aria-hidden="true" />
            {t("restaurantes.pedidos.herramientas.actualizar")}
          </Button>
          <p className="m-0 text-xs text-muted-foreground min-[701px]:hidden" aria-hidden="true">
            {p.estadoActualizacion}
          </p>
          <Checkbox
            id="sonido-pedidos"
            checked={p.sonido && p.sonidoPermitido}
            disabled={!p.sonidoPermitido}
            onChange={(e) => p.onSonido(e.target.checked)}
            label={t(p.sonidoPermitido ? "restaurantes.pedidos.herramientas.sonido" : "restaurantes.pedidos.herramientas.sonidoApagado")}
            wrapperClassName="text-xs text-foreground"
          />
          <Checkbox
            id="auto-imprimir-cocina"
            checked={p.autoImprimir}
            onChange={(e) => p.onAutoImprimir(e.target.checked)}
            label={t("restaurantes.pedidos.herramientas.autoImprimir")}
            wrapperClassName="text-xs text-foreground"
          />
          {p.autoImprimir && (
            <p className="m-0 text-xs text-muted-foreground">
              {t("restaurantes.pedidos.herramientas.autoRevisando", { s: p.intervaloAutoImpresionS })}
            </p>
          )}
          {p.tiempoPrometido && (
            <p className="m-0 text-xs text-muted-foreground" data-testid="tiempo-prometido">
              {p.tiempoPrometido}
            </p>
          )}
          {p.onReglas && (
            <Button type="button" size="sm" variant="outline" className="w-full" onClick={p.onReglas}>
              <SlidersHorizontal aria-hidden="true" />
              {t("restaurantes.pedidos.herramientas.reglas")}
            </Button>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
