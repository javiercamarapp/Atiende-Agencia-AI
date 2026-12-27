// Catalogo de planes y precios por vertical, limites por plan y asignacion a
// organizaciones (SA-03). Backend real: apps/api/src/routes/superadmin-planes.ts (ver
// docs/SUPERADMIN_COSTOS_PLANES.md). Asignar un plan es DOS pasos (solicitar con motivo ->
// confirmar con tu codigo MFA); editar el catalogo y los limites tambien pide MFA.
// Un plan NO cobra nada: define el contrato interno del que sale el ingreso esperado del
// margen. Un precio vacio significa "por configurar" (se muestra «—», nunca 0).
import { useEffect, useState, type FormEvent } from "react";
import { Button, Callout, Card, CardContent, CardHeader, CardTitle, Checkbox, EstadoCargando, EstadoError, FormDialog, Input, Label, NativeSelect, PageContainer, Plegado, StatusBadge, Textarea, formatMoney, etiquetasTraducidas, statusTone, traductorActivo, useConfirm, useT } from "@atiende/ui";
import type { DataTableColumna } from "@atiende/ui";
import { comun } from "@atiende/ui/i18n/comun";
import { superadminComercial } from "@atiende/ui/i18n/superadmin/comercial";
import { superadminCostos } from "@atiende/ui/i18n/superadmin/costos";
import { TablaConsola } from "../components/TablaConsola.tsx";
import { EncabezadoPagina } from "../components/EncabezadoPagina.tsx";
import { idCorto, paginacionSi } from "../lib/nombres-plataforma.ts";
import { NOMBRE_VERTICAL } from "../lib/organizaciones.ts";
import { ACCION_ESTADO_TONES } from "../lib/status-tones.ts";
import { ContextoCambio, type CambioValor } from "../components/ContextoCambio.tsx";
import { fetchConStepUp } from "../lib/stepup.ts";

interface Limite {
  readonly metrica: string;
  readonly limite: number;
  readonly accion: string;
}

interface Plan {
  readonly id: string;
  readonly nombre: string;
  readonly vertical: string;
  readonly precioBaseMxn: number | null;
  readonly precioAsientoMxn: number | null;
  readonly asientosIncluidos: number;
  readonly activo: boolean;
  readonly limites: readonly Limite[];
  readonly organizaciones: number;
}

interface Catalogo {
  readonly verticales: readonly string[];
  readonly metricas: readonly string[];
  readonly acciones: readonly string[];
}

interface Organizacion {
  readonly id: string;
  readonly vertical: string;
  readonly name: string;
  readonly slug: string;
  readonly status: string;
}

interface Asignacion {
  readonly id: string;
  readonly organizationId: string;
  readonly organizacion: string | null;
  readonly planId: string;
  readonly motivo: string;
  readonly estado: "pending" | "executed" | "cancelled" | "expired";
  readonly venceEnMs: number;
}

const tr = traductorActivo(superadminComercial);
const ETIQUETA_METRICA: Readonly<Record<string, string>> = etiquetasTraducidas(["llm_costo_micro_usd_mes", "minutos_voz_mes", "mensajes_mes", "sucursales", "asientos"] as const, (m) => `superadmin.comercial.metrica.${m}` as const, superadminComercial);
const ETIQUETA_ESTADO: Readonly<Record<Asignacion["estado"], string>> = etiquetasTraducidas(["pending", "executed", "cancelled", "expired"] as const, (e) => `superadmin.comercial.asignacion.${e}` as const, superadminComercial);
const ETIQUETA_ACCION: Readonly<Record<string, string>> = etiquetasTraducidas(["avisar", "cobrar", "pausar"] as const, (a) => `superadmin.comercial.tope.${a}` as const, superadminComercial);

const pesos = (n: number | null) => (n === null ? "—" : `$${formatMoney(n)}`);

function textoLimite(l: Limite): string {
  const valor = l.metrica === "llm_costo_micro_usd_mes" ? `US$${formatMoney(l.limite / 1_000_000)}` : String(l.limite);
  return `${ETIQUETA_METRICA[l.metrica] ?? l.metrica}: ${valor} (${ETIQUETA_ACCION[l.accion] ?? l.accion})`;
}

async function fetchJson<T>(apiBaseUrl: string, token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetchConStepUp(apiBaseUrl, token, `${apiBaseUrl.replace(/\/$/, "")}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? tr("superadmin.comercial.errSolicitud"));
  }
  return res.json() as Promise<T>;
}

/** "" -> null (por configurar); numero valido >= 0 -> numero; otra cosa -> undefined (error de captura). */
function parsePrecio(raw: string): number | null | undefined {
  const t = raw.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export function SuperAdminPlanesPage({ apiBaseUrl, token, incrustada = false }: { readonly apiBaseUrl: string; readonly token: string; /** Dentro de una pagina con pestanas: sin h1 propio (el titulo lo pone la contenedora). */ readonly incrustada?: boolean }) {
  const t = useT(comun, superadminComercial, superadminCostos);
  const { confirmar, dialogo } = useConfirm();
  const [planes, setPlanes] = useState<readonly Plan[] | null>(null);
  const [catalogo, setCatalogo] = useState<Catalogo | null>(null);
  const [disponible, setDisponible] = useState(true);
  const [orgs, setOrgs] = useState<readonly Organizacion[]>([]);
  const [planDeOrg, setPlanDeOrg] = useState<Readonly<Record<string, string | null>>>({});
  const [asignaciones, setAsignaciones] = useState<readonly Asignacion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [trabajando, setTrabajando] = useState<string | null>(null);

  // Formulario de plan
  const [planForm, setPlanForm] = useState<{ nuevo: boolean } | null>(null);
  const [pId, setPId] = useState("");
  const [pNombre, setPNombre] = useState("");
  const [pVertical, setPVertical] = useState("restaurantes");
  const [pBase, setPBase] = useState("");
  const [pAsiento, setPAsiento] = useState("");
  const [pIncluidos, setPIncluidos] = useState("0");
  const [pActivo, setPActivo] = useState(true);
  const [pError, setPError] = useState<string | null>(null);

  // Limites
  const [limitesDe, setLimitesDe] = useState<string | null>(null);
  const [lMetrica, setLMetrica] = useState("minutos_voz_mes");
  const [lValor, setLValor] = useState("");
  const [lAccion, setLAccion] = useState("avisar");
  const [lError, setLError] = useState<string | null>(null);

  // Asignacion
  const [asignarA, setAsignarA] = useState<Organizacion | null>(null);
  const [aPlan, setAPlan] = useState("");
  const [aMotivo, setAMotivo] = useState("");
  const [aError, setAError] = useState<string | null>(null);

  async function cargar() {
    setError(null);
    try {
      const [p, a, o] = await Promise.all([
        fetchJson<{ disponible: boolean; catalogo: Catalogo; planes: Plan[] }>(apiBaseUrl, token, "/superadmin/planes"),
        fetchJson<{ asignaciones: Asignacion[] }>(apiBaseUrl, token, "/superadmin/planes/asignaciones"),
        fetchJson<{ organizations: Organizacion[] }>(apiBaseUrl, token, "/superadmin/organizations"),
      ]);
      setPlanes(p.planes);
      setCatalogo(p.catalogo);
      setDisponible(p.disponible);
      setAsignaciones(a.asignaciones);
      setOrgs(o.organizations);
      // El plan vigente de cada organizacion sale del reporte de costos (misma fuente que el margen).
      try {
        const r = await fetchJson<{ disponible: boolean; organizaciones: Array<{ organizationId: string; planId: string | null }> }>(apiBaseUrl, token, "/superadmin/costos/resumen");
        setPlanDeOrg(Object.fromEntries(r.organizaciones.map((x) => [x.organizationId, x.planId])));
      } catch {
        setPlanDeOrg({});
      }
    } catch {
      setError(t("superadmin.comercial.plan.errCarga"));
    }
  }

  useEffect(() => {
    void cargar();
  }, [apiBaseUrl, token]);

  function abrirPlan(plan: Plan | null) {
    setPlanForm({ nuevo: plan === null });
    setPId(plan?.id ?? "");
    setPNombre(plan?.nombre ?? "");
    setPVertical(plan?.vertical ?? "restaurantes");
    setPBase(plan?.precioBaseMxn === null || plan === null ? "" : String(plan.precioBaseMxn));
    setPAsiento(plan?.precioAsientoMxn === null || plan === null ? "" : String(plan.precioAsientoMxn));
    setPIncluidos(String(plan?.asientosIncluidos ?? 0));
    setPActivo(plan?.activo ?? true);
    setPError(null);
  }

  async function guardarPlan(e: FormEvent) {
    e.preventDefault();
    const base = parsePrecio(pBase);
    const asiento = parsePrecio(pAsiento);
    const incluidos = Number(pIncluidos);
    if (!/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/u.test(pId)) return setPError(t("superadmin.costos.plan.claveError"));
    if (pNombre.trim().length < 2) return setPError(t("superadmin.comercial.plan.vNombre"));
    if (base === undefined || asiento === undefined) return setPError(t("superadmin.comercial.plan.vPrecios"));
    if (!Number.isInteger(incluidos) || incluidos < 0) return setPError(t("superadmin.comercial.plan.vAsientos"));
    setTrabajando("plan");
    setPError(null);
    try {
      await fetchJson(apiBaseUrl, token, `/superadmin/planes/${pId}`, { method: "PUT", body: JSON.stringify({ nombre: pNombre.trim(), vertical: pVertical, precioBaseMxn: base, precioAsientoMxn: asiento, asientosIncluidos: incluidos, activo: pActivo }) });
      setPlanForm(null);
      setAviso(t("superadmin.comercial.plan.guardado"));
      await cargar();
    } catch (err) {
      setPError(err instanceof Error ? err.message : t("superadmin.comercial.plan.errGuardar"));
    } finally {
      setTrabajando(null);
    }
  }

  async function guardarLimite(e: FormEvent) {
    e.preventDefault();
    if (!limitesDe) return;
    // Number("") vale 0: sin esto, un campo vacío fijaba el tope de todas las cuentas del plan en cero.
    if (!lValor.trim()) return setLError(t("superadmin.comercial.plan.vLimite"));
    const n = Number(lValor);
    if (!Number.isFinite(n) || n < 0) return setLError(t("superadmin.comercial.plan.vLimiteCero"));
    const limite = lMetrica === "llm_costo_micro_usd_mes" ? Math.round(n * 1_000_000) : n;
    if (!Number.isInteger(limite)) return setLError(t("superadmin.comercial.plan.vLimiteEntero"));
    setTrabajando("limite");
    setLError(null);
    try {
      await fetchJson(apiBaseUrl, token, `/superadmin/planes/${limitesDe}/limites/${lMetrica}`, { method: "PUT", body: JSON.stringify({ limite, accion: lAccion }) });
      setLValor("");
      await cargar();
    } catch (err) {
      setLError(err instanceof Error ? err.message : t("superadmin.comercial.plan.errLimite"));
    } finally {
      setTrabajando(null);
    }
  }

  async function quitarLimite(planId: string, metrica: string) {
    // Quitar un límite cambia el tope de TODAS las organizaciones con ese plan: Cancelar / cerrar el diálogo NO ejecuta nada.
    const ok = await confirmar({
      titulo: t("superadmin.comercial.plan.quitarTitulo", { limite: ETIQUETA_METRICA[metrica] ?? metrica }),
      descripcion: t("superadmin.comercial.plan.quitarNota"),
      tono: "danger",
      confirmar: t("superadmin.comercial.plan.quitarLimite"),
    });
    if (!ok) return;
    setTrabajando(`${planId}|${metrica}`);
    setLError(null);
    try {
      await fetchJson(apiBaseUrl, token, `/superadmin/planes/${planId}/limites/${metrica}`, { method: "DELETE" });
      await cargar();
    } catch (err) {
      setLError(err instanceof Error ? err.message : t("superadmin.comercial.plan.errQuitar"));
    } finally {
      setTrabajando(null);
    }
  }

  async function solicitarAsignacion(e: FormEvent) {
    e.preventDefault();
    if (!asignarA) return;
    if (!aPlan) return setAError(t("superadmin.comercial.plan.vPlan"));
    if (aMotivo.trim().length < 20) return setAError(t("superadmin.comercial.vMotivo"));
    setTrabajando("asignar");
    setAError(null);
    try {
      await fetchJson(apiBaseUrl, token, "/superadmin/planes/asignaciones", { method: "POST", body: JSON.stringify({ organizationId: asignarA.id, planId: aPlan, motivo: aMotivo }) });
      setAsignarA(null);
      setAviso(t("superadmin.costos.plan.solicitudCreada"));
      await cargar();
    } catch (err) {
      setAError(err instanceof Error ? err.message : t("superadmin.comercial.plan.errSolicitud"));
    } finally {
      setTrabajando(null);
    }
  }

  async function resolver(a: Asignacion, que: "confirmar" | "cancelar") {
    if (que === "confirmar") {
      // Confirmar aplica el cambio de plan (y su facturación) a la organización: Cancelar / cerrar el diálogo NO ejecuta nada.
      const ok = await confirmar({
        titulo: t("superadmin.comercial.plan.asignarTitulo", { plan: planes?.find((p) => p.id === a.planId)?.nombre ?? a.planId, cuenta: a.organizacion ?? idCorto(a.organizationId) }),
        descripcion: t("superadmin.comercial.plan.motivoReg", { motivo: a.motivo }),
        confirmar: t("superadmin.comercial.plan.asignar"),
      });
      if (!ok) return;
    }
    setTrabajando(a.id);
    setAviso(null);
    try {
      await fetchJson(apiBaseUrl, token, `/superadmin/planes/asignaciones/${a.id}/${que}`, { method: "POST", body: JSON.stringify({}) });
      setAviso(que === "confirmar" ? t("superadmin.comercial.plan.asignado") : t("superadmin.comercial.plan.cancelada"));
      await cargar();
    } catch (err) {
      setAviso(err instanceof Error ? err.message : t("superadmin.comercial.errCompletar"));
    } finally {
      setTrabajando(null);
    }
  }

  if (error && !planes) return <EstadoError mensaje={error} onReintentar={() => void cargar()} />;
  if (!planes || !catalogo) return <EstadoCargando etiqueta={t("superadmin.comercial.plan.cargando")} />;

  const planPorId = new Map(planes.map((p) => [p.id, p]));
  const pendientes = asignaciones.filter((a) => a.estado === "pending" && a.venceEnMs > Date.now());
  const planEditando = limitesDe ? planPorId.get(limitesDe) : undefined;
  const planesParaOrg = asignarA ? planes.filter((p) => p.activo && p.vertical === asignarA.vertical) : [];

  const planActual = planForm?.nuevo === false ? planPorId.get(pId) : undefined;
  const cambiosPlan = (p: Plan): readonly CambioValor[] => {
    // Vacío = sin precio; a medio teclear no se compara.
    const monto = (x: string) => (x.trim() === "" ? "—" : Number.isFinite(Number(x)) ? pesos(Number(x)) : null);
    return [
      { id: "base", etiqueta: t("superadmin.comercial.mensualidad"), antes: pesos(p.precioBaseMxn), despues: monto(pBase) },
      { id: "asiento", etiqueta: t("superadmin.comercial.plan.fAsiento"), antes: pesos(p.precioAsientoMxn), despues: monto(pAsiento) },
      { id: "incluidos", etiqueta: t("superadmin.comercial.plan.fIncluidos"), antes: String(p.asientosIncluidos), despues: /^\d+$/u.test(pIncluidos.trim()) ? String(Number(pIncluidos)) : null },
    ];
  };

  const historial = asignaciones.filter((a) => a.estado !== "pending" || a.venceEnMs <= Date.now());
  const nombrePlan = (id: string) => planPorId.get(id)?.nombre ?? id;

  const accionesPlan = (p: Plan) =>
    disponible ? (
      <span className="inline-flex flex-wrap justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => abrirPlan(p)}>
          {t("superadmin.comercial.plan.editar")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setLimitesDe(p.id);
            setLError(null);
            setLValor("");
          }}
        >
          {t("superadmin.comercial.plan.limites")}
        </Button>
      </span>
    ) : null;
  const accionCuenta = (o: Organizacion) =>
    disponible && o.status !== "suspended" ? (
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setAsignarA(o);
          setAPlan("");
          setAMotivo("");
          setAError(null);
        }}
      >
        {planDeOrg[o.id] ? t("superadmin.comercial.plan.cambiar") : t("superadmin.comercial.plan.asignar")}
      </Button>
    ) : null;
  const planDe = (o: Organizacion) => {
    const id = planDeOrg[o.id];
    return id ? nombrePlan(id) : t("superadmin.costos.plan.sinPlan");
  };
  const colsPlanes: readonly DataTableColumna<Plan>[] = [
    {
      id: "plan",
      encabezado: t("superadmin.costos.plan.col.plan"),
      principal: true,
      celda: (p) => (
        <span className="inline-flex flex-wrap items-center gap-1.5" title={p.id}>
          <span className="font-medium text-foreground">{p.nombre}</span>
          {!p.activo && <StatusBadge tone="neutral">{t("superadmin.comercial.plan.inactivo")}</StatusBadge>}
        </span>
      ),
    },
    { id: "base", encabezado: t("superadmin.costos.plan.col.base"), alinear: "right", celda: (p) => pesos(p.precioBaseMxn) },
    { id: "asiento", encabezado: t("superadmin.costos.plan.col.asiento"), alinear: "right", celda: (p) => (p.precioAsientoMxn === null && p.precioBaseMxn === null ? t("superadmin.comercial.plan.porConfigurar") : pesos(p.precioAsientoMxn)) },
    { id: "incluidos", encabezado: t("superadmin.costos.plan.col.incluidos"), alinear: "right", celda: (p) => p.asientosIncluidos },
    {
      id: "limites",
      encabezado: t("superadmin.costos.plan.col.limites"),
      celda: (p) =>
        p.limites.length === 0
          ? t("superadmin.costos.plan.sinLimites")
          : p.limites.map((l) => (
              <span key={l.metrica} className="block text-xs">
                {textoLimite(l)}
              </span>
            )),
    },
    { id: "cuentas", encabezado: t("superadmin.costos.plan.col.cuentas"), alinear: "right", celda: (p) => p.organizaciones },
    { id: "acciones", encabezado: "", etiqueta: "", alinear: "right", celda: accionesPlan },
  ];
  const colsCuentas: readonly DataTableColumna<Organizacion>[] = [
    { id: "cuenta", encabezado: t("superadmin.costos.cuenta"), principal: true, celda: (o) => <span className="font-medium text-foreground">{o.name}</span> },
    {
      id: "plan",
      encabezado: t("superadmin.costos.plan.col.asignado"),
      celda: (o) => {
        const id = planDeOrg[o.id];
        return id ? nombrePlan(id) : <span className="text-muted-foreground">{t("superadmin.costos.plan.sinPlan")}</span>;
      },
    },
    {
      id: "acciones",
      encabezado: "",
      etiqueta: "",
      alinear: "right",
      celda: accionCuenta,
    },
  ];
  const colsHistorial: readonly DataTableColumna<Asignacion>[] = [
    { id: "cuenta", encabezado: t("superadmin.costos.cuenta"), principal: true, celda: (a) => <span className="font-medium text-foreground">{a.organizacion ?? idCorto(a.organizationId)}</span> },
    { id: "plan", encabezado: t("superadmin.costos.plan.col.plan"), celda: (a) => nombrePlan(a.planId) },
    {
      id: "estado",
      encabezado: t("superadmin.comercial.estado"),
      celda: (a) => {
        const estado = a.estado === "pending" ? "expired" : a.estado;
        return <StatusBadge tone={statusTone(ACCION_ESTADO_TONES, estado)}>{ETIQUETA_ESTADO[estado]}</StatusBadge>;
      },
    },
    { id: "motivo", encabezado: t("superadmin.comercial.motivo"), celda: (a) => <span className="text-muted-foreground">{a.motivo}</span> },
  ];

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      <EncabezadoPagina
        incrustada={incrustada}
        titulo={t("superadmin.comercial.plan.titulo")}
        descripcion={t("superadmin.costos.plan.descripcion")}
        acciones={disponible ? <Button onClick={() => abrirPlan(null)}>{t("superadmin.comercial.plan.nuevo")}</Button> : undefined}
      />

      {!disponible && <Callout tone="warning">{t("superadmin.costos.plan.noDisponible")}</Callout>}
      {aviso && (
        <p role="status" className="text-sm text-muted-foreground">
          {aviso}
        </p>
      )}

      {disponible && pendientes.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t("superadmin.comercial.plan.pendientes")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="lista">
              {pendientes.map((a) => (
                <li key={a.id} className="li flex-wrap">
                  <div className="sp">
                    <p className="li-t">
                      {a.organizacion ?? idCorto(a.organizationId)} → {nombrePlan(a.planId)}
                    </p>
                    <p className="li-s">{a.motivo}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => void resolver(a, "cancelar")} disabled={trabajando === a.id}>
                      {t("comun.cancelar")}
                    </Button>
                    <Button size="sm" onClick={() => void resolver(a, "confirmar")} disabled={trabajando === a.id}>
                      {trabajando === a.id ? t("superadmin.comercial.plan.aplicando") : t("comun.confirmar")}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t("superadmin.costos.plan.titulo")}</CardTitle>
        </CardHeader>
        <CardContent>
          <TablaConsola telefono={(p) => ({ titulo: p.nombre, marca: p.activo ? null : <StatusBadge tone="neutral">{t("superadmin.comercial.plan.inactivo")}</StatusBadge>, sub: `${p.precioBaseMxn === null ? t("superadmin.comercial.plan.porConfigurar") : pesos(p.precioBaseMxn)} · ${t("superadmin.costos.plan.col.cuentas")}: ${p.organizaciones} · ${p.limites.length === 0 ? t("superadmin.costos.plan.sinLimites") : p.limites.map(textoLimite).join(", ")}`, fin: accionesPlan(p) })} etiqueta={t("superadmin.costos.plan.titulo")} columnas={colsPlanes} filas={planes} obtenerId={(p) => p.id} paginacion={paginacionSi(planes, 15)} vacio={{ mensaje: t("superadmin.costos.plan.vacio") }} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("superadmin.costos.plan.porCuenta")}</CardTitle>
        </CardHeader>
        <CardContent>
          <TablaConsola telefono={(o) => ({ titulo: o.name, sub: planDe(o), fin: accionCuenta(o) })} etiqueta={t("superadmin.costos.plan.porCuenta")} columnas={colsCuentas} filas={orgs} obtenerId={(o) => o.id} paginacion={paginacionSi(orgs, 20)} vacio={{ mensaje: t("superadmin.costos.sinCuentas") }} />
        </CardContent>
      </Card>

      {disponible && historial.length > 0 && (
        <Card>
          <CardContent className="py-1.5">
            <Plegado titulo={t("superadmin.costos.plan.historial")} cuenta={historial.length}>
              <TablaConsola
                telefono={(a) => ({ titulo: a.organizacion ?? idCorto(a.organizationId), marca: <StatusBadge tone={statusTone(ACCION_ESTADO_TONES, a.estado === "pending" ? "expired" : a.estado)}>{ETIQUETA_ESTADO[a.estado === "pending" ? "expired" : a.estado]}</StatusBadge>, sub: `${nombrePlan(a.planId)} · ${a.motivo}` })}
                etiqueta={t("superadmin.costos.plan.historial")}
                columnas={colsHistorial}
                filas={historial}
                obtenerId={(a) => a.id}
                paginacion={paginacionSi(historial, 10)}
              />
            </Plegado>
          </CardContent>
        </Card>
      )}

      <FormDialog
        open={planForm !== null}
        onOpenChange={(open) => !open && setPlanForm(null)}
        titulo={planForm?.nuevo ? t("superadmin.comercial.plan.nuevo") : t("superadmin.comercial.plan.editarPlan")}
        subtitulo={t("superadmin.comercial.plan.preciosNota")}
        contexto={planActual ? <ContextoCambio cambios={cambiosPlan(planActual)} /> : undefined}
        anchoClase="max-w-lg"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setPlanForm(null)} disabled={trabajando === "plan"}>
              {t("comun.cancelar")}
            </Button>
            <Button type="submit" form="form-plan" disabled={trabajando === "plan"}>
              {trabajando === "plan" ? t("superadmin.comercial.guardando") : t("superadmin.comercial.plan.guardarPlan")}
            </Button>
          </>
        }
      >
        <form id="form-plan" onSubmit={guardarPlan} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="plan-id">{t("superadmin.costos.plan.clave")}</Label>
            <Input id="plan-id" value={pId} onChange={(e) => setPId(e.target.value)} disabled={planForm?.nuevo === false} placeholder="restaurantes-pro" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="plan-nombre">{t("superadmin.comercial.plan.nombre")}</Label>
            <Input id="plan-nombre" value={pNombre} onChange={(e) => setPNombre(e.target.value)} placeholder="Restaurantes Pro" />
          </div>
          {catalogo.verticales.length > 1 && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="plan-vertical">{t("superadmin.costos.pyl.giro")}</Label>
              <NativeSelect id="plan-vertical" value={pVertical} onChange={(e) => setPVertical(e.target.value)}>
                {catalogo.verticales.map((v) => (
                  <option key={v} value={v}>
                    {NOMBRE_VERTICAL[v] ?? v}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="plan-base">{t("superadmin.comercial.mensualidad")}</Label>
              <Input id="plan-base" inputMode="decimal" value={pBase} onChange={(e) => setPBase(e.target.value)} placeholder="5900" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="plan-asiento">{t("superadmin.comercial.plan.fAsiento")}</Label>
              <Input id="plan-asiento" inputMode="decimal" value={pAsiento} onChange={(e) => setPAsiento(e.target.value)} placeholder="799" />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="plan-incluidos">{t("superadmin.comercial.plan.fIncluidos")}</Label>
            <Input id="plan-incluidos" inputMode="numeric" value={pIncluidos} onChange={(e) => setPIncluidos(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={pActivo} onChange={(e) => setPActivo(e.target.checked)} />
            {t("superadmin.comercial.plan.fActivo")}
          </label>
          {pError && (
            <p role="alert" className="text-sm text-destructive">
              {pError}
            </p>
          )}
        </form>
      </FormDialog>

      <FormDialog
        open={limitesDe !== null}
        onOpenChange={(open) => !open && setLimitesDe(null)}
        titulo={t("superadmin.comercial.plan.limitesDe", { plan: planEditando?.nombre ?? "" })}
        subtitulo={t("superadmin.costos.plan.limitesNota")}
        anchoClase="max-w-lg"
        footer={
          <Button type="button" variant="outline" onClick={() => setLimitesDe(null)}>
            {t("comun.cerrar")}
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          {planEditando && planEditando.limites.length > 0 && (
            <ul className="flex flex-col gap-2 text-sm">
              {planEditando.limites.map((l) => (
                <li key={l.metrica} className="flex items-center justify-between gap-2">
                  <span>{textoLimite(l)}</span>
                  <Button variant="outline" size="sm" onClick={() => void quitarLimite(planEditando.id, l.metrica)} disabled={trabajando === `${planEditando.id}|${l.metrica}`}>
                    {t("superadmin.comercial.plan.quitar")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <form id="form-limite" onSubmit={guardarLimite} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="lim-metrica">{t("superadmin.comercial.plan.fMetrica")}</Label>
              <NativeSelect id="lim-metrica" value={lMetrica} onChange={(e) => setLMetrica(e.target.value)}>
                {catalogo.metricas.map((m) => (
                  <option key={m} value={m}>
                    {ETIQUETA_METRICA[m] ?? m}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="lim-valor">{t("superadmin.comercial.plan.fLimite")}</Label>
                <Input id="lim-valor" inputMode="decimal" value={lValor} onChange={(e) => setLValor(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="lim-accion">{t("superadmin.comercial.plan.fAlPasarse")}</Label>
                <NativeSelect id="lim-accion" value={lAccion} onChange={(e) => setLAccion(e.target.value)}>
                  {catalogo.acciones.map((a) => (
                    <option key={a} value={a}>
                      {ETIQUETA_ACCION[a] ?? a}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </div>
            {lError && (
              <p role="alert" className="text-sm text-destructive">
                {lError}
              </p>
            )}
            <Button type="submit" className="self-start" disabled={trabajando === "limite"}>
              {trabajando === "limite" ? t("superadmin.comercial.guardando") : t("superadmin.comercial.plan.fijar")}
            </Button>
          </form>
        </div>
      </FormDialog>

      <FormDialog
        open={asignarA !== null}
        onOpenChange={(open) => !open && setAsignarA(null)}
        titulo={t("superadmin.comercial.plan.asignarDe", { cuenta: asignarA?.name ?? "" })}
        subtitulo={t("superadmin.costos.plan.asignarNota")}
        contexto={asignarA ? <ContextoCambio cuenta={asignarA.name} cambios={[{ id: "plan", etiqueta: t("superadmin.costos.plan.col.plan"), antes: planDe(asignarA), despues: aPlan ? nombrePlan(aPlan) : null }]} /> : undefined}
        anchoClase="max-w-lg"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setAsignarA(null)} disabled={trabajando === "asignar"}>
              {t("comun.cancelar")}
            </Button>
            <Button type="submit" form="form-asignar" disabled={trabajando === "asignar"}>
              {trabajando === "asignar" ? t("superadmin.comercial.plan.enviando") : t("superadmin.comercial.plan.solicitar")}
            </Button>
          </>
        }
      >
        <form id="form-asignar" onSubmit={solicitarAsignacion} className="flex flex-col gap-3" noValidate>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="asig-plan">{t("superadmin.costos.plan.col.plan")}</Label>
            <NativeSelect id="asig-plan" value={aPlan} onChange={(e) => setAPlan(e.target.value)}>
              <option value="">{t("superadmin.comercial.plan.elige")}</option>
              {planesParaOrg.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombre}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="asig-motivo">{t("superadmin.comercial.fMotivo")}</Label>
            <Textarea
              id="asig-motivo"
              value={aMotivo}
              onChange={(e) => setAMotivo(e.target.value)}
              rows={4}
              required
            />
          </div>
          {aError && (
            <p role="alert" className="text-sm text-destructive">
              {aError}
            </p>
          )}
        </form>
      </FormDialog>
      {dialogo}
    </PageContainer>
  );
}
