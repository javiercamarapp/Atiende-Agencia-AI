// CFO-07 · captura de costos del estado de resultados: por sucursal o por organización («No asignado»), mes y concepto; monto o % objetivo,
// nota e historial de versiones. Escribe con `PUT .../admin/cfo/costos` (cada guardado crea una versión nueva; la anterior queda en el historial).
// Solo owner o admin; un admin acotado a sus sucursales NO ve la opción «Organización» (el API también la rechaza con 403).
import { useEffect, useRef, useState } from "react";
import type { ConceptoCosto, CostoHistorialItem, SucursalApi } from "@atiende/domain-restaurantes/cfo";
import { CONCEPTOS_COSTO } from "@atiende/domain-restaurantes/cfo";
import { Callout, EstadoCargando, FormDialog, FormField, Input, Selector, Textarea, cn, etiquetasTraducidas, notify, useT } from "@atiende/ui";
import { CampoMes } from "@atiende/ui/plan/CampoMes";
import { restaurantesCfoCostos } from "@atiende/ui/i18n/restaurantes/cfoCostos";
import { fetchCostoHistorial, fetchCostos, guardarCostos, type ContextoCfo } from "./cfo-client.ts";
import { renglonesDeCostos, siguienteFaltante, type RenglonCosto } from "./costos-faltantes.ts";
import { etiquetaFecha } from "./filtros-url.ts";
import { SIN_DATO, etiquetaMes, pesos, pesosExactos, porcentaje } from "./formato.ts";

/** Etiqueta de cada concepto en el idioma activo (cada lectura traduce; en espanol, los textos de siempre). */
export const ETIQUETA_CONCEPTO: Readonly<Record<ConceptoCosto, string>> = etiquetasTraducidas<ConceptoCosto>(
  ["insumos", "food_cost_objetivo_pct", "nomina", "renta", "servicios", "comision_terminal", "marketing", "mantenimiento", "otros"],
  (c) => `restaurantes.cfoCostos.concepto.${c}` as const,
  restaurantesCfoCostos,
);

export const ORGANIZACION = "organizacion";

/** Pesos escritos por la persona -> centavos enteros (0 es válido: un gasto que sí es cero). `undefined` = texto inválido; null = vacío. */
export function pesosAMontoCentavos(texto: string): number | null | undefined {
  const t = texto.trim().replace(/,/g, "");
  if (t === "") return null;
  if (!/^\d{1,11}(\.\d{1,2})?$/.test(t)) return undefined;
  return Math.round(Number(t) * 100);
}

export function parsePct(texto: string): number | null | undefined {
  const t = texto.trim();
  if (t === "") return null;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return undefined;
  const n = Number(t);
  return n >= 0 && n <= 100 ? n : undefined;
}

export interface CapturaCostosDialogoProps {
  readonly abierto: boolean;
  readonly onCerrar: () => void;
  readonly api: ContextoCfo;
  /** Sucursales a las que el actor puede capturar (de `GET /costos`). */
  readonly sucursales: readonly SucursalApi[];
  /** Puede capturar a nivel organización. false para un admin acotado: la opción ni se muestra. */
  readonly puedeOrganizacion: boolean;
  /** `YYYY-MM-01` con el que abre. */
  readonly mesInicial: string;
  readonly conceptoInicial?: ConceptoCosto;
  /** `ORGANIZACION` o un propertyId. */
  readonly ambitoInicial?: string;
  readonly onGuardado: () => void;
}

const ahoraMes = (m: string): string => m.slice(0, 7);

export function CapturaCostosDialogo({ abierto, onCerrar, api, sucursales, puedeOrganizacion, mesInicial, conceptoInicial: conceptoPedido, ambitoInicial, onGuardado }: CapturaCostosDialogoProps) {
  const conceptoInicial = conceptoPedido ?? "insumos";
  const conDestino = conceptoPedido !== undefined || ambitoInicial !== undefined;
  const tocado = useRef(false);
  const t = useT(restaurantesCfoCostos);
  const ambitoPorDefecto = ambitoInicial && (ambitoInicial !== ORGANIZACION || puedeOrganizacion) ? ambitoInicial : (sucursales[0]?.propertyId ?? (puedeOrganizacion ? ORGANIZACION : ""));
  const [ambito, setAmbito] = useState(ambitoPorDefecto);
  const [mes, setMes] = useState(ahoraMes(mesInicial));
  const [concepto, setConcepto] = useState<ConceptoCosto>(conceptoInicial);
  const [valor, setValor] = useState("");
  const [nota, setNota] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Lo capturado del mes (de `GET /costos`): `null` mientras llega o si no se pudo leer; entonces no hay lista y se captura como siempre.
  const [capturado, setCapturado] = useState<{ readonly mes: string; readonly renglones: readonly RenglonCosto[] } | null>(null);
  const cuerpo = useRef<HTMLDivElement>(null);
  const [historial, setHistorial] = useState<{ readonly estado: "cargando" } | { readonly estado: "listo"; readonly items: readonly CostoHistorialItem[] } | { readonly estado: "error"; readonly mensaje: string }>({ estado: "cargando" });

  // Al abrir, parte de los valores pedidos (el diálogo conserva su estado entre aperturas).
  useEffect(() => {
    if (!abierto) return;
    tocado.current = false;
    setAmbito(ambitoPorDefecto);
    setMes(ahoraMes(mesInicial));
    setConcepto(conceptoInicial);
    setValor("");
    setNota("");
    setError(null);
  }, [abierto, mesInicial, conceptoInicial, ambitoInicial]);

  const mesValido = /^\d{4}-(0[1-9]|1[0-2])$/.test(mes);
  useEffect(() => {
    if (!abierto || !mesValido || ambito === "") return;
    let cancelado = false;
    setHistorial({ estado: "cargando" });
    fetchCostoHistorial(api, ambito === ORGANIZACION ? null : ambito, `${mes}-01`, concepto)
      .then((r) => !cancelado && setHistorial({ estado: "listo", items: r.historial }))
      .catch((err) => !cancelado && setHistorial({ estado: "error", mensaje: err instanceof Error ? err.message : t("restaurantes.cfoCostos.errorHistorial") }));
    return () => {
      cancelado = true;
    };
  }, [abierto, api, ambito, mes, mesValido, concepto]);

  useEffect(() => {
    if (!abierto || !mesValido) return;
    let cancelado = false;
    setCapturado(null);
    fetchCostos(api, mes, mes)
      .then((v) => {
        if (cancelado || !v.disponible) return;
        const renglones = renglonesDeCostos(v.costos, mes, sucursales);
        setCapturado({ mes, renglones });
        // «Capturar costos» sin decir cuál: abre en lo primero que falta, si la persona no ha elegido ni escrito nada.
        const primero = renglones.find((r) => r.costos.length === 0);
        if (!conDestino && primero && !tocado.current) {
          setAmbito(primero.propertyId);
          setConcepto(primero.concepto);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, [abierto, api, mes, mesValido, sucursales]);

  const irA = (r: RenglonCosto) => {
    setAmbito(r.propertyId);
    setConcepto(r.costos[0]?.concepto ?? r.concepto);
    setValor("");
    setNota("");
    setError(null);
    cuerpo.current?.querySelector<HTMLInputElement>('[data-testid="captura-valor"]')?.focus();
  };

  const esPct = concepto === "food_cost_objetivo_pct";
  const interpretado = esPct ? parsePct(valor) : pesosAMontoCentavos(valor);
  const valorError = valor.trim() === "" ? undefined : interpretado === undefined ? t(esPct ? "restaurantes.cfoCostos.errorPct" : "restaurantes.cfoCostos.errorMonto") : undefined;
  const puedeGuardar = mesValido && ambito !== "" && interpretado !== undefined && interpretado !== null && !guardando;

  async function guardar() {
    if (!puedeGuardar || interpretado === undefined || interpretado === null) return;
    setGuardando(true);
    setError(null);
    try {
      const vista = await guardarCostos(api, [
        {
          propertyId: ambito === ORGANIZACION ? null : ambito,
          mes: `${mes}-01`,
          concepto,
          montoCentavos: esPct ? null : interpretado,
          pct: esPct ? interpretado : null,
          nota: nota.trim() === "" ? null : nota.trim(),
        },
      ]);
      notify.success(t("restaurantes.cfoCostos.guardado", { concepto: ETIQUETA_CONCEPTO[concepto].toLowerCase(), mes: etiquetaMes(`${mes}-01`) }));
      onGuardado();
      // Con la lista del mes a la mano, sigue con lo que falta; al completar el mes se cierra.
      const renglones = capturado?.mes === mes && vista.disponible ? renglonesDeCostos(vista.costos, mes, sucursales) : [];
      const sigue = siguienteFaltante(renglones, { propertyId: ambito === ORGANIZACION ? null : ambito, concepto });
      if (!sigue) return onCerrar();
      setCapturado({ mes, renglones });
      irA(sigue);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("restaurantes.cfoCostos.errorGuardar"));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <FormDialog
      open={abierto}
      onOpenChange={(o) => !o && onCerrar()}
      titulo={t("restaurantes.cfoCostos.titulo")}
      subtitulo={t("restaurantes.cfoCostos.subtitulo")}
      anchoClase="max-w-3xl"
      anchoRiel="256px"
      contexto={capturado ? <LoCapturado mes={mes} renglones={capturado.renglones} sucursales={sucursales} actual={{ ambito, concepto }} deshabilitado={guardando} onElegir={irA} /> : undefined}
      onGuardar={() => void guardar()}
      guardando={guardando}
      guardarDeshabilitado={!puedeGuardar}
      textoBotonGuardar={t("restaurantes.cfoCostos.guardar")}
      bloquearCierre={guardando}
    >
      <div ref={cuerpo} className="space-y-3 pr-1" data-testid="captura-costos">
        {error && <Callout tone="danger">{error}</Callout>}
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label={t("restaurantes.cfoCostos.sucursal")} required>
            <Selector value={ambito} onChange={(e) => { tocado.current = true; setAmbito(e.target.value); }} data-testid="captura-ambito">
              {sucursales.map((s) => (
                <option key={s.propertyId} value={s.propertyId}>
                  {s.nombre}
                </option>
              ))}
              {puedeOrganizacion && <option value={ORGANIZACION}>{t("restaurantes.cfoCostos.organizacion")}</option>}
            </Selector>
          </FormField>
          <FormField label={t("restaurantes.cfoCostos.mes")} required error={mesValido ? undefined : t("restaurantes.cfoCostos.eligeMes")}>
            {(p) => <CampoMes {...p} etiqueta={t("restaurantes.cfoCostos.mes")} valor={mesValido ? mes : null} alCambiar={setMes} data-testid="captura-mes" />}
          </FormField>
        </div>
        <FormField label={t("restaurantes.cfoCostos.concepto")} required>
          <Selector value={concepto} onChange={(e) => { tocado.current = true; setConcepto(e.target.value as ConceptoCosto); setValor(""); }} data-testid="captura-concepto">
            {CONCEPTOS_COSTO.map((c) => (
              <option key={c} value={c}>
                {ETIQUETA_CONCEPTO[c]}
              </option>
            ))}
          </Selector>
        </FormField>
        <FormField label={t(esPct ? "restaurantes.cfoCostos.pctObjetivo" : "restaurantes.cfoCostos.montoMes")} required hint={t(esPct ? "restaurantes.cfoCostos.pctAyuda" : "restaurantes.cfoCostos.montoAyuda")} {...(valorError ? { error: valorError } : {})}>
          <Input inputMode="decimal" value={valor} onChange={(e) => { tocado.current = true; setValor(e.target.value); }} placeholder={esPct ? "32" : "12500.00"} data-testid="captura-valor" />
        </FormField>
        <FormField label={t("restaurantes.cfoCostos.nota")} hint={t("restaurantes.cfoCostos.notaAyuda")}>
          <Textarea value={nota} maxLength={300} rows={2} onChange={(e) => setNota(e.target.value)} />
        </FormField>

        <section aria-label={t("restaurantes.cfoCostos.historial")} data-testid="captura-historial" className="sub">
          <h3 className="mb-1 text-xs font-semibold text-muted-foreground">{t("restaurantes.cfoCostos.historial")}</h3>
          {historial.estado === "cargando" ? (
            <EstadoCargando lineas={1} etiqueta={t("restaurantes.cfoCostos.cargandoHistorial")} />
          ) : historial.estado === "error" ? (
            <p className="text-xs text-muted-foreground">{historial.mensaje}</p>
          ) : historial.items.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("restaurantes.cfoCostos.sinHistorial")}</p>
          ) : (
            <ol className="space-y-1 text-xs">
              {historial.items.map((h) => (
                <li key={h.id} className="flex flex-wrap items-baseline gap-x-2" data-testid="captura-version">
                  <span className="font-medium">{t("restaurantes.cfoCostos.version", { n: String(h.version) })}</span>
                  <span className="tabular-nums">{h.pct !== null ? porcentaje(h.pct) : h.montoCentavos !== null ? pesosExactos(h.montoCentavos) : SIN_DATO}</span>
                  <span className="text-muted-foreground">{etiquetaFecha(h.creadoEn.slice(0, 10))}</span>
                  {h.vigente && <span className="rounded-full bg-success-tint px-1.5 py-0.5 text-xs font-medium text-success">{t("restaurantes.cfoCostos.vigente")}</span>}

                  {h.nota && <span className="text-muted-foreground">· {h.nota}</span>}
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </FormDialog>
  );
}

/** Lo que ya está y lo que falta, por sucursal y concepto. Tocar un renglón lo abre para capturarlo. */
function LoCapturado({ mes, renglones, sucursales, actual, deshabilitado, onElegir }: { readonly mes: string; readonly renglones: readonly RenglonCosto[]; readonly sucursales: readonly SucursalApi[]; readonly actual: { readonly ambito: string; readonly concepto: ConceptoCosto }; readonly deshabilitado: boolean; readonly onElegir: (r: RenglonCosto) => void }) {
  const t = useT(restaurantesCfoCostos);
  const faltan = renglones.filter((r) => r.costos.length === 0).length;
  // Arriba las que aún deben algo: en el teléfono solo caben dos.
  const orden = sucursales.map((s) => ({ s, faltan: renglones.filter((r) => r.propertyId === s.propertyId && r.costos.length === 0).length })).sort((a, b) => Number(b.faltan > 0) - Number(a.faltan > 0));
  if (renglones.length === 0) return null;
  return (
    <div data-testid="captura-pendientes" className="pr-1">
      <p className="m-0 mb-2 text-sm font-semibold text-foreground" aria-live="polite">
        {faltan === 0 ? t("restaurantes.cfoCostos.mesCompleto", { mes: etiquetaMes(`${mes}-01`) }) : t("restaurantes.cfoCostos.faltan", { n: faltan, total: renglones.length, mes: etiquetaMes(`${mes}-01`) })}
      </p>
      <ul className="m-0 list-none space-y-1 p-0">
        {orden.map(({ s, faltan: f }) => (
          <li key={s.propertyId}>
            <details open={s.propertyId === actual.ambito || undefined} key={`${s.propertyId}-${s.propertyId === actual.ambito}`} className="group border-t border-border">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                <span className="min-w-0 truncate" title={s.nombre}>{s.nombre}</span>
                <span className={cn("shrink-0 text-xs", f > 0 ? "font-semibold text-warning" : "text-muted-foreground")}>{f > 0 ? t("restaurantes.cfoCostos.faltanN", { count: f, n: f }) : t("restaurantes.cfoCostos.completa")}</span>
              </summary>
              <ul className="m-0 list-none p-0 pb-1">
                {renglones
                  .filter((r) => r.propertyId === s.propertyId)
                  .map((r) => {
                    const elegido = s.propertyId === actual.ambito && (r.concepto === actual.concepto || r.costos.some((c) => c.concepto === actual.concepto));
                    const monto = r.costos.reduce((a, c) => a + (c.montoCentavos ?? 0), 0);
                    const pct = r.costos.find((c) => c.pct !== null)?.pct ?? null;
                    return (
                      <li key={r.concepto}>
                        <button
                          type="button"
                          disabled={deshabilitado}
                          aria-current={elegido || undefined}
                          data-falta={r.costos.length === 0 || undefined}
                          onClick={() => onElegir(r)}
                          className="flex min-h-11 w-full items-center justify-between gap-2 rounded-control px-2 text-left text-xs text-foreground hover:bg-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary aria-[current]:bg-primary-soft aria-[current]:font-semibold md:min-h-9"
                        >
                          <span className="min-w-0 truncate">{t(`restaurantes.cfoCostos.corto.${r.concepto as "insumos" | "nomina" | "renta" | "servicios" | "otros"}`)}</span>
                          {r.costos.length === 0 ? (
                            <span className="shrink-0 font-semibold text-warning">{t("restaurantes.cfoCostos.falta")}</span>
                          ) : (
                            <span className="shrink-0 tabular-nums text-muted-foreground">{r.deOrganizacion ? t("restaurantes.cfoCostos.enOrganizacion") : pct !== null && monto === 0 ? porcentaje(pct) : pesos(monto)}</span>
                          )}
                        </button>
                      </li>
                    );
                  })}
              </ul>
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}
