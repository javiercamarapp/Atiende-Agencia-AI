// Mensajes que agotaron sus intentos (GET /superadmin/salud/mensajes-muertos) y su reintento uno por uno, con confirmacion y codigo de verificacion.
// El servidor decide cuales se pueden reintentar (apps/api/src/salud/mensajes-muertos.ts); aqui solo se explica por que no. Sin telefono, correo ni texto.
import { useCallback, useEffect, useState } from "react";
import { Button, Callout, Card, CardContent, CardHeader, CardTitle, ConfirmDialog, DataTable, notify, useT } from "@atiende/ui";
import type { DataTableColumna } from "@atiende/ui";
import { superadminOperacion } from "@atiende/ui/i18n/superadmin/operacion";
import { fechaHoraEsMx } from "../../lib/formato-fecha.ts";
import { fetchConStepUp } from "../lib/stepup.ts";

interface Mensaje {
  readonly id: string;
  readonly organizacion: string;
  readonly canal: string;
  readonly tipo: "respuesta" | "pedido" | "acceso" | "invitacion" | "alerta" | "otro";
  readonly motivo: string | null;
  readonly creadoEn: string;
  /** Meta no respondio a tiempo: el cliente pudo haberlo recibido. */
  readonly incierto: boolean;
  readonly bloqueo: "suprimido" | "tope_plan" | "codigo_acceso" | "vencido" | null;
}

interface Lista {
  readonly disponible: boolean;
  readonly mensajes: readonly Mensaje[];
  readonly hayMas: boolean;
}

export function MensajesSinEntregar({ apiBaseUrl, token, onReintentado }: { readonly apiBaseUrl: string; readonly token: string; readonly onReintentado: () => void }) {
  const t = useT(superadminOperacion);
  const [lista, setLista] = useState<Lista | null>(null);
  const [error, setError] = useState(false);
  const [elegido, setElegido] = useState<Mensaje | null>(null);
  const base = `${apiBaseUrl.replace(/\/$/, "")}/superadmin/salud/mensajes-muertos`;

  const cargar = useCallback(async () => {
    setError(false);
    try {
      const res = await fetch(base, { headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(String(res.status));
      setLista((await res.json()) as Lista);
    } catch {
      setError(true);
    }
  }, [base, token]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function reintentar(): Promise<void> {
    if (!elegido) return;
    let res: Response;
    try {
      res = await fetchConStepUp(apiBaseUrl, token, `${base}/${elegido.id}/reintentar`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ confirmado: true }),
      });
    } catch (err) {
      notify.error(t("superadmin.operacion.muertos.fallo"));
      throw err;
    }
    if (!res.ok) {
      const cuerpo = (await res.json().catch(() => null)) as { message?: string } | null;
      notify.error(cuerpo?.message ?? t("superadmin.operacion.muertos.fallo"));
      // 404/409: el mensaje ya cambio de estado; se cierra el dialogo y se muestra la lista real.
      if (res.status !== 404 && res.status !== 409) throw new Error(String(res.status));
    } else {
      notify.success(t("superadmin.operacion.muertos.listo"));
      onReintentado();
    }
    setElegido(null);
    await cargar();
  }

  const columnas: readonly DataTableColumna<Mensaje>[] = [
    { id: "negocio", encabezado: t("superadmin.operacion.muertos.col.negocio"), principal: true, celda: (m) => <span className="font-medium text-foreground">{m.organizacion}</span> },
    { id: "tipo", encabezado: t("superadmin.operacion.muertos.col.tipo"), celda: (m) => t(`superadmin.operacion.muertos.tipo.${m.tipo}`) },
    { id: "canal", encabezado: t("superadmin.operacion.salud.col.canal"), celda: (m) => (m.canal === "email" ? t("superadmin.operacion.canal.correo") : "WhatsApp") },
    { id: "fecha", encabezado: t("superadmin.operacion.muertos.col.fecha"), celda: (m) => fechaHoraEsMx(m.creadoEn) },
    { id: "motivo", encabezado: t("superadmin.operacion.muertos.col.motivo"), celda: (m) => <span className="line-clamp-2 max-w-[320px] text-xs text-muted-foreground" title={m.motivo ?? undefined}>{m.incierto ? t("superadmin.operacion.muertos.incierto") : (m.motivo ?? "—")}</span> },
    {
      id: "accion",
      encabezado: t("superadmin.operacion.muertos.col.accion"),
      alinear: "right",
      celda: (m) =>
        m.bloqueo ? (
          <span className="text-xs text-muted-foreground">{t(`superadmin.operacion.muertos.bloqueo.${m.bloqueo}`)}</span>
        ) : (
          <Button type="button" size="sm" variant="outline" onClick={() => setElegido(m)}>
            {t("superadmin.operacion.muertos.reintentar")}
          </Button>
        ),
    },
  ];

  return (
    <Card id="salud-sin-entregar" className="scroll-mt-24">
      <CardHeader>
        <CardTitle>{t("superadmin.operacion.salud.kpi.muertos")}</CardTitle>
      </CardHeader>
      <CardContent>
        {lista && !lista.disponible ? (
          <Callout tone="info">{t("superadmin.operacion.muertos.noDisponible")}</Callout>
        ) : (
          <DataTable
            etiqueta={t("superadmin.operacion.salud.kpi.muertos")}
            columnas={columnas}
            filas={lista?.mensajes ?? []}
            obtenerId={(m) => m.id}
            estado={error ? "error" : lista ? undefined : "loading"}
            error={{ mensaje: t("superadmin.operacion.muertos.errorCarga"), onReintentar: () => void cargar() }}
            vacio={{ mensaje: t("superadmin.operacion.muertos.vacio") }}
          />
        )}
        {lista?.hayMas && <p className="mt-3 text-xs text-muted-foreground">{t("superadmin.operacion.muertos.hayMas")}</p>}
      </CardContent>
      <ConfirmDialog
        open={elegido !== null}
        onOpenChange={(abierto) => !abierto && setElegido(null)}
        titulo={t("superadmin.operacion.muertos.dlg.titulo")}
        descripcion={elegido ? t(elegido.incierto ? "superadmin.operacion.muertos.dlg.incierto" : "superadmin.operacion.muertos.dlg.texto", { negocio: elegido.organizacion }) : undefined}
        confirmar={t("superadmin.operacion.muertos.reintentar")}
        onConfirm={reintentar}
      />
    </Card>
  );
}
