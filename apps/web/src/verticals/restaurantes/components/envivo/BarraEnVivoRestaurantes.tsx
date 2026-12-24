// Barra «en vivo» de restaurantes (rediseño estilo Skipper, 14-dic-2026): el resumen real de `/admin/mapas/resumen` en una franja de
// ancho completo (una linea en escritorio, dos en movil). Cada cifra abre su filtro en el mapa de En vivo. Sin la migracion 112: aviso
// honesto «no disponible aún»; dato ausente = «sin dato», nunca 0. Se consulta cada 20 s con la pestaña visible.
import { BarraEnVivo, EstadoVacio, useT, type CifraEnVivo } from "@atiende/ui";
import { restaurantesEnVivo } from "@atiende/ui/i18n/restaurantes/enVivo";
import { fetchResumenMapas, type ResumenMapas } from "../../mapas-client.ts";
import { textoAntiguedad, textoCentavos, textoMinutos } from "../../lib/en-vivo-presentacion.ts";
import { useLecturaViva, useSegundosDesde } from "./useLecturaViva.ts";

export type FiltroEnVivo = "todos" | "en_camino" | "pendientes" | "problema" | "repartidores" | "calor";
export const SONDEO_RESUMEN_MS = 20_000;

interface Props {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  readonly alcance: "sucursal" | "cuenta";
  /** Filtro activo del mapa (en la propia pagina En vivo); fuera de ella, null. */
  readonly filtro?: FiltroEnVivo | null;
  readonly onFiltro: (f: FiltroEnVivo) => void;
}

type T = (clave: string, params?: Record<string, string | number>) => string;

/** Cifras de la barra a partir del resumen (pura: con test). */
export function cifrasDeResumen(t: T, r: ResumenMapas, filtro: FiltroEnVivo | null | undefined, onFiltro: (f: FiltroEnVivo) => void): CifraEnVivo[] {
  const conGps = r.repartidoresEnRuta.map((x) => x.antiguedadS).filter((s): s is number => s !== null);
  const masReciente = conGps.length > 0 ? Math.min(...conGps) : null;
  const cifra = (id: string, f: FiltroEnVivo, etiqueta: string, valor: string | null, detalle?: string): CifraEnVivo => ({
    id,
    etiqueta,
    valor,
    detalle,
    activa: filtro === f,
    onClick: () => onFiltro(f),
  });
  return [
    cifra(
      "repartidores",
      "repartidores",
      t("restaurantes.enVivo.cifra.repartidores"),
      String(r.repartidoresEnRuta.length),
      r.repartidoresEnRuta.length === 0 ? undefined : masReciente === null ? t("restaurantes.enVivo.sinGps") : t("restaurantes.enVivo.gpsHace", { tiempo: textoAntiguedad(masReciente) }),
    ),
    cifra("entregadas", "calor", t("restaurantes.enVivo.cifra.entregadas"), String(r.entregadosHoy)),
    cifra("en-camino", "en_camino", t("restaurantes.enVivo.cifra.enCamino"), String(r.pedidosEnCamino)),
    cifra("pendientes", "pendientes", t("restaurantes.enVivo.cifra.pendientes"), String(r.pedidosPendientes)),
    ...(r.pedidosConProblema > 0 ? [cifra("problema", "problema", t("restaurantes.enVivo.cifra.problema"), String(r.pedidosConProblema))] : []),
    ...(r.ventaEntregadaHoyCentavos === undefined ? [] : [cifra("venta-entregada", "calor", t("restaurantes.enVivo.cifra.ventaEntregada"), textoCentavos(r.ventaEntregadaHoyCentavos))]),
    ...(r.ventaEnCaminoCentavos === undefined ? [] : [cifra("venta-camino", "en_camino", t("restaurantes.enVivo.cifra.ventaEnCamino"), textoCentavos(r.ventaEnCaminoCentavos))]),
    cifra("tiempo", "en_camino", t("restaurantes.enVivo.cifra.tiempoEntrega"), textoMinutos(r.tiempoPromedioEntregaMin)),
  ];
}

export function BarraEnVivoRestaurantes({ apiBaseUrl, token, propertyId, alcance, filtro, onFiltro }: Props) {
  const t = useT(restaurantesEnVivo);
  const { estado } = useLecturaViva((senal) => fetchResumenMapas(fetch, apiBaseUrl, token, propertyId, alcance, senal), `${propertyId}:${alcance}`, SONDEO_RESUMEN_MS);
  const hace = useSegundosDesde(estado.fase === "ok" ? estado.recibidoAt : null);
  if (estado.fase === "no_disponible") return <EstadoVacio variante="fila" compacto titulo={t("restaurantes.enVivo.titulo")} mensaje={t("restaurantes.enVivo.noDisponible")} />;
  if (estado.fase === "error") return <EstadoVacio variante="fila" compacto titulo={t("restaurantes.enVivo.titulo")} mensaje={t("restaurantes.enVivo.error")} />;
  if (estado.fase === "cargando") {
    const vacias: CifraEnVivo[] = ["repartidores", "entregadas", "en-camino", "pendientes"].map((id) => ({ id, etiqueta: t(`restaurantes.enVivo.cifra.${id === "en-camino" ? "enCamino" : id}` as "restaurantes.enVivo.cifra.repartidores"), valor: "…" }));
    return <BarraEnVivo cifras={vacias} actualizadoHaceS={null} etiqueta={t("restaurantes.enVivo.titulo")} />;
  }
  return (
    <BarraEnVivo
      etiqueta={t("restaurantes.enVivo.titulo")}
      cifras={cifrasDeResumen(t as T, estado.datos, filtro, onFiltro)}
      actualizadoHaceS={hace}
      desactualizado={estado.fallo || (hace !== null && hace > (SONDEO_RESUMEN_MS * 2) / 1000)}
      className="at-aparecer"
    />
  );
}
