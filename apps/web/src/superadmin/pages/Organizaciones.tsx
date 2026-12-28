// Cuentas: las cuentas de restaurantes con la composicion de "Flotas / Clientes" de Likida y los colores de Atiende.
//   * DataTable: Organizacion, Usuarios, Estado, Plan, Pedidos y Costo de IA a 30 dias, Margen del mes (solo si alguna cuenta lo tiene), "Entrar" y "Ficha";
//   * el costo de IA lleva su barra en la celda y ordena la lista: la que mas gasta, primero;
//   * pestana "Gestion": el GestionOrganizaciones de siempre (alta, suspender, reactivar, plan; doble control y step-up intactos);
//   * pestana "Entradas como la cuenta": las sesiones de impersonacion de solo lectura y su bitacora (Impersonacion.tsx).
// Cada cifra sale de un endpoint real (GET /superadmin/organizaciones/resumen y /margen; apps/api/src/routes/superadmin-organizaciones-ficha.ts).
// Un dato que no se pudo medir se pinta "—" con su razon, nunca 0. El margen es de la zona CFO (step-up y bitacora): se pide APARTE y, si se
// rechaza, solo esa columna queda en blanco. Base sin la migracion 0052: aviso honesto y las columnas nuevas en "—".
// Un solo <h1> (PageHeader). La barra de pagina (icono + nombre) la pone el shell.
import { HuecosEncabezado, useHuecosEncabezado } from "../components/EncabezadoPagina.tsx";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { DoorOpen } from "lucide-react";
import {
  Button,
  Callout,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CeldaConBarra,
  PageContainer,
  PageHeader,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  statusTone,
  useT,
  conPct,
} from "@atiende/ui";
import type { DataTableColumna } from "@atiende/ui";
import { comun } from "@atiende/ui/i18n/comun";
import { superadminComun } from "@atiende/ui/i18n/superadmin/comun";
import { superadminOrganizaciones } from "@atiende/ui/i18n/superadmin/organizaciones";
import { superadminPaginas } from "@atiende/ui/i18n/superadmin/paginas";
import { fetchJson } from "../lib/fetch-json.ts";
import { LogosCuenta, useTextoSucursales } from "../components/LogosCuenta.tsx";
import { TablaConsola } from "../components/TablaConsola.tsx";
import { ORG_STATUS_TONES } from "../lib/status-tones.ts";
import { NOMBRE_ESTADO_ORG, entero, mxn, usd } from "../lib/organizaciones.ts";
import { mensajeDeCarga } from "../lib/use-carga.ts";
import type { CampoOrg, FilaOrganizacion, MargenOrg, RespuestaMargen, RespuestaResumen } from "../lib/organizaciones.ts";
import { useEntrarOrganizacion } from "../components/EntrarOrganizacion.tsx";
import { SuperAdminGestionOrganizacionesPage } from "./GestionOrganizaciones.tsx";
import { SuperAdminImpersonacionPage } from "./Impersonacion.tsx";

type Carga<T> = { readonly estado: "cargando" } | { readonly estado: "error"; readonly mensaje: string } | { readonly estado: "ok"; readonly data: T };

/** Celda de un dato medible: la cifra, o "—" con la razon en el tooltip y como texto accesible. */
export function CeldaCampo<T>({ campo, formato }: { readonly campo: CampoOrg<T> | undefined; readonly formato: (v: T) => string }) {
  const t = useT(superadminComun);
  if (!campo) return <span className="text-muted-foreground">—</span>;
  if (campo.valor === null) {
    return (
      <span className="text-muted-foreground" title={campo.razon ?? undefined}>
        —<span className="sr-only"> {campo.razon ?? t("superadmin.comun.sinDato")}</span>
      </span>
    );
  }
  return <span className="tabular-nums">{formato(campo.valor)}</span>;
}

const PESTANAS_CUENTAS = ["clientes", "gestion", "entradas"] as const;
type PestanaCuentas = (typeof PESTANAS_CUENTAS)[number];

/** La pestana de Cuentas pedida en `?tab=`; un valor desconocido cae en «Clientes». */
export function pestanaCuentas(valor: string | null): PestanaCuentas {
  return PESTANAS_CUENTAS.find((p) => p === valor) ?? "clientes";
}

export function SuperAdminOrganizacionesPage({ apiBaseUrl, token }: { readonly apiBaseUrl: string; readonly token: string }) {
  const t = useT(comun, superadminComun, superadminOrganizaciones, superadminPaginas);
  const huecos = useHuecosEncabezado(t("superadmin.organizaciones.descripcion"));
  const [params, setParams] = useSearchParams();
  const tab = pestanaCuentas(params.get("tab"));
  const [resumen, setResumen] = useState<Carga<RespuestaResumen>>({ estado: "cargando" });
  const [margen, setMargen] = useState<Carga<RespuestaMargen>>({ estado: "cargando" });
  const navigate = useNavigate();
  const textoSucursales = useTextoSucursales();
  const { entrar, dialogo } = useEntrarOrganizacion(apiBaseUrl, token);

  const cargar = useCallback(async () => {
    setResumen({ estado: "cargando" });
    setMargen({ estado: "cargando" });
    // Cada fuente por separado: el rechazo del step-up del margen no tumba la tabla.
    const pedirResumen = fetchJson<RespuestaResumen>(apiBaseUrl, token, "/superadmin/organizaciones/resumen")
      .then((data) => setResumen({ estado: "ok", data }))
      .catch(() => setResumen({ estado: "error", mensaje: t("superadmin.comun.error.organizaciones") }));
    const pedirMargen = fetchJson<RespuestaMargen>(apiBaseUrl, token, "/superadmin/organizaciones/margen")
      .then((data) => setMargen({ estado: "ok", data }))
      .catch((err: unknown) => setMargen({ estado: "error", mensaje: mensajeDeCarga(err, t("superadmin.comun.error.margen")) }));
    await Promise.all([pedirResumen, pedirMargen]);
    // Sin `t` en las dependencias: cambiar de idioma no debe volver a pedir los datos (el mensaje de error es de esta carga).
  }, [apiBaseUrl, token]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const filas = resumen.estado === "ok" ? resumen.data.organizaciones : [];
  const margenDe = (id: string): CampoOrg<MargenOrg> | undefined => {
    if (margen.estado === "ok") return margen.data.margenes[id] ?? { valor: null, razon: margen.data.mensaje ?? t("superadmin.comun.sinMargen") };
    if (margen.estado === "error") return { valor: null, razon: margen.mensaje };
    return undefined;
  };

  // Sin margen en ninguna cuenta la columna seria una fila de «—»: se omite y el aviso de arriba dice por que.
  const hayMargen = filas.some((f) => margenDe(f.id)?.valor != null);

  // Primero la que pide mano (un pago antes que un plan); luego la que mas gasta en IA; sin dato, al final. La barra de la celda compara contra la mayor.
  const urgencia = (f: FilaOrganizacion) => (f.pideMano === "pago_pendiente" ? 2 : f.pideMano === "sin_plan" ? 1 : 0);
  const ordenadas = [...filas].sort((a, b) => urgencia(b) - urgencia(a) || (b.costoIa30dUsd.valor ?? -1) - (a.costoIa30dUsd.valor ?? -1));
  const costoMayor = Math.max(0, ...filas.map((f) => f.costoIa30dUsd.valor ?? 0));
  const pide = (f: FilaOrganizacion) => (f.pideMano ? <StatusBadge tone={f.pideMano === "pago_pendiente" ? "danger" : "warning"}>{t(`superadmin.organizaciones.pide.${f.pideMano}`)}</StatusBadge> : null);
  // «Activa» y «Prueba» son lo normal: van en gris. Una cuenta suspendida si se marca.
  const estado = (f: FilaOrganizacion) => (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      {f.estado === "suspended" ? <StatusBadge tone={statusTone(ORG_STATUS_TONES, f.estado)}>{NOMBRE_ESTADO_ORG[f.estado] ?? f.estado}</StatusBadge> : <span className="text-muted-foreground">{NOMBRE_ESTADO_ORG[f.estado] ?? f.estado}</span>}
      {pide(f)}
    </span>
  );
  const abrirFicha = (f: FilaOrganizacion) => navigate(`/superadmin/organizaciones/${f.id}`);
  const acciones = (f: FilaOrganizacion) => (
    <Button type="button" variant="outline" size="sm" className="gap-1.5 max-md:min-h-11" onClick={() => entrar({ id: f.id, nombre: f.nombre })}>
      <DoorOpen className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
      {t("superadmin.comun.entrar")}
      <span className="sr-only"> {t("superadmin.comun.srA", { nombre: f.nombre })}</span>
    </Button>
  );

  const columnas: readonly DataTableColumna<FilaOrganizacion>[] = [
    {
      id: "organizacion",
      encabezado: t("superadmin.comun.col.organizacion"),
      principal: true,
      valorOrden: (f) => f.nombre,
      celda: (f) => (
        <span className="flex min-w-0 items-center gap-3">
          <LogosCuenta nombre={f.nombre} cara={f.sucursales} />
          <span className="block min-w-0 md:max-w-[240px] 2xl:max-w-[360px]" title={`${f.nombre} · ${f.slug}`}>
            <Link to={`/superadmin/organizaciones/${f.id}`} aria-label={t("superadmin.organizaciones.fichaDe", { nombre: f.nombre })} className="block truncate font-medium text-foreground underline-offset-2 hover:underline">
              {f.nombre}
            </Link>
            <span className="block truncate text-xs text-muted-foreground">{textoSucursales(f.sucursales) || f.slug}</span>
          </span>
        </span>
      ),
    },
    // En ventana mediana usuarios y plan se ven en la ficha: asi el costo y las acciones caben sin deslizar.
    { id: "usuarios", className: "max-xl:hidden", encabezado: t("superadmin.paginas.cuentas.col.usuarios"), alinear: "right", valorOrden: (f) => f.staff, celda: (f) => <span className="tabular-nums">{entero(f.staff)}</span> },
    {
      id: "estado",
      encabezado: t("superadmin.comun.col.estado"),
      valorOrden: (f) => f.estado,
      celda: estado,
    },
    { id: "plan", className: "max-xl:hidden", encabezado: t("superadmin.comun.col.plan"), valorOrden: (f) => f.plan.valor?.nombre ?? null, celda: (f) => <span className="block md:max-w-[180px] md:truncate" title={f.plan.valor?.nombre}><CeldaCampo campo={f.plan} formato={(p) => p.nombre} /></span> },
    {
      id: "operaciones",
      encabezado: t("superadmin.organizaciones.col.operaciones"),
      alinear: "right",
      valorOrden: (f) => f.operaciones30d.valor,
      celda: (f) => <CeldaCampo campo={f.operaciones30d} formato={entero} />,
    },
    {
      id: "costoIa",
      encabezado: t("superadmin.organizaciones.col.costoIa"),
      alinear: "right",
      valorOrden: (f) => f.costoIa30dUsd.valor,
      celda: (f) => (f.costoIa30dUsd.valor === null ? <CeldaCampo campo={f.costoIa30dUsd} formato={usd} /> : <CeldaConBarra valor={f.costoIa30dUsd.valor} max={costoMayor} texto={usd(f.costoIa30dUsd.valor)} />),
    },
    ...(hayMargen
      ? [
          {
            id: "margen",
            encabezado: t("superadmin.organizaciones.col.margen"),
            alinear: "right" as const,
            valorOrden: (f: FilaOrganizacion) => margenDe(f.id)?.valor?.mxn ?? null,
            celda: (f: FilaOrganizacion) => <CeldaCampo campo={margenDe(f.id)} formato={(m) => `${mxn(m.mxn)} · ${conPct(Math.round(m.pct))}`} />,
          },
        ]
      : []),
    {
      id: "acciones",
      encabezado: <span className="sr-only">{t("superadmin.comun.entrar")}</span>,
      etiqueta: "",
      className: "col-fija-der",
      alinear: "right",
      ocultarEnTarjeta: false,
      celda: acciones,
    },
  ];

  const total = resumen.estado === "ok" ? resumen.data.organizaciones.length : null;
  const noDisponible = resumen.estado === "ok" && !resumen.data.disponible;

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      <PageHeader
        titulo={t("superadmin.paginas.cuentas.titulo")}
        descripcion={huecos.descripcion}
        acciones={huecos.acciones}
      />
      <Tabs value={tab} onValueChange={(v) => setParams(pestanaCuentas(v) === "clientes" ? {} : { tab: pestanaCuentas(v) }, { replace: true })} className="grid gap-4">
        <TabsList aria-label={t("superadmin.organizaciones.tabs")}>
          <TabsTrigger value="clientes">{t("superadmin.organizaciones.tab.clientes")}</TabsTrigger>
          <TabsTrigger value="gestion">{t("superadmin.organizaciones.tab.gestion")}</TabsTrigger>
          <TabsTrigger value="entradas">{t("superadmin.paginas.cuentas.tab.entradas")}</TabsTrigger>
        </TabsList>

        <TabsContent value="clientes" className="mt-0 grid gap-4 data-[state=inactive]:hidden">
          {noDisponible && (
            <Callout tone="warning" role="status">
              {resumen.data.mensaje ?? t("superadmin.organizaciones.metricasNoDisponibles")} {t("superadmin.organizaciones.listaCompleta")}
            </Callout>
          )}
          {margen.estado === "ok" && !margen.data.disponible && (
            <Callout tone="info" role="status">
              {margen.data.mensaje ?? t("superadmin.organizaciones.margenNoDisponibleAun")}
            </Callout>
          )}
          {margen.estado === "error" && (
            <Callout tone="info" role="status">
              {t("superadmin.organizaciones.margenNoDisponible", { mensaje: margen.mensaje })}
            </Callout>
          )}

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>
                {t("superadmin.organizaciones.todas")}
                {total !== null && <span className="font-normal text-muted-foreground"> · {total}</span>}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <TablaConsola
                telefono={(f) => ({
                  icono: <LogosCuenta nombre={f.nombre} cara={f.sucursales && { ...f.sucursales, logos: f.sucursales.logos.slice(0, 1), total: 1 }} />,
                  titulo: f.nombre,
                  marca: f.estado === "active" && !f.pideMano ? null : estado(f),
                  sub: `${f.sucursales ? `${textoSucursales(f.sucursales)} · ` : ""}${f.operaciones30d.valor === null ? "—" : t("superadmin.organizaciones.nPedidos", { n: entero(f.operaciones30d.valor) })} · ${f.costoIa30dUsd.valor === null ? "—" : usd(f.costoIa30dUsd.valor)} · ${t("superadmin.organizaciones.dias30")}`,
                  fin: acciones(f),
                })}
                etiqueta={t("superadmin.comun.organizaciones")}
                columnas={columnas}
                filas={ordenadas}
                obtenerId={(f) => f.id}
                estado={resumen.estado === "cargando" ? "loading" : resumen.estado === "error" ? "error" : filas.length === 0 ? "empty" : "ok"}
                vacio={{ mensaje: t("superadmin.organizaciones.vacio") }}
                error={{ mensaje: resumen.estado === "error" ? resumen.mensaje : undefined, onReintentar: () => void cargar() }}
                onFilaClick={abrirFicha}
                atributosFila={(f) => ({ "data-org-id": f.id })}
                paginacion={filas.length > 10 ? { tamano: 10 } : false}
              />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="gestion" className="mt-0">
          <HuecosEncabezado.Provider value={huecos.valor}>
            <SuperAdminGestionOrganizacionesPage apiBaseUrl={apiBaseUrl} token={token} embebida />
          </HuecosEncabezado.Provider>
        </TabsContent>

        <TabsContent value="entradas" className="mt-0">
          <HuecosEncabezado.Provider value={huecos.valor}>
            <SuperAdminImpersonacionPage apiBaseUrl={apiBaseUrl} token={token} cuentas={filas} incrustada />
          </HuecosEncabezado.Provider>
        </TabsContent>
      </Tabs>
      {dialogo}
    </PageContainer>
  );
}

