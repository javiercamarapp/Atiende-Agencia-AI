// Privacidad de plataforma (PL-13), SOLO LECTURA: resumen por organizacion (ARCO abiertas y vencidas, aviso
// vigente, bloqueos de purga, ultima purga), solicitudes ARCO de todas las organizaciones con plazos y
// estados, y registro global de purgas (sin datos personales). Backend real:
// apps/api/src/routes/superadmin-privacidad.ts (ver docs/PRIVACIDAD-PLATAFORMA.md). Referencia operativa,
// no asesoria legal. Las solicitudes no traen telefono, correo ni nombre del titular.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { FileWarning } from "lucide-react";
import { AvisoFila, Callout, Card, CardContent, CardDescription, CardHeader, CardTitle, Checkbox, EstadoCargando, EstadoError, EstadoVacio, PageContainer, StatusBadge, useT } from "@atiende/ui";
import type { DataTableColumna } from "@atiende/ui";
import { superadminComercial } from "@atiende/ui/i18n/superadmin/comercial";
import { superadminSeguridad } from "@atiende/ui/i18n/superadmin/seguridad";
import {
  DERECHO_ETIQUETA,
  ESTADO_ARCO_ETIQUETA,
  PLAZO_ETIQUETA,
  PLAZO_TONO,
  PURGA_ETIQUETA,
  PURGA_TONO,
  etiquetaClase,
  fechaMs,
  llamarJson,
  textoPlazo,
} from "../../lib/privacidad-plataforma.ts";
import { PistaPlazo } from "@atiende/ui/plan/PistaPlazo";
import { TablaConsola } from "../components/TablaConsola.tsx";
import { idCorto, paginacionSi } from "../lib/nombres-plataforma.ts";
import type { PlazosReferencia, PurgaRegistro, SolicitudArcoPlataforma } from "../../lib/privacidad-plataforma.ts";

interface FilaResumen {
  readonly organizacionId: string;
  readonly organizacion: string;
  readonly vertical: string;
  readonly arcoAbiertas: number;
  readonly arcoVencidas: number;
  readonly avisoVersion: number | null;
  readonly avisoAceptaciones: number;
  readonly bloqueosActivos: number;
  readonly ultimaPurgaEnMs: number | null;
  readonly ultimaPurgaEstado: string | null;
}

interface RespuestaResumen {
  readonly disponible: boolean;
  readonly mensaje?: string;
  readonly total: number;
  readonly organizaciones: readonly FilaResumen[];
}

interface RespuestaArco {
  readonly disponible: boolean;
  readonly mensaje?: string;
  readonly plazos?: PlazosReferencia;
  readonly total: number;
  readonly solicitudes: readonly SolicitudArcoPlataforma[];
}

interface RespuestaPurgas {
  readonly disponible: boolean;
  readonly mensaje?: string;
  readonly purgas: readonly PurgaRegistro[];
}

interface Datos {
  readonly resumen: RespuestaResumen;
  readonly arco: RespuestaArco;
  readonly purgas: RespuestaPurgas;
}

/** Cada seccion es una pestana de `PrivacidadPestanas`; las tres salen de la misma carga. */
export type SeccionPrivacidad = "arco" | "cuentas" | "purgas";

export function SuperAdminPrivacidadPage({ apiBaseUrl, token, seccion = "arco", accionCuentas }: { readonly apiBaseUrl: string; readonly token: string; readonly seccion?: SeccionPrivacidad; /** Botón que lleva a la pestaña de las cuentas. */ readonly accionCuentas?: ReactNode }) {
  const t = useT(superadminComercial, superadminSeguridad);
  const base = `${apiBaseUrl.replace(/\/$/, "")}/superadmin/privacidad`;
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [soloVencidas, setSoloVencidas] = useState(false);

  const cargar = useCallback(async () => {
    setError(null);
    try {
      const [resumen, arco, purgas] = await Promise.all([
        llamarJson<RespuestaResumen>(fetch, `${base}/resumen`, token),
        llamarJson<RespuestaArco>(fetch, `${base}/arco?abiertas=1&limite=200`, token),
        llamarJson<RespuestaPurgas>(fetch, `${base}/purgas?limite=100`, token),
      ]);
      setDatos({ resumen, arco, purgas });
    } catch {
      setError(t("superadmin.comercial.priv.errCarga"));
    }
  }, [base, token]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  if (error && !datos) return <EstadoError mensaje={error} onReintentar={() => void cargar()} />;
  if (!datos) return <EstadoCargando etiqueta={t("superadmin.comercial.priv.cargando")} />;

  if (!datos.resumen.disponible) {
    return (
      <Callout tone="warning" titulo={t("superadmin.seguridad.priv.noDisponibleTitulo")}>
        {t("superadmin.seguridad.priv.noDisponible")}
      </Callout>
    );
  }

  const organizaciones = datos.resumen.organizaciones;
  const solicitudes = datos.arco.solicitudes
    .filter((r) => !soloVencidas || r.plazo.estado === "vencida")
    .sort((a, b) => (a.plazo.diasRestantes ?? Number.POSITIVE_INFINITY) - (b.plazo.diasRestantes ?? Number.POSITIVE_INFINITY));
  const vencidasTotal = organizaciones.reduce((a, o) => a + o.arcoVencidas, 0);
  const plazos = datos.arco.plazos;
  const ahora = Date.now();

  const colsCuentas: readonly DataTableColumna<FilaResumen>[] = [
    { id: "cuenta", encabezado: t("superadmin.seguridad.priv.col.cuenta"), principal: true, celda: (o) => <span className="font-medium text-foreground">{o.organizacion}</span> },
    { id: "abiertas", encabezado: t("superadmin.seguridad.priv.col.abiertas"), alinear: "right", celda: (o) => o.arcoAbiertas },
    { id: "vencidas", encabezado: t("superadmin.seguridad.priv.col.vencidas"), alinear: "right", celda: (o) => (o.arcoVencidas > 0 ? <StatusBadge tone="danger">{o.arcoVencidas}</StatusBadge> : 0) },
    {
      id: "aviso",
      encabezado: t("superadmin.seguridad.priv.col.aviso"),
      celda: (o) => (o.avisoVersion === null ? <StatusBadge tone="warning">{t("superadmin.seguridad.priv.sinAviso")}</StatusBadge> : `Versión ${o.avisoVersion} (${o.avisoAceptaciones} ${o.avisoAceptaciones === 1 ? "aceptación" : "aceptaciones"})`),
    },
    { id: "bloqueos", encabezado: t("superadmin.seguridad.priv.col.bloqueos"), celda: (o) => (o.bloqueosActivos > 0 ? <StatusBadge tone="warning">{o.bloqueosActivos} activo{o.bloqueosActivos === 1 ? "" : "s"}</StatusBadge> : "—") },
    { id: "ultimo", encabezado: t("superadmin.seguridad.priv.col.ultimo"), celda: (o) => (o.ultimaPurgaEnMs === null ? "—" : `${fechaMs(o.ultimaPurgaEnMs)} · ${PURGA_ETIQUETA[o.ultimaPurgaEstado ?? ""] ?? o.ultimaPurgaEstado ?? ""}`) },
  ];
  // El plazo manda: va en la primera columna y ordena la lista; con tiempo de sobra va en gris.
  const plazo = (r: SolicitudArcoPlataforma) => <StatusBadge tone={PLAZO_TONO[r.plazo.estado] === "success" ? "neutral" : PLAZO_TONO[r.plazo.estado]}>{r.plazo.diasRestantes === null ? PLAZO_ETIQUETA[r.plazo.estado] : textoPlazo(r.plazo)}</StatusBadge>;
  // El plazo que corre, dibujado desde que llegó la solicitud; sin fecha de vencimiento queda solo el texto.
  const pista = (r: SolicitudArcoPlataforma) =>
    r.plazo.venceEnMs === null || r.plazo.diasRestantes === null ? plazo(r) : <PistaPlazo inicio={r.abiertaEnMs} vence={r.plazo.venceEnMs} ahora={ahora} texto={textoPlazo(r.plazo)} />;
  const sinAviso = organizaciones.filter((o) => o.avisoVersion === null).length;
  const colsArco: readonly DataTableColumna<SolicitudArcoPlataforma>[] = [
    { id: "plazo", encabezado: t("superadmin.seguridad.priv.col.plazo"), className: "min-w-[200px]", celda: pista },
    { id: "cuenta", encabezado: t("superadmin.seguridad.priv.col.cuenta"), principal: true, celda: (r) => <span className="font-medium text-foreground">{r.organizacion ?? idCorto(r.organizacionId ?? "—")}</span> },
    { id: "folio", encabezado: t("superadmin.seguridad.priv.col.folio"), celda: (r) => r.referencia },
    { id: "derecho", encabezado: t("superadmin.seguridad.priv.col.derecho"), celda: (r) => DERECHO_ETIQUETA[r.derecho] ?? r.derecho },
    { id: "estado", encabezado: t("superadmin.seguridad.priv.col.estado"), celda: (r) => ESTADO_ARCO_ETIQUETA[r.estado] ?? r.estado },
    { id: "recibida", encabezado: t("superadmin.seguridad.priv.col.recibida"), celda: (r) => fechaMs(r.abiertaEnMs) },
  ];
  const colsPurgas: readonly DataTableColumna<PurgaRegistro>[] = [
    { id: "fecha", encabezado: t("superadmin.seguridad.priv.col.fecha"), principal: true, className: "whitespace-nowrap", celda: (p) => fechaMs(p.ocurrioEnMs) },
    { id: "cuenta", encabezado: t("superadmin.seguridad.priv.col.cuenta"), celda: (p) => p.organizacion ?? (p.organizacionId ? idCorto(p.organizacionId) : "—") },
    { id: "clase", encabezado: t("superadmin.seguridad.priv.col.clase"), celda: (p) => etiquetaClase(p.claseDato) },
    { id: "estado", encabezado: t("superadmin.seguridad.priv.col.estado"), celda: (p) => <StatusBadge tone={PURGA_TONO[p.estado] === "success" ? "neutral" : (PURGA_TONO[p.estado] ?? "neutral")}>{PURGA_ETIQUETA[p.estado] ?? p.estado}</StatusBadge> },
    { id: "retencion", encabezado: t("superadmin.seguridad.priv.col.retencion"), alinear: "right", celda: (p) => (p.retencionDias === null ? "—" : `${p.retencionDias} días`) },
    { id: "borrados", encabezado: t("superadmin.seguridad.priv.col.borrados"), alinear: "right", celda: (p) => p.filasAfectadas },
    { id: "anonimos", encabezado: t("superadmin.seguridad.priv.col.anonimos"), alinear: "right", celda: (p) => p.filasAnonimizadas },
    { id: "protegidos", encabezado: t("superadmin.seguridad.priv.col.protegidos"), alinear: "right", celda: (p) => p.filasProtegidas },
  ];
  const parcial = (n: number, total: number) => (total > n ? <p className="mt-2 text-xs text-muted-foreground">{t("superadmin.seguridad.priv.mostrando", { n, total })}</p> : null);

  return (
    <PageContainer padding="none" className="[&>*]:min-w-0">
      {vencidasTotal > 0 && (
        <Callout tone="danger" titulo={vencidasTotal === 1 ? t("superadmin.seguridad.priv.vencida") : t("superadmin.seguridad.priv.vencidas", { n: vencidasTotal })}>
          {t("superadmin.seguridad.priv.vencidasNota")}
        </Callout>
      )}

      {seccion === "arco" && sinAviso > 0 && (
        <AvisoFila icono={FileWarning} accion={accionCuentas}>
          {t("superadmin.seguridad.priv.cuentasSinAviso", { count: sinAviso })}
        </AvisoFila>
      )}

      {seccion === "cuentas" && (
        <Card>
          <CardHeader>
            <CardTitle>{t("superadmin.seguridad.priv.cuentas")}</CardTitle>
          </CardHeader>
          <CardContent>
            <TablaConsola telefono={(o) => ({ titulo: o.organizacion, marca: o.arcoVencidas > 0 ? <StatusBadge tone="danger">{`${t("superadmin.seguridad.priv.col.vencidas")}: ${o.arcoVencidas}`}</StatusBadge> : o.avisoVersion === null ? <StatusBadge tone="warning">{t("superadmin.seguridad.priv.sinAviso")}</StatusBadge> : null, sub: `${t("superadmin.seguridad.priv.col.abiertas")}: ${o.arcoAbiertas} · ${t("superadmin.seguridad.priv.col.bloqueos")}: ${o.bloqueosActivos}` })} etiqueta={t("superadmin.seguridad.priv.cuentas")} columnas={colsCuentas} filas={organizaciones} obtenerId={(o) => o.organizacionId} paginacion={paginacionSi(organizaciones, 20)} vacio={{ mensaje: t("superadmin.seguridad.priv.cuentasVacio") }} />
            {parcial(organizaciones.length, datos.resumen.total)}
          </CardContent>
        </Card>
      )}

      {seccion === "arco" && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <CardTitle>{t("superadmin.seguridad.priv.arco")}</CardTitle>
              {plazos && <CardDescription>{t("superadmin.seguridad.priv.arcoNota", { respuesta: plazos.respuestaDias, ejecucion: plazos.ejecucionDias })}</CardDescription>}
            </div>
            {datos.arco.solicitudes.length > 0 && (
              <label className="inline-flex items-center gap-1.5 text-sm">
                <Checkbox checked={soloVencidas} onChange={(e) => setSoloVencidas(e.target.checked)} />
                {t("superadmin.seguridad.priv.soloVencidas")}
              </label>
            )}
          </CardHeader>
          <CardContent>
            {datos.arco.solicitudes.length === 0 ? (
              <EstadoVacio imagen="archivo" titulo={t("superadmin.seguridad.priv.arcoVacioTitulo")} mensaje={t("superadmin.seguridad.priv.arcoVacio")} />
            ) : (
              <TablaConsola
                telefono={(r) => ({ titulo: r.organizacion ?? idCorto(r.organizacionId ?? "—"), sub: <>{`${r.referencia} · ${DERECHO_ETIQUETA[r.derecho] ?? r.derecho} · ${ESTADO_ARCO_ETIQUETA[r.estado] ?? r.estado} · ${fechaMs(r.abiertaEnMs)}`}<span className="mt-1.5 block">{pista(r)}</span></> })}
                etiqueta={t("superadmin.seguridad.priv.arco")}
                columnas={colsArco}
                filas={solicitudes}
                obtenerId={(r) => `${r.vertical}:${r.id}`}
                paginacion={paginacionSi(solicitudes, 20)}
                vacio={{ titulo: t("superadmin.seguridad.priv.arcoVacioTitulo"), mensaje: t("superadmin.seguridad.priv.arcoVacioVencidas") }}
              />
            )}
            {parcial(datos.arco.solicitudes.length, datos.arco.total)}
          </CardContent>
        </Card>
      )}

      {seccion === "purgas" && (
        <Card>
          <CardHeader>
            <CardTitle>{t("superadmin.seguridad.priv.purgas")}</CardTitle>
            <CardDescription>{t("superadmin.seguridad.priv.purgasNota")}</CardDescription>
          </CardHeader>
          <CardContent>
            <TablaConsola
              telefono={(p) => ({ titulo: etiquetaClase(p.claseDato), sub: `${p.organizacion ?? (p.organizacionId ? idCorto(p.organizacionId) : "—")} · ${fechaMs(p.ocurrioEnMs)} · ${PURGA_ETIQUETA[p.estado] ?? p.estado}`, fin: p.filasAfectadas })}
              etiqueta={t("superadmin.seguridad.priv.purgas")}
              columnas={colsPurgas}
              filas={datos.purgas.purgas}
              obtenerId={(p) => String(p.seq)}
              paginacion={paginacionSi(datos.purgas.purgas, 20)}
              vacio={{ titulo: t("superadmin.seguridad.priv.purgasVacioTitulo"), mensaje: t("superadmin.seguridad.priv.purgasVacio") }}
            />
          </CardContent>
        </Card>
      )}
    </PageContainer>
  );
}
