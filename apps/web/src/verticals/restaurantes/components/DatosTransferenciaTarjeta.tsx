// Configuración → «Datos para transferencia»: el texto que el agente de WhatsApp envía cuando el cliente pide pagar por transferencia.
// Backend real: GET/PUT .../admin/whatsapp/datos-transferencia. Solo el dueño edita (el servidor re-valida); los demás lo ven en lectura.
import { useEffect, useState } from "react";
import { Landmark } from "lucide-react";
import { Button, Callout, EstadoCargando, EstadoError, FormField, NativeSelect, Plegado, Textarea, useConfirm, useT } from "@atiende/ui";
import { restaurantesComun } from "@atiende/ui/i18n/restaurantes/comun";
import { restaurantesConfiguracion } from "@atiende/ui/i18n/restaurantes/configuracion";
import { DATOS_TRANSFERENCIA_MAX, fetchDatosTransferencia, guardarDatosTransferencia } from "../lib/config-client.ts";
import type { AlcanceTransferencia, DatosTransferencia } from "../lib/config-client.ts";

export interface DatosTransferenciaTarjetaProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  /** Solo cosmético: el servidor solo acepta al dueño. */
  readonly puedeEditar: boolean;
}

export function DatosTransferenciaTarjeta({ apiBaseUrl, token, propertyId, puedeEditar }: DatosTransferenciaTarjetaProps) {
  const t = useT(restaurantesConfiguracion, restaurantesComun);
  const [datos, setDatos] = useState<DatosTransferencia | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [alcance, setAlcance] = useState<AlcanceTransferencia>("cuenta");
  const [texto, setTexto] = useState("");
  const [ocupado, setOcupado] = useState<"guardar" | "quitar" | null>(null);
  const [aviso, setAviso] = useState<{ readonly tono: "ok" | "error"; readonly texto: string } | null>(null);
  const [version, setVersion] = useState(0);
  const { confirmar, dialogo } = useConfirm();

  useEffect(() => {
    let vivo = true;
    setDatos(null);
    setErrorCarga(null);
    setAviso(null);
    fetchDatosTransferencia(fetch, apiBaseUrl, token, propertyId)
      .then((d) => {
        if (vivo) setDatos(d);
      })
      .catch((err: unknown) => {
        if (vivo) setErrorCarga(err instanceof Error ? err.message : t("restaurantes.configuracion.transferencia.error.cargar"));
      });
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, version]);

  // Al cargar o cambiar de alcance se muestra lo guardado para ese alcance.
  useEffect(() => {
    setTexto(datos?.[alcance].texto ?? "");
  }, [datos, alcance]);

  const guardado = datos?.[alcance].texto ?? null;
  const sucio = texto.trim() !== (guardado ?? "");

  async function cambiarAlcance(nuevo: AlcanceTransferencia) {
    if (
      sucio &&
      !(await confirmar({
        titulo: t("restaurantes.sinGuardar.titulo"),
        descripcion: t("restaurantes.sinGuardar.texto"),
        tono: "danger",
        confirmar: t("restaurantes.sinGuardar.descartar"),
        cancelar: t("restaurantes.volver"),
      }))
    )
      return;
    setAlcance(nuevo);
    setAviso(null);
  }

  async function enviar(accion: "guardar" | "quitar") {
    setOcupado(accion);
    setAviso(null);
    try {
      setDatos(await guardarDatosTransferencia(fetch, apiBaseUrl, token, propertyId, alcance, accion === "quitar" ? null : texto.trim()));
      setAviso({ tono: "ok", texto: t(accion === "quitar" ? "restaurantes.configuracion.transferencia.quitados" : "restaurantes.configuracion.transferencia.guardados") });
    } catch (err) {
      setAviso({ tono: "error", texto: err instanceof Error ? err.message : t("restaurantes.configuracion.transferencia.error.guardar") });
    } finally {
      setOcupado(null);
    }
  }

  async function quitar() {
    const ok = await confirmar({
      titulo: t("restaurantes.configuracion.transferencia.quitar.titulo"),
      descripcion: t(alcance === "cuenta" ? "restaurantes.configuracion.transferencia.quitar.cuenta" : "restaurantes.configuracion.transferencia.quitar.sucursal"),
      tono: "danger",
      confirmar: t("restaurantes.configuracion.transferencia.quitar.confirmar"),
    });
    if (ok) await enviar("quitar");
  }

  const vacio = alcance === "sucursal" && datos?.cuenta.configurado ? "restaurantes.configuracion.transferencia.vacio.usaCuenta" : "restaurantes.configuracion.transferencia.vacio";

  return (
    <Plegado
      titulo={t("restaurantes.configuracion.transferencia.titulo")}
      icono={Landmark}
      abierto={errorCarga !== null}
      {...(errorCarga
        ? { falta: t("restaurantes.configuracion.noSeCargo") }
        : datos?.disponible && !datos.cuenta.configurado && !datos.sucursal.configurado
          ? { falta: t("restaurantes.configuracion.transferencia.falta") }
          : { valor: !datos ? "" : !datos.disponible ? t("restaurantes.configuracion.noActivo") : t(datos.sucursal.configurado ? "restaurantes.configuracion.transferencia.soloEsta" : "restaurantes.configuracion.transferencia.todas") })}
    >
      <p className="m-0 mb-3 text-xs text-muted-foreground">{t("restaurantes.configuracion.transferencia.descripcion")}</p>
      <div className="flex flex-col gap-3" data-testid="datos-transferencia">
        {errorCarga && <EstadoError mensaje={errorCarga} onReintentar={() => setVersion((n) => n + 1)} compacto />}
        {!datos && !errorCarga && <EstadoCargando etiqueta={t("restaurantes.configuracion.cargando")} />}
        {datos && !datos.disponible && <Callout tone="info">{t("restaurantes.configuracion.transferencia.noDisponible")}</Callout>}
        {datos?.disponible && (
          <>
            <div className="grid items-start gap-3 sm:grid-cols-2">
              <FormField label={t("restaurantes.configuracion.transferencia.alcance")} {...(guardado === null ? { hint: t(vacio) } : {})}>
                <NativeSelect
                  value={alcance}
                  disabled={ocupado !== null}
                  onChange={(e) => void cambiarAlcance(e.target.value as AlcanceTransferencia)}
                >
                  <option value="cuenta">{t("restaurantes.configuracion.transferencia.todas")}</option>
                  <option value="sucursal">{t("restaurantes.configuracion.transferencia.soloEsta")}</option>
                </NativeSelect>
              </FormField>
              <FormField label={t("restaurantes.configuracion.transferencia.texto")} hint={`${texto.length}/${DATOS_TRANSFERENCIA_MAX}`}>
                <Textarea
                  rows={4}
                  value={texto}
                  maxLength={DATOS_TRANSFERENCIA_MAX}
                  readOnly={!puedeEditar}
                  placeholder={puedeEditar ? t("restaurantes.configuracion.transferencia.ejemplo") : ""}
                  onChange={(e) => {
                    setTexto(e.target.value);
                    setAviso(null);
                  }}
                />
              </FormField>
            </div>
            {aviso && (
              <p role={aviso.tono === "error" ? "alert" : "status"} className={`m-0 text-sm ${aviso.tono === "error" ? "text-destructive" : "text-foreground"}`}>
                {aviso.texto}
              </p>
            )}
            {puedeEditar ? (
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={ocupado !== null || !sucio || texto.trim() === ""} loading={ocupado === "guardar"} onClick={() => void enviar("guardar")}>
                  {t("restaurantes.configuracion.guardar")}
                </Button>
                {guardado !== null && (
                  <Button type="button" variant="danger" disabled={ocupado !== null} loading={ocupado === "quitar"} onClick={() => void quitar()}>
                    {t("restaurantes.configuracion.transferencia.quitar.confirmar")}
                  </Button>
                )}
              </div>
            ) : (
              <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.configuracion.transferencia.soloDueno")}</p>
            )}
          </>
        )}
        {dialogo}
      </div>
    </Plegado>
  );
}
