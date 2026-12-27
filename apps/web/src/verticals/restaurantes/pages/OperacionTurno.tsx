// Turno de hoy (PLAN-PANEL-OPERADOR §5.4 D): tablero movil con las cifras reales de `GET admin/operacion/hoy`, refresco por sondeo de 15 s.
// Estados honestos: cargando, error con Reintentar, «no disponible aun» si el servidor no tiene la ruta (501/404) y «—» con motivo por tarjeta.
// Visible para quien tiene `turno.ver` (owner, admin, staff): el acceso real lo impone el servidor; aqui solo se pinta lo que devuelve.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, CeldaConBarra, EstadoCargando, EstadoError, EstadoVacio, PageContainer, PageHeader, Pila, RadioSegmentado, Rejilla, Tarjeta, formatMoney, useI18n, useT } from "@atiende/ui";
import { restaurantesOperacion } from "@atiende/ui/i18n/restaurantes/operacion";
import type { OperacionHoy, TurnoHoy } from "@atiende/domain-restaurantes/operacion";
import { Banknote, RefreshCw } from "lucide-react";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";
import { AlertasTurno } from "../components/hoy/AlertasTurno.tsx";
import { BarraCanales } from "../components/hoy/BarraCanales.tsx";
import { TarjetasTurno } from "../components/hoy/TarjetasTurno.tsx";
import { fetchOperacionHoy } from "../lib/hoy-client.ts";
import { esFuncionNoDisponible } from "../lib/repartidor-client.ts";
import { etiquetaActualizado } from "../lib/sondeo-pedidos.ts";
import { useSondeoPedidos } from "../lib/use-sondeo-pedidos.ts";
import { alertasTurno, canalesTurno, etiquetaCorte, tarjetasTurno } from "../lib/turno-hoy.ts";
import { SessionExpiredError } from "../lib/repartidor-client.ts";

export const SONDEO_TURNO_MS = 15_000;

type Carga = { fase: "cargando" } | { fase: "error"; mensaje: string } | { fase: "no_disponible" } | { fase: "listo" };
export function OperacionTurnoPage({ apiBaseUrl, token, propertyId, nombreSucursal }: RestaurantesShellContext) {
  const { t, idioma } = useI18n(restaurantesOperacion);
  const OPCIONES = [
    { id: "actual", rotulo: t("restaurantes.operacion.turno.actual") },
    { id: "dia", rotulo: t("restaurantes.operacion.turno.dia") },
  ] as const;
  const [turno, setTurno] = useState<TurnoHoy>("actual");
  const [carga, setCarga] = useState<Carga>({ fase: "cargando" });
  const [datos, setDatos] = useState<OperacionHoy | null>(null);
  const [ultimaOk, setUltimaOk] = useState<number | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());

  const consultar = useCallback(async () => {
    try {
      setDatos(await fetchOperacionHoy((...a) => fetch(...a), apiBaseUrl, token, propertyId, turno));
      setCarga({ fase: "listo" });
      setUltimaOk(Date.now());
      setAhora(Date.now());
    } catch (err) {
      if (esFuncionNoDisponible(err, { rutaAusente: true })) {
        setCarga({ fase: "no_disponible" });
        return;
      }
      if (err instanceof SessionExpiredError) return;
      // Con cifras ya en pantalla se conservan (se indica la hora de la ultima actualizacion); sin ellas, error con Reintentar.
      setCarga((previo) => (previo.fase === "listo" ? previo : { fase: "error", mensaje: err instanceof Error ? err.message : t("restaurantes.operacion.turno.errorCarga") }));
      throw err;
    }
  }, [apiBaseUrl, token, propertyId, turno]);

  const sondeo = useSondeoPedidos({ clave: `${propertyId}:${turno}`, activo: carga.fase !== "no_disponible", consulta: consultar, baseMs: SONDEO_TURNO_MS });

  useEffect(() => {
    setCarga({ fase: "cargando" });
    setDatos(null);
    void consultar().catch(() => undefined);
    // Al montar y al cambiar de sucursal o de corte; `consultar` ya depende de ambos.
  }, [consultar]);

  useEffect(() => {
    const id = window.setInterval(() => setAhora(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // `idioma` en las dependencias: las etiquetas de lib/turno-hoy siguen al idioma activo y se rearman al cambiarlo.
  const tarjetas = useMemo(() => (datos ? tarjetasTurno(datos) : []), [datos, idioma]);
  const canales = useMemo(() => (datos ? canalesTurno(datos.porCanal) : []), [datos, idioma]);
  const alertas = useMemo(() => (datos ? alertasTurno(datos.alertas) : []), [datos, idioma]);

  return (
    <PageContainer padding="none">
      <PageHeader titulo={`${t("restaurantes.operacion.turno.titulo")}${nombreSucursal ? ` · ${nombreSucursal}` : ""}`} />

      {carga.fase === "no_disponible" ? (
        <EstadoVacio imagen="reloj" titulo={t("restaurantes.operacion.turno.titulo")} mensaje={t("restaurantes.operacion.turno.noDisponible")} />
      ) : (
        <div className="flex w-full flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <RadioSegmentado name="corte-turno" label={t("restaurantes.operacion.turno.corte")} opciones={OPCIONES} value={turno} onChange={setTurno} />
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground" aria-live="polite">
                {datos ? `${etiquetaActualizado(ultimaOk, ahora)}` : ""}
              </span>
              <Button type="button" variant="outline" className="h-11" loading={sondeo.consultando} onClick={() => sondeo.refrescar()} aria-label={t("restaurantes.operacion.turno.actualizarAria")}>
                <RefreshCw />
                {t("restaurantes.operacion.turno.actualizar")}
              </Button>
            </div>
          </div>
          {carga.fase === "cargando" && <EstadoCargando etiqueta={t("restaurantes.operacion.turno.cargando")} />}
          {carga.fase === "error" && <EstadoError mensaje={carga.mensaje} onReintentar={() => sondeo.refrescar()} />}
          {carga.fase === "listo" && datos && (
            <>
              {sondeo.fallosSeguidos > 0 && (
                <p role="status" className="m-0 rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">
                  {t("restaurantes.operacion.turno.sinConexion")}
                </p>
              )}
              <p className="m-0 text-sm text-muted-foreground" data-testid="corte-turno">
                {t("restaurantes.operacion.turno.corteValor", { corte: etiquetaCorte(datos.corte) })}
              </p>
              <AlertasTurno alertas={alertas} />
              {datos.pedidos.total === 0 && alertas.length === 0 && datos.efectivoPorChofer.choferes.length === 0 ? (
                <EstadoVacio imagen="reloj" titulo={t("restaurantes.operacion.turno.sinPedidos")} mensaje={t("restaurantes.operacion.turno.sinPedidosTexto")} />
              ) : (
                <Rejilla cols="g12">
                  <EfectivoPorChofer datos={datos} />
                  <Pila>
                    <TarjetasTurno tarjetas={tarjetas} />
                    <BarraCanales canales={canales} />
                  </Pila>
                </Rejilla>
              )}
            </>
          )}
        </div>
      )}
    </PageContainer>
  );
}

function EfectivoPorChofer({ datos }: { readonly datos: OperacionHoy }) {
  const t = useT(restaurantesOperacion);
  const { disponible, choferes } = datos.efectivoPorChofer;
  const total = choferes.reduce((s, c) => s + c.efectivoPorEntregar, 0);
  // Primero quien trae más: es a quien conviene recibirle antes.
  const orden = [...choferes].sort((a, b) => b.efectivoPorEntregar - a.efectivoPorEntregar);
  const mayor = orden[0]?.efectivoPorEntregar ?? 0;
  return (
    <Tarjeta variante="dark" titulo={t("restaurantes.operacion.turno.efectivo")}>
      {!disponible ? (
        <p className="muted m-0 text-base">{t("restaurantes.operacion.turno.efectivoNoDisponible")}</p>
      ) : choferes.length === 0 ? (
        <p className="muted m-0 text-base">{t("restaurantes.operacion.turno.efectivoVacio")}</p>
      ) : (
        <>
          <div className="mb-3 flex items-end justify-between gap-3 border-b border-[var(--oscuro-line)] pb-3" data-testid="efectivo-total">
            <p className="m-0 min-w-0">
              <b className="kpi-v block text-3xl font-semibold tabular-nums">${formatMoney(total)}</b>
              <span className="muted block text-sm">{t("restaurantes.operacion.turno.efectivoFalta", { count: choferes.length })}</span>
            </p>
            <Banknote className="size-9 shrink-0 opacity-80" strokeWidth={1.4} aria-hidden="true" />
          </div>
          <ul className="m-0 list-none divide-y divide-[var(--oscuro-line)] p-0" aria-label={t("restaurantes.operacion.turno.efectivoAria")}>
            {orden.map((c) => (
              <li key={c.repartidorId} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <span className="min-w-0">
                  <span className="block text-base">{c.nombre}</span>
                  <span className="muted block text-sm">{t("restaurantes.operacion.turno.entregas", { count: c.entregas })}</span>
                </span>
                <span className="shrink-0 text-right text-2xl font-semibold tabular-nums text-white">
                  <CeldaConBarra valor={c.efectivoPorEntregar} max={mayor} texto={`$${formatMoney(c.efectivoPorEntregar)}`} />
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Tarjeta>
  );
}
