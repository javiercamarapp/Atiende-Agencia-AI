// Gasto de IA por organizacion y rol (CHAT-07) y tope diario de turnos por rol. Backend real:
//   GET /superadmin/gasto-api/por-rol                          (costo REAL de core.llm_usage_daily, agrupado por organizacion/rol/mes)
//   GET/PUT /superadmin/gasto-api/organizaciones/:id/topes-rol (tope diario de turnos por rol; defaults del sistema y topes propios)
// Las tres rutas exigen step-up con factor MFA activo (fetchConStepUp pide el codigo y reintenta). Cada bloque maneja cargando, error,
// "no disponible aun" (base sin la migracion 0047) y vacio de verdad; nunca muestra cifras inventadas.
import { useCallback, useEffect, useState } from "react";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, EstadoCargando, EstadoError, Input, Label, NativeSelect, Plegado, cn, useT, conPct } from "@atiende/ui";
import type { DataTableColumna } from "@atiende/ui";
import { superadminCostos } from "@atiende/ui/i18n/superadmin/costos";
import { superadminOperacion } from "@atiende/ui/i18n/superadmin/operacion";
import { textoBoton } from "../../lib/textos-comunes.ts";
import { mensajeAviso } from "../lib/avisos.ts";
import { TablaConsola } from "../components/TablaConsola.tsx";
import { fetchJson } from "../lib/fetch-json.ts";
import { nombreRol, paginacionSi } from "../lib/nombres-plataforma.ts";

interface FilaPorRol {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly role: string;
  readonly month: string;
  readonly costMicroUsd: number;
  readonly callCount: number;
  readonly fallbackCallCount: number;
}

interface RespuestaPorRol {
  readonly disponible: boolean;
  readonly mensaje?: string;
  readonly filas: readonly FilaPorRol[];
}

interface RespuestaTopes {
  readonly disponible: boolean;
  readonly mensaje?: string;
  readonly defaults: readonly { readonly role: string; readonly maxTurnosDia: number }[];
  readonly propios: readonly { readonly role: string; readonly maxTurnosDia: number; readonly turnosHoy: number }[];
}

export interface OrganizacionOpcion {
  readonly organizationId: string;
  readonly organizationName: string;
}

function usd(microUsd: number): string {
  return `US$${(microUsd / 1_000_000).toLocaleString("es-MX", { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`;
}

function FilaTope({ role, porDefecto, propio, turnosHoy, onGuardar }: { readonly role: string; readonly porDefecto: number; readonly propio: number | undefined; readonly turnosHoy: number | undefined; readonly onGuardar: (role: string, valor: number) => Promise<void> }) {
  const t = useT(superadminCostos, superadminOperacion);
  const [valor, setValor] = useState(String(propio ?? porDefecto));
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setValor(String(propio ?? porDefecto)), [propio, porDefecto]);

  async function guardar() {
    const n = Number(valor);
    if (!Number.isInteger(n) || n < 1 || n > 100_000) {
      setError(t("superadmin.costos.rol.entero"));
      return;
    }
    setError(null);
    setGuardando(true);
    try {
      await onGuardar(role, n);
    } catch (err) {
      setError(err instanceof Error ? err.message : mensajeAviso("guardar"));
    } finally {
      setGuardando(false);
    }
  }

  const nombre = nombreRol(t, role);
  return (
    <li className="li flex-wrap">
      <div className="sp">
        <p className="li-t" title={role}>{nombre}</p>
        <p className="li-s">
          {t(propio === undefined ? "superadmin.costos.rol.normal" : "superadmin.costos.rol.propio")} · {t("superadmin.costos.col.topeNormal").toLowerCase()}: {porDefecto} · {t("superadmin.costos.col.usadasHoy").toLowerCase()}: {turnosHoy ?? 0}
        </p>
        {error && (
          <p role="alert" className="mt-1 text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Label htmlFor={`tope-rol-${role}`} className="sr-only">
          {t("superadmin.costos.rol.topeDe", { rol: nombre })}
        </Label>
        <Input id={`tope-rol-${role}`} type="number" min="1" max="100000" step="1" value={valor} onChange={(e) => setValor(e.target.value)} className="w-[110px]" />
        <Button type="button" variant="outline" size="sm" disabled={guardando || Number(valor) === (propio ?? porDefecto)} onClick={() => void guardar()}>
          {guardando ? textoBoton.guardando() : textoBoton.guardar()}
        </Button>
      </div>
    </li>
  );
}

export function GastoApiPorRol({ apiBaseUrl, token, from, to, organizaciones }: { readonly apiBaseUrl: string; readonly token: string; readonly from: string; readonly to: string; readonly organizaciones: readonly OrganizacionOpcion[] }) {
  const t = useT(superadminCostos, superadminOperacion);
  const [porRol, setPorRol] = useState<RespuestaPorRol | null>(null);
  const [errorPorRol, setErrorPorRol] = useState<string | null>(null);
  const [orgId, setOrgId] = useState("");
  const [topes, setTopes] = useState<RespuestaTopes | null>(null);
  const [cargandoTopes, setCargandoTopes] = useState(false);
  const [errorTopes, setErrorTopes] = useState<string | null>(null);

  const cargarPorRol = useCallback(async () => {
    setErrorPorRol(null);
    setPorRol(null);
    try {
      setPorRol(await fetchJson<RespuestaPorRol>(apiBaseUrl, token, `/superadmin/gasto-api/por-rol?from=${from}&to=${to}`));
    } catch (err) {
      setErrorPorRol(err instanceof Error ? err.message : mensajeAviso("gastoRol"));
    }
  }, [apiBaseUrl, token, from, to]);

  const cargarTopes = useCallback(async () => {
    if (!orgId) return;
    setErrorTopes(null);
    setCargandoTopes(true);
    try {
      setTopes(await fetchJson<RespuestaTopes>(apiBaseUrl, token, `/superadmin/gasto-api/organizaciones/${orgId}/topes-rol`));
    } catch (err) {
      setTopes(null);
      setErrorTopes(err instanceof Error ? err.message : mensajeAviso("topes"));
    } finally {
      setCargandoTopes(false);
    }
  }, [apiBaseUrl, token, orgId]);

  useEffect(() => {
    void cargarPorRol();
  }, [cargarPorRol]);

  useEffect(() => {
    setTopes(null);
    void cargarTopes();
  }, [cargarTopes]);

  async function guardarTope(role: string, maxTurnosDia: number) {
    await fetchJson(apiBaseUrl, token, `/superadmin/gasto-api/organizaciones/${orgId}/topes-rol`, { method: "PUT", body: JSON.stringify({ role, maxTurnosDia }) });
    await cargarTopes();
  }

  const columnas: readonly DataTableColumna<FilaPorRol>[] = [
    { id: "cuenta", encabezado: t("superadmin.costos.cuenta"), principal: true, celda: (f) => <span className="font-medium text-foreground">{f.organizationName}</span> },
    { id: "rol", encabezado: t("superadmin.costos.col.agente"), celda: (f) => <span title={f.role}>{nombreRol(t, f.role)}</span> },
    { id: "mes", encabezado: t("superadmin.costos.col.mes"), celda: (f) => f.month },
    { id: "costo", encabezado: t("superadmin.costos.col.gasto"), alinear: "right", celda: (f) => usd(f.costMicroUsd) },
    { id: "llamadas", encabezado: t("superadmin.costos.col.llamadas"), alinear: "right", celda: (f) => f.callCount },
    { id: "respaldo", encabezado: t("superadmin.costos.gasto.kpi.respaldo"), alinear: "right", celda: (f) => (f.callCount > 0 ? conPct(((f.fallbackCallCount / f.callCount) * 100).toFixed(1)) : "—") },
  ];

  return (
    <>
      <Card>
        <CardContent className="py-1.5">
          <Plegado titulo={t("superadmin.costos.rol.titulo")} cuenta={porRol?.disponible ? porRol.filas.length : undefined} abierto={errorPorRol !== null}>
            {errorPorRol ? (
              <EstadoError compacto mensaje={errorPorRol} onReintentar={() => void cargarPorRol()} />
            ) : !porRol ? (
              <EstadoCargando />
            ) : !porRol.disponible ? (
              <p className="text-sm text-muted-foreground">{t("superadmin.costos.rol.noDisponible")}</p>
            ) : porRol.filas.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("superadmin.costos.gasto.sinLlamadas")}</p>
            ) : (
              <TablaConsola telefono={(f) => ({ titulo: f.organizationName, sub: `${nombreRol(t, f.role)} · ${f.month} · ${t("superadmin.costos.gasto.kpi.llamadas")}: ${f.callCount}`, fin: usd(f.costMicroUsd) })} etiqueta={t("superadmin.costos.rol.titulo")} columnas={columnas} filas={porRol.filas} obtenerId={(f) => `${f.month}|${f.organizationId}|${f.role}`} paginacion={paginacionSi(porRol.filas, 15)} />
            )}
          </Plegado>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className={cn("flex flex-row flex-wrap items-start justify-between gap-3", !orgId && "pb-[18px]")}>
          <div className="min-w-0 flex-1 basis-72">
            <CardTitle>{t("superadmin.costos.rol.topes")}</CardTitle>
            <CardDescription>{t("superadmin.costos.rol.topesNota")}</CardDescription>
          </div>
          <NativeSelect id="topes-rol-organizacion" aria-label={t("superadmin.costos.cuenta")} wrapperClassName="w-full sm:w-64" value={orgId} onChange={(e) => setOrgId(e.target.value)}>
            <option value="">{t("superadmin.costos.rol.elige")}</option>
            {organizaciones.map((o) => (
              <option key={o.organizationId} value={o.organizationId}>
                {o.organizationName}
              </option>
            ))}
          </NativeSelect>
        </CardHeader>
        {orgId && (
          <CardContent>
            {errorTopes ? (
              <EstadoError compacto mensaje={errorTopes} onReintentar={() => void cargarTopes()} />
            ) : cargandoTopes && !topes ? (
              <EstadoCargando />
            ) : topes && !topes.disponible ? (
              <p className="text-sm text-muted-foreground">{t("superadmin.costos.rol.noDisponible")}</p>
            ) : topes ? (
              <ul className="lista">
                {topes.defaults.map((d) => {
                  const propio = topes.propios.find((p) => p.role === d.role);
                  return <FilaTope key={d.role} role={d.role} porDefecto={d.maxTurnosDia} propio={propio?.maxTurnosDia} turnosHoy={propio?.turnosHoy} onGuardar={guardarTope} />;
                })}
              </ul>
            ) : null}
          </CardContent>
        )}
      </Card>
    </>
  );
}
