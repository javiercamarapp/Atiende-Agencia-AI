// Consumo y costos: una sola pagina con pestanas que MONTAN las pantallas existentes (Consumo de IA, Facturacion, Costos y margen,
// P&L, Contratos, Planes y precios) sin duplicar su logica; cada una va sin h1 propio (`incrustada`) y conserva sus confirmaciones,
// su step-up y su bitacora. La pestana activa vive en la URL (`?tab=`) para poder enlazarla y para que las rutas viejas redirijan a su
// pestana. Arriba, dos KpiTiles que salen del MISMO endpoint del Resumen (GET /superadmin/consola/resumen): gasto historico de IA y
// costo de IA por operacion atendida (gasto / operaciones; `null` con su motivo si falta cualquiera de las dos, nunca un cero).
import { BadgeDollarSign, Workflow } from "lucide-react";
import { KpiTile, useT } from "@atiende/ui";
import { superadminCostos } from "@atiende/ui/i18n/superadmin/costos";
import { superadminPaginas } from "@atiende/ui/i18n/superadmin/paginas";
import { PaginaConPestanas, pestanaActiva } from "../components/PaginaConPestanas.tsx";
import { fetchConsolaResumen } from "../lib/consola-client.ts";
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
  if (!gasto) return { valor: null, razon: r.gastoIa.razon ?? "Sin dato de gasto de IA." };
  if (!ops) return { valor: null, razon: r.operaciones.razon ?? "Sin dato de operaciones atendidas." };
  if (ops.total <= 0) return { valor: null, razon: "Todavía no hay operaciones atendidas para dividir el gasto." };
  return { valor: gasto.totalUsd / ops.total, nota: ops.verticalesSinFuente.length > 0 ? `Operaciones sin fuente en: ${ops.verticalesSinFuente.join(", ")}.` : undefined };
}

export function SuperAdminCostosFacturacionPage({ apiBaseUrl, token }: { readonly apiBaseUrl: string; readonly token: string }) {
  const t = useT(superadminPaginas, superadminCostos);
  const { carga } = useCarga<ConsolaResumen>(() => fetchConsolaResumen(apiBaseUrl, token), [apiBaseUrl, token], "No se pudo cargar el resumen de costos.");

  const cargando = carga.estado === "cargando";
  const error = carga.estado === "error" ? `No se pudo cargar: ${carga.mensaje}` : undefined;
  const resumen = carga.estado === "ok" ? carga.data : null;
  const gasto = resumen?.gastoIa.valor ?? null;
  const porOperacion = resumen ? costoPorOperacion(resumen) : null;
  const puntos = gasto?.serie14d.valor?.map((p) => p.usd);
  // Una serie toda en cero no dice nada: sin gasto no se dibuja la linea.
  const serie = puntos?.some((n) => n > 0) ? puntos : undefined;
  const props = { apiBaseUrl, token, incrustada: true } as const;

  return (
    <PaginaConPestanas
      titulo={t("superadmin.paginas.costos.titulo")}
      descripcion={t("superadmin.paginas.costos.descripcion")}
      cabecera={
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <KpiTile
            icono={<BadgeDollarSign className="size-[15px]" strokeWidth={1.75} />}
            etiqueta={t("superadmin.costos.kpi.gasto")}
            valor={gasto ? gasto.totalUsd : null}
            formato="usd"
            sparkline={serie}
            vacio={cargando ? "Cargando…" : (error ?? (gasto ? undefined : (resumen?.gastoIa.razon ?? "Sin dato de gasto de IA.")))}
          />
          <KpiTile
            icono={<Workflow className="size-[15px]" strokeWidth={1.75} />}
            etiqueta={t("superadmin.costos.kpi.porOperacion")}
            valor={porOperacion?.valor ?? null}
            formato="usd4"
            vacio={cargando ? "Cargando…" : (error ?? (porOperacion?.valor === null ? porOperacion.razon : undefined))}
            nota={porOperacion?.nota}
          />
        </div>
      }
      pestanas={[
        { valor: "consumo", etiqueta: t("superadmin.paginas.costos.tab.consumo"), contenido: <SuperAdminConsumoIaPage {...props} /> },
        { valor: "facturacion", etiqueta: t("superadmin.paginas.costos.tab.facturacion"), contenido: <SuperAdminFacturacionPage {...props} /> },
        { valor: "costos", etiqueta: t("superadmin.paginas.costos.tab.costos"), contenido: <SuperAdminCostosMargenPage {...props} /> },
        { valor: "pyl", etiqueta: t("superadmin.paginas.costos.tab.pyl"), contenido: <SuperAdminPylVerticalPage {...props} /> },
        { valor: "contratos", etiqueta: t("superadmin.paginas.costos.tab.contratos"), contenido: <SuperAdminContratosPage {...props} /> },
        { valor: "planes", etiqueta: t("superadmin.paginas.costos.tab.planes"), contenido: <SuperAdminPlanesPage {...props} /> },
      ]}
    />
  );
}
