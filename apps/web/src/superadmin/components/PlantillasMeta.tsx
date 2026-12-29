// Mensajes que Meta debe aprobar: su estado en Meta con el motivo si los rechazo, si ya estan activos en Atiende, y los botones para mandar a revision los que
// falten y releer el estado (POST .../plantillas/enviar y /actualizar, con confirmacion y codigo de verificacion). Los textos salen del catalogo unico
// (apps/api/src/mensajeria/plantillas-meta.ts); aqui no se redactan ni se envia nada a clientes.
import { useCallback, useEffect, useState } from "react";
import { Copy, FileText, RefreshCw, Send } from "@atiende/ui/iconos";
import { Button, Callout, Card, CardContent, CardHeader, CardTitle, EstadoCargando, EstadoError, FormDialog, StatusBadge, notify, useConfirm, useT } from "@atiende/ui";
import type { DataTableColumna } from "@atiende/ui";
import { waMeta } from "@atiende/ui/i18n/waMeta";
import { TablaConsola } from "./TablaConsola.tsx";
import { fetchJson } from "../lib/fetch-json.ts";

interface ComponenteMeta {
  readonly type: string;
  readonly text?: string;
  readonly code_expiration_minutes?: number;
  readonly buttons?: readonly { readonly text: string }[];
}
interface Plantilla {
  readonly nombre: string;
  readonly categoria: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  readonly titulo: string;
  readonly cuando: string;
  readonly vistaPrevia: string;
  readonly variables: readonly { readonly nombre: string; readonly ejemplo: string }[];
  readonly cuerpoMeta: { readonly components: readonly ComponenteMeta[] };
  readonly activaEnAtiende: boolean;
  readonly enMeta: readonly { readonly wabaId: string; readonly estado: string | null; readonly motivo?: string | null }[];
}
interface Respuesta {
  readonly estado: "leida" | "sin_llave" | "sin_credencial" | "no_disponible";
  readonly cuentas: readonly { readonly lectura: "ok" | "token_invalido" | "no_disponible" }[];
  readonly plantillas: readonly Plantilla[];
}

interface ResultadoAccion {
  readonly cuentas: readonly { readonly lectura: "ok" | "token_invalido" | "no_disponible"; readonly enviadas: number; readonly noAceptadas: number; readonly pendientes: number }[];
}

const TONO = { APPROVED: "success", PENDING: "info", REJECTED: "danger", PAUSED: "warning", ERROR: "danger" } as const;
type EstadoConocido = keyof typeof TONO;
const esConocido = (e: string): e is EstadoConocido => Object.hasOwn(TONO, e);
/** Motivos que Meta documenta (webhook message_template_status_update) y los errores de formato al dar de alta. */
const MOTIVOS = {
  INVALID_FORMAT: "formato",
  INCORRECT_CATEGORY: "categoria",
  TAG_CONTENT_MISMATCH: "categoria",
  CATEGORY_NOT_AVAILABLE: "categoria",
  ABUSIVE_CONTENT: "contenido",
  PROMOTIONAL: "contenido",
  SCAM: "contenido",
  META_2388019: "tope",
  META_2388023: "nombre",
  META_2388025: "nombre",
  META_2388040: "formato",
  META_2388047: "formato",
  META_2388072: "formato",
  META_2388073: "formato",
  META_2388293: "formato",
  META_2388299: "formato",
} as const;
const claveMotivo = (m: string) => `waMeta.plantillas.motivo.${Object.hasOwn(MOTIVOS, m) ? MOTIVOS[m as keyof typeof MOTIVOS] : "otro"}` as const;

export function PlantillasMeta({ apiBaseUrl, token, base }: { readonly apiBaseUrl: string; readonly token: string; readonly base: string }) {
  const t = useT(waMeta);
  const [datos, setDatos] = useState<Respuesta | null>(null);
  const [error, setError] = useState(false);
  const [abierta, setAbierta] = useState<Plantilla | null>(null);
  const [trabajando, setTrabajando] = useState<"enviar" | "actualizar" | null>(null);
  const { confirmar, dialogo } = useConfirm();

  const cargar = useCallback(async () => {
    setError(false);
    try {
      const r = await fetchJson<Partial<Respuesta>>(apiBaseUrl, token, `${base}/plantillas`);
      // Una API anterior a este endpoint (el despliegue de la web y el de la API no son simultaneos) no debe tumbar el resto de la pantalla.
      if (!Array.isArray(r.plantillas) || !Array.isArray(r.cuentas)) throw new Error("respuesta sin plantillas");
      setDatos(r as Respuesta);
    } catch {
      setError(true);
    }
  }, [apiBaseUrl, token, base]);
  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function copiar(p: Plantilla) {
    try {
      await navigator.clipboard.writeText(JSON.stringify(p.cuerpoMeta, null, 2));
      notify.success(t("waMeta.plantillas.copiado"));
    } catch {
      notify.error(t("waMeta.plantillas.noCopiado"));
    }
  }

  async function ejecutar(accion: "enviar" | "actualizar") {
    const ok = await confirmar({
      titulo: t(`waMeta.plantillas.${accion}`),
      descripcion: t(`waMeta.plantillas.${accion}.confirmar`),
      confirmar: t(`waMeta.plantillas.${accion}`),
      cancelar: t("waMeta.cancelar"),
    });
    if (!ok) return;
    setTrabajando(accion);
    try {
      const { cuentas } = await fetchJson<ResultadoAccion>(apiBaseUrl, token, `${base}/plantillas/${accion}`, { method: "POST" });
      const suma = (k: "enviadas" | "noAceptadas" | "pendientes") => cuentas.reduce((n, c) => n + c[k], 0);
      if (cuentas.some((c) => c.lectura !== "ok")) notify.error(t(cuentas.some((c) => c.lectura === "token_invalido") ? "waMeta.plantillas.tokenInvalido" : "waMeta.plantillas.noLeida"));
      else if (accion === "actualizar") notify.success(t("waMeta.plantillas.actualizado"));
      else if (suma("noAceptadas") + suma("pendientes") > 0) notify.warning(t("waMeta.plantillas.enviadoParcial", { enviadas: suma("enviadas"), noAceptadas: suma("noAceptadas"), pendientes: suma("pendientes") }));
      else notify.success(t("waMeta.plantillas.enviado", { count: suma("enviadas") }));
      await cargar();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t("waMeta.plantillas.errorAccion"));
    } finally {
      setTrabajando(null);
    }
  }

  function aviso(d: Respuesta): string | null {
    if (d.estado === "sin_llave") return t("waMeta.plantillas.sinLlave");
    if (d.estado === "sin_credencial") return t("waMeta.plantillas.sinCredencial");
    if (d.cuentas.some((c) => c.lectura === "token_invalido")) return t("waMeta.plantillas.tokenInvalido");
    if (d.estado === "no_disponible" || d.cuentas.some((c) => c.lectura === "no_disponible")) return t("waMeta.plantillas.noLeida");
    return null;
  }

  const columnas: readonly DataTableColumna<Plantilla>[] = [
    {
      id: "mensaje",
      encabezado: t("waMeta.plantillas.col.mensaje"),
      principal: true,
      valorOrden: (p) => p.titulo,
      celda: (p) => (
        <span className="block min-w-0">
          <span className="block font-medium text-foreground">{p.titulo}</span>
          <span className="block text-xs text-muted-foreground">{p.cuando}</span>
        </span>
      ),
    },
    { id: "categoria", encabezado: t("waMeta.plantillas.col.categoria"), valorOrden: (p) => p.categoria, celda: (p) => t(`waMeta.plantillas.cat.${p.categoria}`) },
    {
      id: "meta",
      encabezado: t("waMeta.plantillas.col.meta"),
      celda: (p) =>
        p.enMeta.length === 0 ? (
          <span className="text-muted-foreground">{t("waMeta.plantillas.meta.sinDato")}</span>
        ) : (
          <span className="inline-flex flex-wrap gap-1.5">
            {p.enMeta.map((m) => (
              <span key={m.wabaId} className="min-w-0">
                <StatusBadge tone={m.estado === null ? "neutral" : esConocido(m.estado) ? TONO[m.estado] : "warning"}>
                  {m.estado === null ? t("waMeta.plantillas.meta.falta") : t(`waMeta.plantillas.meta.${esConocido(m.estado) ? m.estado : "otro"}`)}
                </StatusBadge>
                {m.motivo && <span className="mt-0.5 block text-xs text-muted-foreground" title={m.motivo}>{t(claveMotivo(m.motivo))}</span>}
              </span>
            ))}
          </span>
        ),
    },
    {
      id: "atiende",
      encabezado: t("waMeta.plantillas.col.atiende"),
      celda: (p) => <StatusBadge tone="neutral">{p.activaEnAtiende ? t("waMeta.plantillas.activa") : t("waMeta.plantillas.inactiva")}</StatusBadge>,
    },
    {
      id: "acciones",
      encabezado: <span className="sr-only">{t("waMeta.col.acciones")}</span>,
      etiqueta: "",
      alinear: "right",
      celda: (p) => (
        <span className="inline-flex flex-wrap justify-end gap-1.5">
          <Button size="sm" variant="outline" className="gap-1.5" aria-label={`${t("waMeta.plantillas.ver")}: ${p.titulo}`} onClick={() => setAbierta(p)}>
            <FileText className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            {t("waMeta.plantillas.ver")}
          </Button>
          <Button size="sm" variant="outline" className="gap-1.5" aria-label={`${t("waMeta.plantillas.copiar")}: ${p.titulo}`} onClick={() => void copiar(p)}>
            <Copy className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            {t("waMeta.plantillas.copiar")}
          </Button>
        </span>
      ),
    },
  ];

  const celda = (id: string, p: Parameters<(typeof columnas)[number]["celda"]>[0]) => columnas.find((c) => c.id === id)?.celda(p);
  const mensaje = datos ? aviso(datos) : null;
  return (
    <Card data-seccion="plantillas-meta">
      <CardHeader>
        <CardTitle>{t("waMeta.plantillas.titulo")}</CardTitle>
        <p className="text-ui text-muted-foreground">{t("waMeta.plantillas.descripcion")}</p>
        {datos && datos.cuentas.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="gap-1.5" loading={trabajando === "enviar"} disabled={trabajando !== null} onClick={() => void ejecutar("enviar")}>
              <Send className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              {t("waMeta.plantillas.enviar")}
            </Button>
            <Button size="sm" variant="outline" className="gap-1.5" loading={trabajando === "actualizar"} disabled={trabajando !== null} onClick={() => void ejecutar("actualizar")}>
              <RefreshCw className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              {t("waMeta.plantillas.actualizar")}
            </Button>
          </div>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error && !datos && <EstadoError mensaje={t("waMeta.plantillas.errorCarga")} onReintentar={() => void cargar()} />}
        {!error && !datos && <EstadoCargando etiqueta={t("waMeta.plantillas.cargando")} />}
        {datos && (
          <>
            {mensaje && <Callout tone={datos.estado === "leida" || datos.estado === "no_disponible" ? "warning" : "info"}>{mensaje}</Callout>}
            <div className="text-ui">
              <h3 className="font-medium text-foreground">{t("waMeta.plantillas.pasos")}</h3>
              <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-muted-foreground">
                {([1, 2, 3] as const).map((n) => (
                  <li key={n}>{t(`waMeta.plantillas.paso${n}`)}</li>
                ))}
              </ol>
              <p className="mt-1 text-muted-foreground">{t("waMeta.plantillas.json")}</p>
            </div>
            <TablaConsola
              telefono={(p) => ({
                titulo: p.titulo,
                marca: celda("meta", p),
                sub: (
                  <>
                    {`${p.cuando} ${p.activaEnAtiende ? t("waMeta.plantillas.activa") : t("waMeta.plantillas.inactiva")}`}
                    <span className="mt-2 block [&>span]:justify-start">{celda("acciones", p)}</span>
                  </>
                ),
              })}
              etiqueta={t("waMeta.plantillas.titulo")} columnas={columnas} filas={datos.plantillas} obtenerId={(p) => p.nombre} paginacion={{ tamano: 10 }} vacio={{ mensaje: t("waMeta.plantillas.errorCarga") }} />
          </>
        )}
      </CardContent>
      <FormDialog
        open={abierta !== null}
        onOpenChange={(open) => !open && setAbierta(null)}
        titulo={abierta?.titulo ?? ""}
        subtitulo={abierta?.cuando}
        anchoClase="max-w-3xl"
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setAbierta(null)}>
              {t("waMeta.plantillas.cerrar")}
            </Button>
            <Button type="button" className="gap-1.5" onClick={() => abierta && void copiar(abierta)}>
              <Copy className="size-4" strokeWidth={1.75} aria-hidden="true" />
              {t("waMeta.plantillas.copiar")}
            </Button>
          </>
        }
      >
        {abierta && <Textos p={abierta} />}
      </FormDialog>
      {dialogo}
    </Card>
  );
}

/** Cada campo del formulario de Meta por separado, con las variables sin llenar, y la vista con los ejemplos. */
function Textos({ p }: { readonly p: Plantilla }) {
  const t = useT(waMeta);
  const de = (tipo: string) => p.cuerpoMeta.components.find((c) => c.type === tipo);
  const campos: readonly (readonly [string, string | undefined])[] =
    p.categoria === "AUTHENTICATION"
      ? [
          [t("waMeta.plantillas.nombre"), p.nombre],
          [t("waMeta.plantillas.col.categoria"), t(`waMeta.plantillas.cat.${p.categoria}`)],
          [t("waMeta.plantillas.cuerpo"), t("waMeta.plantillas.autenticacion", { minutos: de("FOOTER")?.code_expiration_minutes ?? 0 })],
        ]
      : [
          [t("waMeta.plantillas.nombre"), p.nombre],
          [t("waMeta.plantillas.col.categoria"), t(`waMeta.plantillas.cat.${p.categoria}`)],
          [t("waMeta.plantillas.encabezado"), de("HEADER")?.text],
          [t("waMeta.plantillas.cuerpo"), de("BODY")?.text],
          [t("waMeta.plantillas.pie"), de("FOOTER")?.text],
          [t("waMeta.plantillas.botones"), de("BUTTONS")?.buttons?.map((b) => b.text).join(" · ")],
          [t("waMeta.plantillas.ejemplos"), p.variables.map((v, i) => `{{${i + 1}}} = ${v.ejemplo}`).join("\n")],
        ];
  return (
    <div className="flex flex-col gap-4">
      <dl className="flex flex-col gap-3 text-ui">
        {campos.map(([etiqueta, valor]) =>
          valor ? (
            <div key={etiqueta}>
              <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
              <dd className="select-text whitespace-pre-line break-words text-foreground">{valor}</dd>
            </div>
          ) : null,
        )}
      </dl>
      <div className="rounded-md border border-border bg-muted p-3 text-ui">
        <p className="mb-1 text-xs text-muted-foreground">{t("waMeta.plantillas.vista")}</p>
        <p className="whitespace-pre-line break-words">{p.vistaPrevia}</p>
      </div>
    </div>
  );
}
