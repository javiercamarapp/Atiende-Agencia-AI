// «Conectar mi número con Meta» (WhatsApp Embedded Signup) para una sucursal o para toda la cuenta. Admite un número que se sigue usando en el celular. Detras de configuracion: si el servidor dice que no
// esta disponible, se muestra el estado honesto «no disponible aún» con lo que falta (nombres de variables, sin valores) y nada mas.
import { useEffect, useState } from "react";
import { Button, Callout, useT } from "@atiende/ui";
import { restaurantesReglas } from "@atiende/ui/i18n/restaurantes/reglas";
import { ErrorConexionMeta, conectarEmbeddedSignup, correrEmbeddedSignup, fetchConfigEmbeddedSignup } from "../lib/whatsapp-embedded-signup.ts";
import type { ConfigEmbeddedSignup, ResultadoEmbeddedSignup } from "../lib/whatsapp-embedded-signup.ts";

export interface ConectarWhatsappMetaProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  /** `null` = el número de toda la cuenta. */
  readonly branchId: string | null;
  readonly fetchImpl?: typeof fetch;
  /** Inyectable en pruebas (abre el flujo de Meta). */
  readonly correrFlujo?: typeof correrEmbeddedSignup;
  /** Al conectar: la pantalla recarga el numero guardado. */
  readonly onConectado: (phoneNumberId: string) => void;
}

export function ConectarWhatsappMeta({ apiBaseUrl, token, propertyId, branchId, fetchImpl = fetch, correrFlujo = correrEmbeddedSignup, onConectado }: ConectarWhatsappMetaProps) {
  const t = useT(restaurantesReglas);
  const [cfg, setCfg] = useState<ConfigEmbeddedSignup | null>(null);
  const [errorCfg, setErrorCfg] = useState(false);
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultado, setResultado] = useState<ResultadoEmbeddedSignup | null>(null);

  useEffect(() => {
    let vivo = true;
    fetchConfigEmbeddedSignup(fetchImpl, apiBaseUrl, token, propertyId, branchId)
      .then((c) => vivo && setCfg(c))
      .catch(() => vivo && setErrorCfg(true));
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, branchId, fetchImpl]);

  async function conectar() {
    if (!cfg?.appId || !cfg.configId) return;
    setTrabajando(true);
    setError(null);
    try {
      const datos = await correrFlujo({ appId: cfg.appId, configId: cfg.configId, graphApiVersion: cfg.graphApiVersion });
      const r = await conectarEmbeddedSignup(fetchImpl, apiBaseUrl, token, propertyId, branchId, datos);
      setResultado(r);
      onConectado(r.phoneNumberId);
    } catch (err) {
      setError(err instanceof ErrorConexionMeta ? t(`restaurantes.reglas.es.fallo.${err.motivo}`) : err instanceof Error ? err.message : t("restaurantes.reglas.es.error"));
    } finally {
      setTrabajando(false);
    }
  }

  const clave = branchId ?? "cuenta";
  if (errorCfg) return null;
  if (!cfg) return null;
  if (cfg.numeroDeCuenta) {
    return (
      <Callout tone="neutral" data-testid={`es-numero-de-cuenta-${clave}`}>
        {t("restaurantes.reglas.whatsappNumeroDeCuenta")}
      </Callout>
    );
  }
  if (cfg.numeroPorSucursal) {
    return (
      <Callout tone="neutral" data-testid="es-numero-por-sucursal">
        {t("restaurantes.reglas.es.porSucursal")}
      </Callout>
    );
  }
  if (!cfg.disponible) {
    return (
      <Callout tone="neutral" data-testid={`es-no-disponible-${clave}`}>
        {t("restaurantes.reglas.es.noDisponible", { faltantes: cfg.faltantes.join(", ") })}
      </Callout>
    );
  }
  return (
    <div className="flex flex-col gap-2" data-testid={`es-${clave}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={() => void conectar()} disabled={trabajando} loading={trabajando}>
          {t("restaurantes.reglas.es.conectar")}
        </Button>
        <span className="text-xs text-muted-foreground">{t("restaurantes.reglas.es.ayuda")}</span>
      </div>
      {error && (
        <p role="alert" className="m-0 text-sm text-destructive">
          {error}
        </p>
      )}
      {resultado && (
        <Callout tone="success" titulo={t("restaurantes.reglas.es.conectado")}>
          <p className="m-0">{t("restaurantes.reglas.es.listo", { numero: `${resultado.numero ?? resultado.phoneNumberId}${resultado.nombreVerificado ? ` (${resultado.nombreVerificado})` : ""}` })}</p>
          {resultado.pin ? (
            <p className="m-0 mt-1">
              {t("restaurantes.reglas.es.pin")} <strong>{resultado.pin}</strong>
            </p>
          ) : (
            <p className="m-0 mt-1">{t("restaurantes.reglas.es.celular")}</p>
          )}
          {resultado.mensajes === "en_revision" && <p className="m-0 mt-1">{t("restaurantes.reglas.es.mensajes")}</p>}
        </Callout>
      )}
    </div>
  );
}
