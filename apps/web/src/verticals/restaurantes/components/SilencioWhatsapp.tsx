// Avisos → «WhatsApp en silencio»: cuándo avisar al dueño que dejaron de llegar mensajes. Backend: GET/PUT .../admin/alertas-duenio (owner/admin; los
// límites son los del servidor, que re-valida y exige alcance a toda la organización).
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Button, Callout, Card, CardContent, EstadoCargando, EstadoError, FormField, Input, Switch, useT } from "@atiende/ui";
import { restaurantesAvisos } from "@atiende/ui/i18n/restaurantes/avisos";
import { fetchSilencioWhatsapp, guardarSilencioWhatsapp } from "../lib/avisos-client.ts";
import type { SilencioWhatsappWire } from "../lib/avisos-client.ts";

const mensaje = (err: unknown, porDefecto: string): string => (err instanceof Error && err.message ? err.message : porDefecto);

export function SilencioWhatsapp({ apiBaseUrl, token, propertyId }: { readonly apiBaseUrl: string; readonly token: string; readonly propertyId: string }) {
  const t = useT(restaurantesAvisos);
  const [datos, setDatos] = useState<SilencioWhatsappWire | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [activo, setActivo] = useState(true);
  const [ventana, setVentana] = useState("");
  const [historico, setHistorico] = useState("");
  const [errores, setErrores] = useState<{ readonly ventana?: string; readonly historico?: string }>({});
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<{ readonly mal: boolean; readonly texto: string } | null>(null);

  function pintar(d: SilencioWhatsappWire): void {
    setDatos(d);
    setActivo(d.silencioActivo);
    setVentana(String(d.silencioVentanaMin));
    setHistorico(String(d.silencioHistoricoMin));
  }

  useEffect(() => {
    let vivo = true;
    setErrorCarga(null);
    fetchSilencioWhatsapp(fetch, apiBaseUrl, token, propertyId).then(
      (d) => vivo && pintar(d),
      (err: unknown) => vivo && setErrorCarga(mensaje(err, t("restaurantes.avisos.silencio.errorCargar"))),
    );
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, token, propertyId, version]);

  const sucio = datos !== null && (activo !== datos.silencioActivo || ventana !== String(datos.silencioVentanaMin) || historico !== String(datos.silencioHistoricoMin));

  async function guardar(e: FormEvent): Promise<void> {
    e.preventDefault();
    const v = /^\d+$/.test(ventana.trim()) ? Number(ventana) : Number.NaN;
    const h = /^\d+(\.\d+)?$/.test(historico.trim()) ? Number(historico) : Number.NaN;
    const malos = {
      ...(v >= 15 && v <= 360 ? {} : { ventana: t("restaurantes.avisos.silencio.errorVentana") }),
      ...(h >= 1 && h <= 1000 ? {} : { historico: t("restaurantes.avisos.silencio.errorHistorico") }),
    };
    setErrores(malos);
    setAviso(null);
    if (Object.keys(malos).length > 0) return;
    setOcupado(true);
    try {
      pintar(await guardarSilencioWhatsapp(fetch, apiBaseUrl, token, propertyId, { silencioActivo: activo, silencioVentanaMin: v, silencioHistoricoMin: h }));
      setAviso({ mal: false, texto: t("restaurantes.avisos.silencio.ok") });
    } catch (err) {
      setAviso({ mal: true, texto: mensaje(err, t("restaurantes.avisos.silencio.errorGuardar")) });
    } finally {
      setOcupado(false);
    }
  }

  return (
    <section className="flex flex-col gap-2" aria-label={t("restaurantes.avisos.silencio.titulo")}>
      <h2 className="sec-t">{t("restaurantes.avisos.silencio.titulo")}</h2>
      <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.avisos.silencio.intro")}</p>
      {errorCarga && <EstadoError mensaje={errorCarga} onReintentar={() => setVersion((n) => n + 1)} compacto />}
      {!datos && !errorCarga && <EstadoCargando lineas={2} />}
      {datos && !datos.disponible && <Callout tone="info">{t("restaurantes.avisos.silencio.noDisponible")}</Callout>}
      {datos?.disponible && (
        <Card>
          <CardContent>
            <form className="flex flex-col gap-3" noValidate onSubmit={(e) => void guardar(e)}>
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
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" loading={ocupado} disabled={!sucio || ocupado}>
                  {t("restaurantes.avisos.guardar")}
                </Button>
                {aviso && (
                  <p role={aviso.mal ? "alert" : "status"} className={`m-0 text-sm ${aviso.mal ? "text-destructive" : "text-foreground"}`}>
                    {aviso.texto}
                  </p>
                )}
              </div>
            </form>
          </CardContent>
        </Card>
      )}
    </section>
  );
}
