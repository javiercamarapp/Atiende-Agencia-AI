// CFO-07 · piezas compartidas de las pestañas del CFO: chip de confianza, avisos del servicio, estados de carga y aviso de no sustitución.
import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PlugZap } from "@atiende/ui/iconos";
import { AVISO_CFO } from "@atiende/domain-restaurantes/cfo";
import type { Cifra, Confianza, VistaCfoBase } from "@atiende/domain-restaurantes/cfo";
import { Button, Callout, EstadoCargando, EstadoError, EstadoVacio, PageHeader, Popover, PopoverContent, PopoverTrigger, StatusBadge, useI18n, useT } from "@atiende/ui";
import { restaurantesCfo } from "@atiende/ui/i18n/restaurantes/cfo";
import type { StatusTone } from "@atiende/ui";
import { SinPermiso } from "../components/SinPermiso.tsx";
import { ETIQUETA_CONFIANZA } from "./formato.ts";
import type { CargaCfo } from "./use-carga-cfo.ts";

const TONO: Readonly<Record<Confianza, StatusTone>> = {
  medido: "neutral",
  estimado: "warning",
  capturado: "info",
  importado: "success",
  sin_dato: "neutral",
};

/**
 * Chip de confianza (siempre con TEXTO): estimado / capturado / SoftRestaurant. «Medido» solo se pinta si `mostrarMedido`
 * (en el estado de resultados cada línea lo lleva; en tarjetas sería ruido).
 */
export function ChipConfianza({ confianza, mostrarMedido = false }: { readonly confianza: Confianza; readonly mostrarMedido?: boolean }) {
  // «Sin dato» ya se lee en la cifra («—»): repetirlo en un chip solo estorba.
  if (confianza === "sin_dato" || (confianza === "medido" && !mostrarMedido)) return null;
  return (
    <StatusBadge tone={TONO[confianza]} data-testid="chip-confianza" data-confianza={confianza} className="px-1.5 py-0 text-xs">
      {ETIQUETA_CONFIANZA[confianza]}
    </StatusBadge>
  );
}

export function ChipDeCifra({ cifra, mostrarMedido }: { readonly cifra: Cifra; readonly mostrarMedido?: boolean }) {
  return <ChipConfianza confianza={cifra.confianza} {...(mostrarMedido ? { mostrarMedido } : {})} />;
}

/** Lugar de la línea de contexto del marco donde cada pestaña pone sus avisos; `null` = la pestaña se pinta sola. */
export const HuecoAvisosCfo = createContext<HTMLElement | null>(null);

/** Avisos del servicio («Sin datos de mostrador de SoftRestaurant», «Envío de comandas apagado», «Costo de Meta no medido») + bloques sin migrar. */
export function AvisosCfo({ vista }: { readonly vista: Pick<VistaCfoBase, "avisos" | "bloques" | "disponible"> }) {
  const t = useT(restaurantesCfo);
  const hueco = useContext(HuecoAvisosCfo);
  const faltantes: string[] = [];
  if (!vista.bloques.ventas) faltantes.push(t("restaurantes.cfo.faltaVentas"));
  if (!vista.bloques.clientes) faltantes.push(t("restaurantes.cfo.faltaClientes"));
  if (!vista.bloques.captura) faltantes.push(t("restaurantes.cfo.faltaCaptura"));
  const lista =
    vista.avisos.length > 0 ? (
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="link" size="sm" className="h-auto min-h-8 p-0 text-xs max-[860px]:min-h-11" data-testid="cfo-avisos" data-avisos="">
            {vista.avisos.length === 1 ? t("restaurantes.cfo.avisosUno") : t("restaurantes.cfo.avisosN", { n: vista.avisos.length })}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-96" aria-label={t("restaurantes.cfo.avisosDatos")} data-testid="cfo-avisos-lista">
          <ul className="list-disc space-y-1.5 pl-4 text-ui">
            {vista.avisos.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
    ) : null;
  return (
    <>
      {lista && (hueco ? createPortal(lista, hueco) : <p className="text-xs">{lista}</p>)}
      {/* Un bloque sin datos deja cifras en «—»: ese aviso no se esconde. */}
      {faltantes.length > 0 && (
        <Callout tone="warning" titulo={t("restaurantes.cfo.datosIncompletos")} data-testid="cfo-incompleto" className="py-2.5">
          {t("restaurantes.cfo.sinDatosDe", { lista: faltantes.join(", ") })}
        </Callout>
      )}
    </>
  );
}

/** Aviso de no sustitución (siempre visible en el CFO). El del servidor viene en espanol: en ingles, si es el aviso estandar, va el del catalogo. */
export function AvisoNoSustitucion({ texto }: { readonly texto?: string }) {
  const { t, idioma } = useI18n(restaurantesCfo);
  const propio = texto && texto.length > 0 ? texto : AVISO_CFO;
  return (
    <p data-testid="cfo-aviso-legal" className="text-xs text-muted-foreground">
      {idioma !== "es" && propio === AVISO_CFO ? t("restaurantes.cfo.avisoLegal") : propio}
    </p>
  );
}

/** `pantallaCompleta`: sustituye a toda la pagina CFO, asi que pone tambien su encabezado. */
export function SinAccesoCfo({ pantallaCompleta = false }: { readonly pantallaCompleta?: boolean }) {
  const t = useT(restaurantesCfo);
  return (
    <>
      {pantallaCompleta ? <PageHeader titulo={t("restaurantes.cfo.titulo")} /> : null}
      <SinPermiso titulo={t("restaurantes.cfo.sinAcceso")} mensaje={t("restaurantes.cfo.sinAccesoMensaje")} />
    </>
  );
}

export function NoDisponibleCfo() {
  const t = useT(restaurantesCfo);
  return (
    <EstadoVacio
      icon={PlugZap}
      titulo={t("restaurantes.cfo.noDisponibleTitulo")}
      mensaje={t("restaurantes.cfo.noDisponibleMensaje")}
    />
  );
}


/** Pinta el estado de una carga y, solo con datos, llama a `children`. */
export function CargaCfoVista<T>({ carga, onReintentar, etiqueta, children }: { readonly carga: CargaCfo<T>; readonly onReintentar: () => void; readonly etiqueta: string; readonly children: (datos: T) => ReactNode }) {
  switch (carga.estado) {
    case "cargando":
      return <EstadoCargando etiqueta={etiqueta} />;
    case "sin_acceso":
      return <SinAccesoCfo />;
    case "no_disponible":
      return <NoDisponibleCfo />;
    case "error":
      return <EstadoError mensaje={carga.mensaje} onReintentar={onReintentar} />;
    case "listo":
      return <>{children(carga.datos)}</>;
  }
}
