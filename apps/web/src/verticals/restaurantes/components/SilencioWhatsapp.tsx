// Avisos → «WhatsApp en silencio»: cuándo avisar al dueño que dejaron de llegar mensajes. Backend: GET/PUT .../admin/alertas-duenio (owner/admin; los
// límites son los del servidor, que re-valida y exige alcance a toda la organización).
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Callout, Card, CardContent, EstadoCargando, EstadoError, FormField, Input, Switch, useT } from "@atiende/ui";
import { restaurantesAvisos } from "@atiende/ui/i18n/restaurantes/avisos";
import { fetchSilencioWhatsapp, guardarSilencioWhatsapp } from "../lib/avisos-client.ts";
import type { SilencioWhatsappWire } from "../lib/avisos-client.ts";

const mensaje = (err: unknown, porDefecto: string): string => (err instanceof Error && err.message ? err.message : porDefecto);

export interface SeccionConGuardar {
  readonly sucio: boolean;
  /** Dice si lo escrito se puede guardar; si no, marca el campo. */
  readonly validar: () => boolean;
  /** Guarda y lanza el error del servidor: la página tiene un solo «Guardar» y ahí se dice. */
  readonly guardar: () => Promise<void>;
  readonly descartar: () => void;
  readonly nodo: ReactNode;
}

export function useSilencioWhatsapp({ apiBaseUrl, token, propertyId, permitido = true }: { readonly apiBaseUrl: string; readonly token: string; readonly propertyId: string; readonly permitido?: boolean }): SeccionConGuardar {
  const t = useT(restaurantesAvisos);
  const [datos, setDatos] = useState<SilencioWhatsappWire | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [activo, setActivo] = useState(true);
  const [ventana, setVentana] = useState("");
  const [historico, setHistorico] = useState("");
  const [errores, setErrores] = useState<{ readonly ventana?: string; readonly historico?: string }>({});
  const [ocupado, setOcupado] = useState(false);

  function pintar(d: SilencioWhatsappWire): void {
    setDatos(d);
    setActivo(d.silencioActivo);
    setVentana(String(d.silencioVentanaMin));
    setHistorico(String(d.silencioHistoricoMin));
  }

  useEffect(() => {
    if (!permitido) return;
    let vivo = true;
    setErrorCarga(null);
    fetchSilencioWhatsapp(fetch, apiBaseUrl, token, propertyId).then(
      (d) => vivo && pintar(d),
      (err: unknown) => vivo && setErrorCarga(mensaje(err, t("restaurantes.avisos.silencio.errorCargar"))),
    );
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, version, permitido]);

  const sucio = datos !== null && (activo !== datos.silencioActivo || ventana !== String(datos.silencioVentanaMin) || historico !== String(datos.silencioHistoricoMin));

  const v = /^\d+$/.test(ventana.trim()) ? Number(ventana) : Number.NaN;
  const h = /^\d+(\.\d+)?$/.test(historico.trim()) ? Number(historico) : Number.NaN;

  function validar(): boolean {
    const malos = {
      ...(v >= 15 && v <= 360 ? {} : { ventana: t("restaurantes.avisos.silencio.errorVentana") }),
      ...(h >= 1 && h <= 1000 ? {} : { historico: t("restaurantes.avisos.silencio.errorHistorico") }),
    };
    setErrores(malos);
    return Object.keys(malos).length === 0;
  }

  async function guardar(): Promise<void> {
    setOcupado(true);
    try {
      pintar(await guardarSilencioWhatsapp(fetch, apiBaseUrl, token, propertyId, { silencioActivo: activo, silencioVentanaMin: v, silencioHistoricoMin: h }));
    } catch (err) {
      throw new Error(mensaje(err, t("restaurantes.avisos.silencio.errorGuardar")));
    } finally {
      setOcupado(false);
    }
  }

  function descartar(): void {
    if (datos) pintar(datos);
    setErrores({});
  }

  const nodo = (
    <section className="flex flex-col gap-2" aria-label={t("restaurantes.avisos.silencio.titulo")}>
      <h2 className="sec-t">{t("restaurantes.avisos.silencio.titulo")}</h2>
      <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.avisos.silencio.intro")}</p>
      {errorCarga && <EstadoError mensaje={errorCarga} onReintentar={() => setVersion((n) => n + 1)} compacto />}
      {!datos && !errorCarga && <EstadoCargando lineas={2} />}
      {datos && !datos.disponible && <Callout tone="info">{t("restaurantes.avisos.silencio.noDisponible")}</Callout>}
      {datos?.disponible && (
        <Card>
          <CardContent>
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-4">
                <p className="li-t m-0">{t("restaurantes.avisos.silencio.activo")}</p>
                <Switch aria-label={t("restaurantes.avisos.silencio.activo")} checked={activo} disabled={ocupado} onCheckedChange={setActivo} />
              </div>
              <div className="grid items-start gap-3 sm:grid-cols-2">
                <FormField label={t("restaurantes.avisos.silencio.ventana")} hint={t("restaurantes.avisos.silencio.ventanaAyuda")} error={errores.ventana}>
                  <Input type="number" inputMode="numeric" min={15} max={360} step={1} value={ventana} disabled={!activo || ocupado} onChange={(e) => setVentana(e.target.value)} />
                </FormField>
                <FormField label={t("restaurantes.avisos.silencio.historico")} hint={t("restaurantes.avisos.silencio.historicoAyuda")} error={errores.historico}>
                  <Input type="number" inputMode="numeric" min={1} max={1000} step={1} value={historico} disabled={!activo || ocupado} onChange={(e) => setHistorico(e.target.value)} />
                </FormField>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </section>
  );
  return { sucio, validar, guardar, descartar, nodo };
}
