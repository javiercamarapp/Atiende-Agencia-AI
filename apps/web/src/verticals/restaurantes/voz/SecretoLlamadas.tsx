// Secreto con el que el servicio de llamadas se identifica por esta sucursal. El aviso «Las llamadas de una sucursal necesitan un secreto nuevo»
// trae aquí. El servidor lo guarda como hash y lo devuelve una sola vez: por eso el diálogo no se cierra hasta confirmar que ya se guardó y el valor
// vive solo en el estado de este componente (ni almacenamiento del navegador ni registro).
import { useState } from "react";
import { KeyRound } from "lucide-react";
import { Copy } from "@atiende/ui/iconos";
import { Button, Checkbox, ConfirmDialog, FormDialogElegante, notify, useT } from "@atiende/ui";
import { restaurantesAgenteVoz } from "@atiende/ui/i18n/restaurantes/agenteVoz";
import { generarSecretoVoz, VozNoDisponibleError } from "../lib/voz-client.ts";
import type { SecretoVoz } from "../lib/voz-client.ts";

export function SecretoLlamadas({ apiBaseUrl, token, propertyId, nombreSucursal }: { readonly apiBaseUrl: string; readonly token: string; readonly propertyId: string; readonly nombreSucursal: string }) {
  const t = useT(restaurantesAgenteVoz);
  const [confirmando, setConfirmando] = useState(false);
  const [secreto, setSecreto] = useState<SecretoVoz | null>(null);

  async function generar() {
    try {
      setSecreto(await generarSecretoVoz(fetch, apiBaseUrl, token, propertyId));
    } catch (err) {
      notify.error(err instanceof VozNoDisponibleError ? t("restaurantes.agenteVoz.secreto.noDisponible") : err instanceof Error && err.message ? err.message : t("restaurantes.agenteVoz.secreto.error"));
      throw err; // el diálogo de confirmación queda abierto para reintentar
    }
  }

  return (
    <div className="card flex flex-wrap items-center gap-x-4 gap-y-3 p-[18px]" data-testid="secreto-llamadas">
      <div className="min-w-0 flex-[1_1_260px]">
        <p className="m-0 text-ui font-semibold text-foreground">{t("restaurantes.agenteVoz.secreto.titulo")}</p>
        <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.agenteVoz.secreto.nota")}</p>
      </div>
      <Button type="button" variant="outline" size="sm" className="max-md:h-11" onClick={() => setConfirmando(true)}>
        <KeyRound aria-hidden="true" />
        {t("restaurantes.agenteVoz.secreto.generar")}
      </Button>
      <ConfirmDialog
        open={confirmando}
        onOpenChange={setConfirmando}
        titulo={t("restaurantes.agenteVoz.secreto.confirmar.titulo", { sucursal: nombreSucursal })}
        descripcion={t("restaurantes.agenteVoz.secreto.confirmar.texto")}
        confirmar={t("restaurantes.agenteVoz.secreto.generar")}
        onConfirm={generar}
      />
      {secreto ? <DialogoSecreto secreto={secreto} onCerrar={() => setSecreto(null)} /> : null}
    </div>
  );
}

function DialogoSecreto({ secreto, onCerrar }: { readonly secreto: SecretoVoz; readonly onCerrar: () => void }) {
  const t = useT(restaurantesAgenteVoz);
  const [guardado, setGuardado] = useState(false);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(secreto.secreto);
      notify.success(t("restaurantes.agenteVoz.secreto.copiado"));
    } catch {
      notify.error(t("restaurantes.agenteVoz.secreto.noCopiado"));
    }
  }

  return (
    // Sin Escape ni clic fuera: el secreto no se vuelve a mostrar.
    <FormDialogElegante
      open
      onOpenChange={() => undefined}
      bloquearCierre
      icono={KeyRound}
      titulo={t("restaurantes.agenteVoz.secreto.nuevo")}
      subtitulo={t("restaurantes.agenteVoz.secreto.unaVez")}
      textoBotonGuardar={t("restaurantes.agenteVoz.secreto.listo")}
      guardarDeshabilitado={!guardado}
      onGuardar={onCerrar}
    >
      <code data-testid="secreto-valor" className="sub block select-all break-all font-mono text-ui text-foreground">
        {secreto.secreto}
      </code>
      <Button type="button" variant="outline" className="max-md:h-11" onClick={() => void copiar()}>
        <Copy aria-hidden="true" />
        {t("restaurantes.agenteVoz.secreto.copiar")}
      </Button>
      <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.agenteVoz.secreto.siguiente", { count: Math.max(1, Math.round(secreto.anteriorValidoMin)) })}</p>
      <Checkbox label={t("restaurantes.agenteVoz.secreto.guardado")} checked={guardado} onChange={() => setGuardado((v) => !v)} />
    </FormDialogElegante>
  );
}
