// «Envío a domicilio» de UNA sucursal (migración 115): tarifa por distancia (base hasta los km incluidos, precio por km adicional,
// recargo con lluvia y km máximo opcionales) con la vista previa del tabulador de 4 a 10 km, con y sin lluvia. Solo owner/admin; el
// servidor (admin-envio.ts + policy de branch_detail) es el enforcement real. La vista previa usa el MISMO cálculo que cobra el pedido
// (`@atiende/domain-restaurantes/tarifa-envio`), así lo que se ve aquí es lo que paga el cliente. Sin tarifa la sucursal no cobra envío.
import { useEffect, useMemo, useState } from "react";
import { Button, DataTable, EstadoCargando, EstadoError, Input, Label, formatMoney, notify, useConfirm, useT } from "@atiende/ui";
import type { DataTableColumna, Traductor } from "@atiende/ui";
import { restaurantesReglas } from "@atiende/ui/i18n/restaurantes/reglas";
import { tabuladorEnvio, tarifaEnvioValida } from "@atiende/domain-restaurantes/tarifa-envio";
import type { RenglonTabulador, TarifaEnvio } from "@atiende/domain-restaurantes/tarifa-envio";
import { fetchTarifaEnvio, updateTarifaEnvio } from "../lib/envio-client.ts";
import type { ConfigTarifaEnvio } from "../lib/envio-client.ts";

interface Props {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  readonly branchId: string;
}

interface Borrador {
  readonly base: string;
  readonly kmIncluidos: string;
  readonly precioKmAdicional: string;
  readonly recargoLluvia: string;
  readonly kmMaximo: string;
}

const VACIO: Borrador = { base: "", kmIncluidos: "", precioKmAdicional: "", recargoLluvia: "", kmMaximo: "" };

const aTexto = (n: number | null) => (n === null ? "" : String(n));

function borradorDe(tarifa: TarifaEnvio | null): Borrador {
  if (!tarifa) return VACIO;
  return { base: aTexto(tarifa.base), kmIncluidos: aTexto(tarifa.kmIncluidos), precioKmAdicional: aTexto(tarifa.precioKmAdicional), recargoLluvia: aTexto(tarifa.recargoLluvia), kmMaximo: aTexto(tarifa.kmMaximo) };
}

/** Número >= 0 o `null` si va vacío; `undefined` si no es un número válido. */
function numero(raw: string): number | null | undefined {
  const t = raw.trim().replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** La tarifa del borrador, o `null` si no es completa y válida (mismo criterio que el CHECK de la 115 y la API). */
export function tarifaDeBorrador(b: Borrador): TarifaEnvio | null {
  const base = numero(b.base);
  const kmIncluidos = numero(b.kmIncluidos);
  const precioKmAdicional = numero(b.precioKmAdicional);
  const recargoLluvia = numero(b.recargoLluvia);
  const kmMaximo = numero(b.kmMaximo);
  if (base == null || kmIncluidos == null || precioKmAdicional == null || recargoLluvia === undefined || kmMaximo === undefined) return null;
  const tarifa: TarifaEnvio = { base, kmIncluidos, precioKmAdicional, recargoLluvia, kmMaximo };
  return tarifaEnvioValida(tarifa) ? tarifa : null;
}

const dinero = (n: number) => `$${formatMoney(n)}`;

const columnas = (t: Traductor, conRecargo: boolean): readonly DataTableColumna<RenglonTabulador>[] => [
  { id: "km", encabezado: t("restaurantes.reglas.envio.col.km"), principal: true, celda: (r) => t("restaurantes.reglas.envio.kmValor", { km: r.km }) },
  { id: "normal", encabezado: t("restaurantes.reglas.envio.col.normal"), alinear: "right", celda: (r) => <span className="tabular-nums">{r.monto === null ? t("restaurantes.reglas.envio.sinCobertura") : dinero(r.monto)}</span> },
  {
    id: "lluvia",
    encabezado: t("restaurantes.reglas.envio.col.lluvia"),
    alinear: "right",
    celda: (r) => <span className="tabular-nums">{r.montoConLluvia === null ? (r.monto === null ? t("restaurantes.reglas.envio.sinCobertura") : conRecargo ? "—" : t("restaurantes.reglas.envio.sinRecargo")) : dinero(r.montoConLluvia)}</span>,
  },
];

export function EnvioDomicilioSucursal({ apiBaseUrl, token, propertyId, branchId }: Props) {
  const t = useT(restaurantesReglas);
  const { confirmar, dialogo } = useConfirm();
  const [estado, setEstado] = useState<"cargando" | "error" | "ok">("cargando");
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [config, setConfig] = useState<ConfigTarifaEnvio | null>(null);
  const [borrador, setBorrador] = useState<Borrador>(VACIO);
  const [guardando, setGuardando] = useState(false);
  const [falloGuardar, setFalloGuardar] = useState<string | null>(null);

  async function cargar() {
    setEstado("cargando");
    setMensaje(null);
    try {
      const leida = await fetchTarifaEnvio(fetch, apiBaseUrl, token, propertyId, branchId);
      setConfig(leida);
      setBorrador(borradorDe(leida.tarifa));
      setEstado("ok");
    } catch (err) {
      setMensaje(err instanceof Error ? err.message : t("restaurantes.reglas.envio.error"));
      setEstado("error");
    }
  }

  useEffect(() => {
    void cargar();
    // Se recarga solo al cambiar de sucursal.
  }, [apiBaseUrl, token, propertyId, branchId]);

  const tarifaBorrador = useMemo(() => tarifaDeBorrador(borrador), [borrador]);
  const tabulador = useMemo(() => (tarifaBorrador ? tabuladorEnvio(tarifaBorrador) : []), [tarifaBorrador]);
  const capturoAlgo = Object.values(borrador).some((v) => v.trim() !== "");

  async function guardar(tarifa: TarifaEnvio | null) {
    setGuardando(true);
    setFalloGuardar(null);
    try {
      const guardada = await updateTarifaEnvio(fetch, apiBaseUrl, token, propertyId, branchId, tarifa);
      setConfig(guardada);
      setBorrador(borradorDe(guardada.tarifa));
      notify.success(t(tarifa ? "restaurantes.reglas.envio.guardada" : "restaurantes.reglas.envio.quitada"));
    } catch (err) {
      setFalloGuardar(err instanceof Error ? err.message : t("restaurantes.reglas.envio.noSeGuardo"));
    } finally {
      setGuardando(false);
    }
  }

  async function quitar() {
    const ok = await confirmar({
      titulo: t("restaurantes.reglas.envio.quitar"),
      descripcion: t("restaurantes.reglas.envio.confirmarQuitar"),
      tono: "danger",
      confirmar: t("restaurantes.reglas.envio.quitar"),
      cancelar: t("restaurantes.reglas.volver"),
    });
    if (ok) await guardar(null);
  }

  const campo = (clave: keyof Borrador, etiqueta: string, opcional: boolean) => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`envio-${clave}-${branchId}`} className="text-xs text-muted-foreground">
        {etiqueta}
      </Label>
      <Input
        id={`envio-${clave}-${branchId}`}
        inputMode="decimal"
        placeholder={opcional ? t("restaurantes.reglas.envio.opcional") : undefined}
        value={borrador[clave]}
        onChange={(e) => setBorrador((prev) => ({ ...prev, [clave]: e.target.value }))}
        className="w-[140px]"
        disabled={guardando}
      />
    </div>
  );

  return (
    <section className="flex flex-col gap-2 border-t border-border pt-3" data-testid={`envio-domicilio-${branchId}`} aria-label={t("restaurantes.reglas.envio.titulo")}>
      <h3 className="sec-t">{t("restaurantes.reglas.envio.titulo")}</h3>
      <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.reglas.envio.ayuda")}</p>
      {estado === "cargando" && <EstadoCargando etiqueta={t("restaurantes.reglas.envio.cargando")} />}
      {estado === "error" && <EstadoError titulo={t("restaurantes.reglas.envio.error")} mensaje={mensaje ?? t("restaurantes.reglas.envio.error")} compacto onReintentar={() => void cargar()} />}
      {estado === "ok" && config && !config.disponible && <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.reglas.envio.noDisponible")}</p>}
      {estado === "ok" && config?.disponible && (
        <>
          {!config.tarifa && <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.reglas.envio.sinTarifa")}</p>}
          <div className="flex flex-wrap items-end gap-3">
            {campo("base", t("restaurantes.reglas.envio.base"), false)}
            {campo("kmIncluidos", t("restaurantes.reglas.envio.kmIncluidos"), false)}
            {campo("precioKmAdicional", t("restaurantes.reglas.envio.precioKm"), false)}
            {campo("recargoLluvia", t("restaurantes.reglas.envio.recargoLluvia"), true)}
            {campo("kmMaximo", t("restaurantes.reglas.envio.kmMaximo"), true)}
          </div>
          {capturoAlgo && !tarifaBorrador && (
            <p role="alert" className="m-0 text-xs text-destructive">
              {t("restaurantes.reglas.envio.invalida")}
            </p>
          )}
          {tarifaBorrador && (
            <div className="flex flex-col gap-1">
              <p className="m-0 text-xs font-semibold text-foreground">{t("restaurantes.reglas.envio.vistaPrevia")}</p>
              <DataTable<RenglonTabulador>
                etiqueta={t("restaurantes.reglas.envio.vistaPrevia")}
                columnas={columnas(t, (tarifaBorrador.recargoLluvia ?? 0) > 0)}
                filas={tabulador}
                obtenerId={(r) => String(r.km)}
                paginacion={false}
              />
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" className="max-md:h-11" onClick={() => tarifaBorrador && void guardar(tarifaBorrador)} disabled={!tarifaBorrador} loading={guardando}>
              {t("restaurantes.reglas.envio.guardar")}
            </Button>
            {config.tarifa && (
              <Button type="button" size="sm" className="max-md:h-11" variant="danger" onClick={() => void quitar()} disabled={guardando}>
                {t("restaurantes.reglas.envio.quitar")}
              </Button>
            )}
          </div>
          {falloGuardar && <EstadoError titulo={t("restaurantes.reglas.envio.noSeGuardo")} mensaje={falloGuardar} compacto className="w-full" onReintentar={() => tarifaBorrador && void guardar(tarifaBorrador)} />}
        </>
      )}
      {dialogo}
    </section>
  );
}
