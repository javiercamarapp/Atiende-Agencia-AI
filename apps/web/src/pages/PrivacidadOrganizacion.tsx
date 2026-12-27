// Privacidad de la organizacion (PL-13), para el owner/admin del cliente: solicitudes ARCO de todos los
// verticales con plazos y estados, politicas de retencion (con su valor por defecto), bloqueo previo a purga,
// registro de purgas y aviso de privacidad versionado con su aceptacion. Backend real:
// apps/api/src/routes/privacidad-org.ts (/v1/privacidad/*); la organizacion sale del token.
//
// Documentacion operativa, NO asesoria legal: los plazos y los dias por defecto son una referencia tecnica
// conservadora (dias de calendario); el responsable debe validarlos con su asesor juridico
// (ver docs/PRIVACIDAD-PLATAFORMA.md). Las solicitudes no muestran telefono, correo ni nombre del titular: el
// detalle con datos personales sigue en el panel de cada vertical.
//
// Presentacion (DS v2): PageContainer/PageHeader, Card por bloque, StatusBadge para plazos y purgas, Callout para
// avisos persistentes y FormField/Input/NativeSelect/Textarea para los formularios.
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Button, Callout, Card, CardContent, CardDescription, CardHeader, CardTitle, EstadoCargando, EstadoError, EstadoVacio, FormField, Input, NativeSelect, PageContainer, PageHeader, StatusBadge, Textarea, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, useConfirm, useT } from "@atiende/ui";
import { restaurantesPrivacidad } from "@atiende/ui/i18n/restaurantes/privacidad";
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
} from "../lib/privacidad-plataforma.ts";
import type { PlazosReferencia, PurgaRegistro, SolicitudArcoPlataforma } from "../lib/privacidad-plataforma.ts";

interface Politica {
  readonly claseDato: string;
  readonly vertical: string;
  readonly descripcion: string;
  readonly ejecuta: "plataforma" | "vertical";
  readonly defectoDias: number;
  readonly minimoDias: number;
  readonly maximoDias: number;
  readonly diasEfectivos: number;
  readonly origen: string;
}

interface Bloqueo {
  readonly id: string;
  readonly claseDato: string | null;
  readonly motivo: string;
  readonly colocadoEnMs: number;
  readonly liberadoEnMs: number | null;
  readonly activo: boolean;
}

interface Aviso {
  readonly version: number;
  readonly titulo: string;
  readonly resumen: string;
  readonly url: string;
  readonly publicadoEnMs: number;
  readonly aceptaciones: number;
  readonly aceptadoPorMi: boolean;
  readonly vigente: boolean;
}

interface Resumen {
  readonly disponible: boolean;
  readonly mensaje?: string;
  readonly plazos?: PlazosReferencia;
  readonly arco?: { readonly total: number; readonly solicitudes: readonly SolicitudArcoPlataforma[] };
  readonly retencion?: readonly Politica[];
  readonly bloqueos?: readonly Bloqueo[];
  readonly purgas?: readonly PurgaRegistro[];
  readonly avisos?: readonly Aviso[];
}

export interface PrivacidadOrganizacionPageProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  /** Alcance honesto del vertical desde el que se abre la pantalla (p. ej. datos propios que aún no entran al catálogo). */
  readonly notaVertical?: string;
}

export function PrivacidadOrganizacionPage({ apiBaseUrl, token, notaVertical }: PrivacidadOrganizacionPageProps) {
  const t = useT(restaurantesPrivacidad);
  const base = `${apiBaseUrl.replace(/\/$/, "")}/v1/privacidad`;
  const [datos, setDatos] = useState<Resumen | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [prohibido, setProhibido] = useState(false);
  const [accionError, setAccionError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [dias, setDias] = useState<Record<string, string>>({});
  const [erroresDias, setErroresDias] = useState<Record<string, string>>({});
  const [claseBloqueo, setClaseBloqueo] = useState("");
  const [motivoBloqueo, setMotivoBloqueo] = useState("");
  const [titulo, setTitulo] = useState("");
  const [resumenAviso, setResumenAviso] = useState("");
  const [urlAviso, setUrlAviso] = useState("");

  const cargar = useCallback(async () => {
    setError(null);
    try {
      setDatos(await llamarJson<Resumen>(fetch, `${base}/resumen`, token));
      setProhibido(false);
    } catch (err) {
      if (err instanceof Error && /owner|admin/i.test(err.message)) setProhibido(true);
      else setError(t("restaurantes.privacidad.org.error.cargar"));
    }
  }, [base, token]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const { confirmar, dialogo } = useConfirm();

  async function ejecutar(accion: () => Promise<unknown>): Promise<boolean> {
    setOcupado(true);
    setAccionError(null);
    try {
      await accion();
      await cargar();
      return true;
    } catch (err) {
      setAccionError(err instanceof Error ? err.message : t("restaurantes.privacidad.org.error.accion"));
      return false;
    } finally {
      setOcupado(false);
    }
  }

  /** Quitar un bloqueo legal permite que esos datos se borren: siempre se confirma. */
  async function liberar(b: { readonly id: string; readonly claseDato: string | null }) {
    const ok = await confirmar({
      titulo: t("restaurantes.privacidad.org.liberar.titulo"),
      descripcion: t("restaurantes.privacidad.org.liberar.texto", { clase: etiquetaClase(b.claseDato) }),
      confirmar: t("restaurantes.privacidad.org.liberar.confirmar"),
      tono: "danger",
    });
    if (ok) await ejecutar(() => llamarJson(fetch, `${base}/bloqueos/${b.id}/liberar`, token, { method: "POST", body: {} }));
  }

  if (prohibido) return <EstadoError mensaje={t("restaurantes.privacidad.org.soloGestion")} />;
  if (error && !datos) return <EstadoError mensaje={error} onReintentar={() => void cargar()} />;
  if (!datos) return <EstadoCargando />;

  const encabezado = (
    <PageHeader
      titulo={t("restaurantes.privacidad.org.titulo")}
      descripcion={t("restaurantes.privacidad.org.descripcion")}
    />
  );

  if (!datos.disponible) {
    return (
      <PageContainer>
        {encabezado}
        <EstadoVacio imagen="archivo" titulo={t("restaurantes.privacidad.org.noDisponible.titulo")} mensaje={t("restaurantes.privacidad.org.noDisponible.mensaje")} />
      </PageContainer>
    );
  }

  const plazos = datos.plazos;
  const arco = datos.arco?.solicitudes ?? [];
  const vencidas = arco.filter((r) => r.plazo.estado === "vencida").length;
  const politicas = datos.retencion ?? [];
  const bloqueos = datos.bloqueos ?? [];
  const bloqueosActivos = bloqueos.filter((b) => b.activo);
  const purgas = datos.purgas ?? [];
  const avisos = datos.avisos ?? [];
  const vigente = avisos.find((a) => a.vigente);

  function guardarPolitica(p: Politica) {
    // Vacio no es 0: se pide un entero dentro del rango de la clase antes de enviar nada.
    const texto = (dias[p.claseDato] ?? String(p.diasEfectivos)).trim();
    const n = Number(texto);
    const valido = /^\d+$/.test(texto) && n >= p.minimoDias && n <= p.maximoDias;
    setErroresDias({ ...erroresDias, [p.claseDato]: valido ? "" : t("restaurantes.privacidad.org.dias.error", { min: p.minimoDias, max: p.maximoDias }) });
    if (!valido) return;
    return ejecutar(() => llamarJson(fetch, `${base}/retencion/${p.claseDato}`, token, { method: "PUT", body: { dias: n } }));
  }

  function colocarBloqueo(e: FormEvent) {
    e.preventDefault();
    void ejecutar(async () => {
      await llamarJson(fetch, `${base}/bloqueos`, token, { method: "POST", body: { claseDato: claseBloqueo === "" ? null : claseBloqueo, motivo: motivoBloqueo } });
      setMotivoBloqueo("");
    });
  }

  function publicarAviso(e: FormEvent) {
    e.preventDefault();
    void ejecutar(async () => {
      await llamarJson(fetch, `${base}/avisos`, token, { method: "POST", body: { titulo, resumen: resumenAviso, url: urlAviso } });
      setTitulo("");
      setResumenAviso("");
      setUrlAviso("");
    });
  }

  return (
    <PageContainer>
      {encabezado}
      {notaVertical && (
        <Callout tone="info" titulo={t("restaurantes.privacidad.org.incluye")}>
          {notaVertical}
        </Callout>
      )}
      {accionError && (
        <Callout tone="danger" titulo={t("restaurantes.privacidad.org.error.titulo")}>
          {accionError}
        </Callout>
      )}
      {bloqueosActivos.length > 0 && (
        <Callout tone="warning" titulo={t("restaurantes.privacidad.org.retenidos.titulo")}>
          {t("restaurantes.privacidad.org.retenidos.texto")}
        </Callout>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">{t("restaurantes.privacidad.org.arco.titulo")}</CardTitle>
          <CardDescription>
            {plazos ? `${t("restaurantes.privacidad.org.arco.plazos", { responder: plazos.respuestaDias, cumplir: plazos.ejecucionDias })} ` : ""}
            {vencidas > 0 ? t("restaurantes.privacidad.org.arco.vencidas", { count: vencidas }) : t("restaurantes.privacidad.org.arco.ninguna")} {t("restaurantes.privacidad.org.arco.donde")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {arco.length === 0 ? (
            <EstadoVacio titulo={t("restaurantes.privacidad.org.arco.vacio.titulo")} mensaje={t("restaurantes.privacidad.org.arco.vacio.mensaje")} />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("restaurantes.privacidad.org.col.referencia")}</TableHead>
                    <TableHead>{t("restaurantes.privacidad.org.col.derecho")}</TableHead>
                    <TableHead>{t("restaurantes.privacidad.org.col.estado")}</TableHead>
                    <TableHead>{t("restaurantes.privacidad.org.col.recibida")}</TableHead>
                    <TableHead>{t("restaurantes.privacidad.org.col.plazo")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {arco.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="text-xs">{r.referencia}</TableCell>
                      <TableCell>{DERECHO_ETIQUETA[r.derecho] ?? r.derecho}</TableCell>
                      <TableCell>{ESTADO_ARCO_ETIQUETA[r.estado] ?? r.estado}</TableCell>
                      <TableCell>{fechaMs(r.abiertaEnMs)}</TableCell>
                      <TableCell>
                        <StatusBadge tone={PLAZO_TONO[r.plazo.estado]}>{PLAZO_ETIQUETA[r.plazo.estado]}</StatusBadge>
                        <span className="ml-2 text-xs text-muted-foreground">{textoPlazo(r.plazo)}</span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {datos.arco && datos.arco.total > arco.length && <p className="mt-2 text-xs text-muted-foreground">{t("restaurantes.privacidad.org.arco.mostrando", { n: arco.length, total: datos.arco.total })}</p>}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">{t("restaurantes.privacidad.org.retencion.titulo")}</CardTitle>
          <CardDescription>{t("restaurantes.privacidad.org.retencion.nota")}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {politicas.map((p) => {
            const editable = p.ejecuta === "plataforma";
            const idCampo = `ret-${p.claseDato}`;
            return (
              <div key={p.claseDato} className="grid gap-2 border-t border-border pt-4 first:border-t-0 first:pt-0 sm:grid-cols-[1fr_auto] sm:items-end">
                <div className="grid gap-1">
                  <p className="m-0 text-sm font-medium">{etiquetaClase(p.claseDato)}</p>
                  <p className="m-0 text-xs text-muted-foreground">{p.descripcion}</p>
                  <p className="m-0 text-xs text-muted-foreground">
                    {t("restaurantes.privacidad.org.retencion.hoy", { hoy: p.diasEfectivos, min: p.minimoDias, max: p.maximoDias, recomendado: p.defectoDias })}
                  </p>
                  {!editable && <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.privacidad.org.retencion.enPrivacidad")}</p>}
                </div>
                {editable && (
                  <div className="flex flex-wrap items-end gap-2">
                    <FormField label={t("restaurantes.privacidad.org.dias")} id={idCampo} error={erroresDias[p.claseDato] || undefined}>
                      <Input type="number" min={p.minimoDias} max={p.maximoDias} value={dias[p.claseDato] ?? String(p.diasEfectivos)} onChange={(e) => setDias({ ...dias, [p.claseDato]: e.target.value })} className="w-28" />
                    </FormField>
                    <Button type="button" disabled={ocupado} onClick={() => void guardarPolitica(p)}>
                      {t("restaurantes.privacidad.org.guardar")}
                    </Button>
                    {p.origen === "organizacion" && (
                      <Button type="button" variant="outline" disabled={ocupado} onClick={() => void ejecutar(() => llamarJson(fetch, `${base}/retencion/${p.claseDato}`, token, { method: "DELETE" }))}>
                        {t("restaurantes.privacidad.org.restablecer")}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">{t("restaurantes.privacidad.org.bloqueo.titulo")}</CardTitle>
          <CardDescription>{t("restaurantes.privacidad.org.bloqueo.nota")}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <form onSubmit={colocarBloqueo} className="grid gap-3 sm:grid-cols-2">
            <FormField label={t("restaurantes.privacidad.org.col.tipo")}>
              <NativeSelect value={claseBloqueo} onChange={(e) => setClaseBloqueo(e.target.value)}>
                <option value="">{t("restaurantes.privacidad.org.bloqueo.todos")}</option>
                {politicas.map((p) => (
                  <option key={p.claseDato} value={p.claseDato}>
                    {etiquetaClase(p.claseDato)}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label={t("restaurantes.privacidad.org.bloqueo.motivo")} required>
              <Textarea value={motivoBloqueo} maxLength={300} rows={2} onChange={(e) => setMotivoBloqueo(e.target.value)} placeholder={t("restaurantes.privacidad.org.bloqueo.motivoEj")} />
            </FormField>
            <div className="sm:col-span-2">
              <Button type="submit" disabled={ocupado || motivoBloqueo.trim().length < 10}>
                {t("restaurantes.privacidad.org.bloqueo.crear")}
              </Button>
            </div>
          </form>
          {bloqueos.length === 0 ? (
            <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.privacidad.org.bloqueo.vacio")}</p>
          ) : (
            <ul className="m-0 grid list-none gap-2 p-0">
              {bloqueos.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border p-3 text-sm">
                  <span>
                    <StatusBadge tone={b.activo ? "warning" : "neutral"}>{b.activo ? t("restaurantes.privacidad.org.bloqueo.activo") : t("restaurantes.privacidad.org.bloqueo.liberado")}</StatusBadge> <span className="ml-2">{etiquetaClase(b.claseDato)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {b.motivo} · {fechaMs(b.colocadoEnMs)}
                    </span>
                  </span>
                  {b.activo && (
                    <Button type="button" variant="outline" disabled={ocupado} onClick={() => void liberar(b)}>
                      {t("restaurantes.privacidad.org.bloqueo.liberar")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">{t("restaurantes.privacidad.org.purga.titulo")}</CardTitle>
          <CardDescription>{t("restaurantes.privacidad.org.purga.nota")}</CardDescription>
        </CardHeader>
        <CardContent>
          {purgas.length === 0 ? (
            <EstadoVacio titulo={t("restaurantes.privacidad.org.purga.vacio.titulo")} mensaje={t("restaurantes.privacidad.org.purga.vacio.mensaje")} />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("restaurantes.privacidad.org.col.fecha")}</TableHead>
                    <TableHead>{t("restaurantes.privacidad.org.col.tipo")}</TableHead>
                    <TableHead>{t("restaurantes.privacidad.org.col.estado")}</TableHead>
                    <TableHead>{t("restaurantes.privacidad.org.col.guardo")}</TableHead>
                    <TableHead>{t("restaurantes.privacidad.org.col.borrados")}</TableHead>
                    <TableHead>{t("restaurantes.privacidad.org.col.sinNombre")}</TableHead>
                    <TableHead>{t("restaurantes.privacidad.org.col.conservados")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {purgas.map((p) => (
                    <TableRow key={p.seq}>
                      <TableCell>{fechaMs(p.ocurrioEnMs)}</TableCell>
                      <TableCell>{etiquetaClase(p.claseDato)}</TableCell>
                      <TableCell>
                        <StatusBadge tone={PURGA_TONO[p.estado] ?? "neutral"}>{PURGA_ETIQUETA[p.estado] ?? p.estado}</StatusBadge>
                      </TableCell>
                      <TableCell>{p.retencionDias === null ? "—" : t("restaurantes.privacidad.org.nDias", { count: p.retencionDias })}</TableCell>
                      <TableCell>{p.filasAfectadas}</TableCell>
                      <TableCell>{p.filasAnonimizadas}</TableCell>
                      <TableCell>{p.filasProtegidas}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">{t("restaurantes.privacidad.org.aviso.titulo")}</CardTitle>
          <CardDescription>
            {t("restaurantes.privacidad.org.aviso.nota")}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {vigente && !vigente.aceptadoPorMi && (
            <Callout
              tone="info"
              titulo={t("restaurantes.privacidad.org.aviso.falta", { v: vigente.version })}
              accion={
                <Button type="button" disabled={ocupado} onClick={() => void ejecutar(() => llamarJson(fetch, `${base}/avisos/${vigente.version}/aceptar`, token, { method: "POST", body: {} }))}>
                  {t("restaurantes.privacidad.org.aviso.aceptar", { v: vigente.version })}
                </Button>
              }
            >
              {t("restaurantes.privacidad.org.aviso.revisa")}
            </Callout>
          )}
          {avisos.length === 0 && <Callout tone="warning" titulo={t("restaurantes.privacidad.org.aviso.vacio.titulo")}>{t("restaurantes.privacidad.org.aviso.vacio.texto")}</Callout>}
          {avisos.length > 0 && (
            <ul className="m-0 grid list-none gap-2 p-0">
              {avisos.map((a) => (
                <li key={a.version} className="rounded-card border border-border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {t("restaurantes.privacidad.org.aviso.version", { v: a.version })} · {a.titulo}
                    </span>
                    <StatusBadge tone={a.vigente ? "success" : "neutral"}>{a.vigente ? t("restaurantes.privacidad.org.aviso.vigente") : t("restaurantes.privacidad.org.aviso.anterior")}</StatusBadge>
                  </div>
                  <p className="m-0 mt-1 text-xs text-muted-foreground">{a.resumen}</p>
                  <p className="m-0 mt-1 text-xs text-muted-foreground">
                    {t("restaurantes.privacidad.org.aviso.publicada", { fecha: fechaMs(a.publicadoEnMs) })} · {t("restaurantes.privacidad.org.aviso.aceptaciones", { count: a.aceptaciones })} ·{" "}
                    <a href={a.url} target="_blank" rel="noreferrer noopener" className="underline underline-offset-4">
                      {t("restaurantes.privacidad.org.aviso.completo")}
                    </a>
                  </p>
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={publicarAviso} className="grid gap-3 border-t border-border pt-4">
            <FormField label={t("restaurantes.privacidad.org.aviso.campoTitulo")} required>
              <Input value={titulo} maxLength={200} onChange={(e) => setTitulo(e.target.value)} placeholder={t("restaurantes.privacidad.org.aviso.campoTituloEj")} />
            </FormField>
            <FormField label={t("restaurantes.privacidad.org.aviso.campoResumen")} required>
              <Textarea value={resumenAviso} maxLength={2000} rows={3} onChange={(e) => setResumenAviso(e.target.value)} placeholder={t("restaurantes.privacidad.org.aviso.campoResumenEj")} />
            </FormField>
            <FormField label={t("restaurantes.privacidad.org.aviso.campoEnlace")} required>
              <Input value={urlAviso} maxLength={500} onChange={(e) => setUrlAviso(e.target.value)} placeholder="https://tu-sitio.mx/aviso-de-privacidad" />
            </FormField>
            <div>
              <Button type="submit" disabled={ocupado || titulo.trim().length < 3 || resumenAviso.trim().length < 10 || !/^https:\/\/\S+$/u.test(urlAviso.trim())}>
                {t("restaurantes.privacidad.org.aviso.publicar")}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
      {dialogo}
    </PageContainer>
  );
}
