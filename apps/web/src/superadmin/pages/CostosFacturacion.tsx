// Consumo y costos: una sola pagina con pestanas que MONTAN las pantallas existentes (Consumo de IA, Facturacion, Costos y margen,
// P&L, Contratos, Planes y precios) sin duplicar su logica; cada una va sin h1 propio (`incrustada`) y conserva sus confirmaciones,
// su step-up y su bitacora. La pestana activa vive en la URL (`?tab=`) para poder enlazarla y para que las rutas viejas redirijan a su
// pestana. En Consumo, dos cifras que salen del MISMO endpoint del Resumen (GET /superadmin/consola/resumen): gasto historico de IA y
// costo de IA por operacion atendida (gasto / operaciones; `null` con su motivo si falta cualquiera de las dos, nunca un cero).
import { Coins, Receipt } from "@atiende/ui/iconos";
import { useT } from "@atiende/ui";
import { superadminCostos } from "@atiende/ui/i18n/superadmin/costos";
import { superadminPaginas } from "@atiende/ui/i18n/superadmin/paginas";
import { mensajeAviso } from "../lib/avisos.ts";
import { CifraConsola } from "../components/CifraConsola.tsx";
import { PaginaConPestanas, pestanaActiva } from "../components/PaginaConPestanas.tsx";
import { fetchConsolaResumen, usd } from "../lib/consola-client.ts";
import type { ConsolaResumen } from "../lib/consola-client.ts";
import { useCarga } from "../lib/use-carga.ts";
import { SuperAdminConsumoIaPage } from "./ConsumoIa.tsx";
import { SuperAdminContratosPage } from "./Contratos.tsx";
import { SuperAdminCostosMargenPage } from "./CostosMargen.tsx";
import { SuperAdminFacturacionPage } from "./Facturacion.tsx";
import { SuperAdminPlanesPage } from "./Planes.tsx";
import { SuperAdminPylVerticalPage } from "./PylVertical.tsx";

export const PESTANAS_COSTOS = [{ valor: "consumo" }, { valor: "facturacion" }, { valor: "costos" }, { valor: "pyl" }, { valor: "contratos" }, { valor: "planes" }] as const;
export type PestanaCostos = (typeof PESTANAS_COSTOS)[number]["valor"];

export function pestanaValida(valor: string | null): PestanaCostos {
  return pestanaActiva(PESTANAS_COSTOS, valor) as PestanaCostos;
}

/** Costo de IA por operacion atendida: `null` si falta el gasto, las operaciones, o no hubo ninguna operacion. */
export function costoPorOperacion(r: ConsolaResumen): { readonly valor: number | null; readonly razon?: string; readonly nota?: string } {
  const gasto = r.gastoIa.valor;
  const ops = r.operaciones.valor;
  if (!gasto) return { valor: null, razon: r.gastoIa.razon ?? mensajeAviso("sinGasto") };
  if (!ops) return { valor: null, razon: r.operaciones.razon ?? mensajeAviso("sinOperaciones") };
  if (ops.total <= 0) return { valor: null, razon: mensajeAviso("sinDividir") };
  return { valor: gasto.totalUsd / ops.total, nota: ops.verticalesSinFuente.length > 0 ? `Operaciones sin fuente en: ${ops.verticalesSinFuente.join(", ")}.` : undefined };
}

export function SuperAdminCostosFacturacionPage({ apiBaseUrl, token }: { readonly apiBaseUrl: string; readonly token: string }) {
  const t = useT(superadminPaginas, superadminCostos);
  const { carga } = useCarga<ConsolaResumen>(() => fetchConsolaResumen(apiBaseUrl, token), [apiBaseUrl, token], mensajeAviso("resumenCostos"));

  const cargando = carga.estado === "cargando";
  const error = carga.estado === "error" ? carga.mensaje : undefined;
  const resumen = carga.estado === "ok" ? carga.data : null;
  const gasto = resumen?.gastoIa.valor ?? null;
  const porOperacion = resumen ? costoPorOperacion(resumen) : null;
  // Las dos cifras son de la IA: solo acompanan a Consumo; las demas pestanas abren con lo suyo.
  const cifras = (
    <div className="grid grid-cols-2 gap-3">
      <CifraConsola icono={Coins} etiqueta={t("superadmin.costos.kpi.gasto")} valor={gasto ? usd(gasto.totalUsd) : null} sinDato={cargando ? "" : (error ?? resumen?.gastoIa.razon ?? t("superadmin.costos.kpi.sinGasto"))} />
      <CifraConsola
        icono={Receipt} etiqueta={t("superadmin.costos.kpi.porOperacion")}
        valor={typeof porOperacion?.valor === "number" ? `US$${porOperacion.valor.toFixed(4)}` : null}
        nota={porOperacion?.nota}
        sinDato={cargando ? "" : (error ?? porOperacion?.razon)}
      />
    </div>
  );
  const props = { apiBaseUrl, token, incrustada: true } as const;

  return (
    <PaginaConPestanas
      titulo={t("superadmin.paginas.costos.titulo")}
      descripcion={t("superadmin.paginas.costos.descripcion")}
      pestanas={[
        { valor: "consumo", etiqueta: t("superadmin.paginas.costos.tab.consumo"), contenido: <div className="grid gap-4"><SuperAdminConsumoIaPage {...props} />{cifras}</div> },
        { valor: "facturacion", etiqueta: t("superadmin.paginas.costos.tab.facturacion"), contenido: <SuperAdminFacturacionPage {...props} /> },
        { valor: "costos", etiqueta: t("superadmin.paginas.costos.tab.costos"), contenido: <SuperAdminCostosMargenPage {...props} /> },
        { valor: "pyl", etiqueta: t("superadmin.paginas.costos.tab.pyl"), contenido: <SuperAdminPylVerticalPage {...props} /> },
        { valor: "contratos", etiqueta: t("superadmin.paginas.costos.tab.contratos"), contenido: <SuperAdminContratosPage {...props} /> },
        { valor: "planes", etiqueta: t("superadmin.paginas.costos.tab.planes"), contenido: <SuperAdminPlanesPage {...props} /> },
      ]}
    />
  );
}
