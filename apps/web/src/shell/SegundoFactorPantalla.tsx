// Pantalla del segundo paso al entrar: pide el código de la app o uno de recuperación. La comparten el regreso de Google y del enlace, el acceso del
// repartidor y la invitación. No guarda nada: entrega la sesión a quien la montó.
import { useState } from "react";
import { Button, Callout, FormField, Input, useT } from "@atiende/ui";
import { restaurantesDosPasos } from "@atiende/ui/i18n/restaurantes/dosPasos";
import { MarcoPublico } from "../components/MarcoPublico.tsx";
import type { LoginSession } from "../lib/auth-client.ts";
import { canjearReto, leerSegundoFactor } from "../lib/segundo-factor.ts";

export interface SegundoFactorPantallaProps {
  readonly apiBaseUrl: string;
  readonly reto: string;
  readonly fetchImpl?: typeof fetch;
  readonly onSesion: (session: LoginSession) => void | Promise<void>;
  /** Volver al inicio de sesión (el reto venció o la persona se arrepintió). */
  readonly onReiniciar: () => void;
}

export function SegundoFactorPantalla({ apiBaseUrl, reto, fetchImpl, onSesion, onReiniciar }: SegundoFactorPantallaProps) {
  const t = useT(restaurantesDosPasos);
  const [codigo, setCodigo] = useState("");
  const [recuperacion, setRecuperacion] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [vencido, setVencido] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const enfocar = () => document.getElementById("entrada-codigo")?.focus();

  async function entrar() {
    if (enviando) return;
    const factor = leerSegundoFactor(codigo);
    if (!factor) {
      setError(t(recuperacion ? "restaurantes.dosPasos.entrada.recuperacionError" : "restaurantes.dosPasos.codigoError"));
      return enfocar();
    }
    setEnviando(true);
    setError(null);
    const r = await canjearReto(fetchImpl ?? fetch, apiBaseUrl, reto, factor);
    if (r.tipo === "ok") return void (await onSesion(r.session));
    setEnviando(false);
    if (r.tipo === "vencido") return setVencido(true);
    setCodigo("");
    setError(r.tipo === "incorrecto" ? t("restaurantes.dosPasos.entrada.incorrecto") : r.tipo === "bloqueado" ? t("restaurantes.dosPasos.demasiados") : r.mensaje || t("restaurantes.dosPasos.error"));
    enfocar();
  }

  if (vencido)
    return (
      <MarcoPublico titulo={t("restaurantes.dosPasos.titulo")}>
        <Callout tone="warning">{t("restaurantes.dosPasos.entrada.vencido")}</Callout>
        <Button type="button" className="max-md:h-11" onClick={onReiniciar}>
          {t("restaurantes.dosPasos.entrada.volver")}
        </Button>
      </MarcoPublico>
    );

  return (
    <MarcoPublico imagen="seguridad" titulo={t("restaurantes.dosPasos.titulo")} descripcion={t(recuperacion ? "restaurantes.dosPasos.entrada.textoRecuperacion" : "restaurantes.dosPasos.entrada.texto")}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void entrar();
        }}
      >
        {/* La clave cambia el campo entero: teclado numérico para la app, letras para el de recuperación. */}
        <FormField key={String(recuperacion)} id="entrada-codigo" label={t(recuperacion ? "restaurantes.dosPasos.entrada.recuperacion" : "restaurantes.dosPasos.codigo")} error={error ?? undefined}>
          <Input
            autoFocus
            inputMode={recuperacion ? "text" : "numeric"}
            autoComplete={recuperacion ? "off" : "one-time-code"}
            autoCapitalize="characters"
            maxLength={14}
            placeholder={recuperacion ? "ABCDE-FGHJK" : "123456"}
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            className="h-12 text-center text-lg tracking-[0.2em]"
          />
        </FormField>
        <Button type="submit" className="h-11" loading={enviando}>
          {t("restaurantes.dosPasos.entrada.entrar")}
        </Button>
      </form>
      <div className="flex flex-col items-center">
        <Button
          type="button"
          variant="ghost"
          className="max-md:h-11"
          onClick={() => {
            setRecuperacion((v) => !v);
            setCodigo("");
            setError(null);
          }}
        >
          {t(recuperacion ? "restaurantes.dosPasos.entrada.usarApp" : "restaurantes.dosPasos.entrada.usarRecuperacion")}
        </Button>
        <Button type="button" variant="ghost" className="max-md:h-11" onClick={onReiniciar}>
          {t("restaurantes.dosPasos.entrada.otraCuenta")}
        </Button>
      </div>
    </MarcoPublico>
  );
}
