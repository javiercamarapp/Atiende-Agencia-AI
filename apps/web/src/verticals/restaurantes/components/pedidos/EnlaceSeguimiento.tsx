// «Copiar enlace de seguimiento» en el detalle del pedido: crea el enlace para el cliente y lo deja en el portapapeles. Nada se manda solo. El
// código solo existe al crearlo (el servidor guarda su huella), por eso el enlace queda a la vista mientras el detalle siga abierto.
import { useEffect, useId, useState } from "react";
import { Link2 } from "lucide-react";
import { Copy } from "@atiende/ui/iconos";
import { Button, Input, notify, useConfirm, useT } from "@atiende/ui";
import { restaurantesSeguimiento } from "@atiende/ui/i18n/restaurantes/seguimiento";
import { horaEsMx } from "../../../../lib/formato-fecha.ts";
import { crearEnlaceSeguimiento, desactivarEnlacesSeguimiento, leerEnlaceSeguimiento, urlSeguimiento } from "../../lib/seguimiento-client.ts";
import type { EstadoEnlace } from "../../lib/seguimiento-client.ts";

export interface EnlaceSeguimientoProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  readonly orderId: string;
}

export function EnlaceSeguimiento({ apiBaseUrl, token, propertyId, orderId }: EnlaceSeguimientoProps) {
  const t = useT(restaurantesSeguimiento);
  const idEnlace = useId();
  const [estado, setEstado] = useState<EstadoEnlace | null>(null);
  const [enlace, setEnlace] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<"copiar" | "desactivar" | null>(null);
  const [aMano, setAMano] = useState(false);
  const { confirmar, dialogo } = useConfirm();

  useEffect(() => {
    let vivo = true;
    setEstado(null);
    setEnlace(null);
    // Si no se pudo consultar, el botón sigue: crear el enlace no depende de esta lectura.
    leerEnlaceSeguimiento(fetch, apiBaseUrl, token, propertyId, orderId)
      .then((e) => vivo && setEstado(e))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, orderId]);

  async function copiar() {
    setOcupado("copiar");
    let url = enlace;
    try {
      if (!url) {
        const r = await crearEnlaceSeguimiento(fetch, apiBaseUrl, token, propertyId, orderId);
        url = urlSeguimiento(window.location.origin, r.codigo);
        setEnlace(url);
        setEstado({ disponible: true, vigentes: r.vigentes, venceAt: r.venceAt });
      }
    } catch (err) {
      notify.error(err instanceof Error && err.message ? err.message : t("restaurantes.seguimiento.equipo.error"));
      setOcupado(null);
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setAMano(false);
      notify.success(t("restaurantes.seguimiento.equipo.copiado"));
    } catch {
      setAMano(true);
    } finally {
      setOcupado(null);
    }
  }

  async function desactivar() {
    const si = await confirmar({
      titulo: t("restaurantes.seguimiento.equipo.desactivar.titulo"),
      descripcion: t("restaurantes.seguimiento.equipo.desactivar.texto"),
      tono: "danger",
      confirmar: t("restaurantes.seguimiento.equipo.desactivar"),
    });
    if (!si) return;
    setOcupado("desactivar");
    try {
      await desactivarEnlacesSeguimiento(fetch, apiBaseUrl, token, propertyId, orderId);
      setEnlace(null);
      setAMano(false);
      setEstado({ disponible: true, vigentes: 0, venceAt: null });
      notify.success(t("restaurantes.seguimiento.equipo.desactivado"));
    } catch (err) {
      notify.error(err instanceof Error && err.message ? err.message : t("restaurantes.seguimiento.equipo.error"));
    } finally {
      setOcupado(null);
    }
  }

  const noDisponible = estado?.disponible === false;
  return (
    <section className="flex flex-col gap-3 card p-[18px]" aria-label={t("restaurantes.seguimiento.equipo.titulo")} data-testid="enlace-seguimiento">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <p className="m-0 flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <Link2 className="size-4 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
            {t("restaurantes.seguimiento.equipo.titulo")}
          </p>
          <p className="m-0 mt-0.5 text-xs text-muted-foreground">{t(noDisponible ? "restaurantes.seguimiento.equipo.noDisponible" : "restaurantes.seguimiento.equipo.explica")}</p>
        </div>
        {noDisponible ? null : (
          <Button type="button" variant="outline" className="max-[700px]:h-11 max-[700px]:w-full" loading={ocupado === "copiar"} disabled={ocupado !== null} onClick={() => void copiar()}>
            <Copy aria-hidden="true" />
            {t("restaurantes.seguimiento.equipo.copiar")}
          </Button>
        )}
      </div>
      {enlace ? (
        <div>
          <label htmlFor={idEnlace} className="sr-only">{t("restaurantes.seguimiento.equipo.enlace")}</label>
          <Input id={idEnlace} readOnly value={enlace} onFocus={(e) => e.currentTarget.select()} />
          {aMano ? <p role="status" className="m-0 mt-1 text-xs text-warning">{t("restaurantes.seguimiento.equipo.aMano")}</p> : null}
        </div>
      ) : null}
      {estado && estado.vigentes > 0 && estado.venceAt ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.seguimiento.equipo.vigentes", { count: estado.vigentes, hora: horaEsMx(estado.venceAt) })}</p>
          <Button type="button" variant="ghost" size="sm" className="text-destructive max-[700px]:h-11" loading={ocupado === "desactivar"} disabled={ocupado !== null} onClick={() => void desactivar()}>
            {t("restaurantes.seguimiento.equipo.desactivar")}
          </Button>
        </div>
      ) : null}
      {dialogo}
    </section>
  );
}
