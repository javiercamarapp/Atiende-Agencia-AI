// Dialogo de step-up MFA: se monta UNA vez en el shell del superadmin y se registra
// como `StepUpPrompter` (ver ../lib/stepup.ts). Pide el codigo de 6 digitos de la app
// autenticadora; un acierto emite el token de step-up (5 min) y reintenta la accion.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { LockKeyhole } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { AvisoFila, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input, Label, useT } from "@atiende/ui";
import { superadminComun } from "@atiende/ui/i18n/superadmin/comun";
import { textoBoton } from "../../lib/textos-comunes.ts";
import { mensajeAviso } from "../lib/avisos.ts";
import { alHaberCifrasCerradas, registrarStepUpPrompter, solicitarStepUp, verificarMfa } from "../lib/stepup.ts";

interface Pendiente {
  readonly apiBaseUrl: string;
  readonly accessToken: string;
  readonly resolve: () => void;
  readonly reject: (err: Error) => void;
}

/** Aviso «hay cifras cerradas» con el botón que pide el código; al verificar, `onAbierto` vuelve a cargar la pantalla. */
export function AvisoCifrasCerradas({ apiBaseUrl, token, onAbierto }: { readonly apiBaseUrl: string; readonly token: string; readonly onAbierto: () => void }) {
  const t = useT(superadminComun);
  const { pathname, search } = useLocation();
  const [enRuta, setEnRuta] = useState<string | null>(null);
  const ruta = pathname + search;
  const actual = useRef(ruta);
  actual.current = ruta;
  useEffect(() => alHaberCifrasCerradas(() => setEnRuta(actual.current)), []);
  if (enRuta !== ruta) return null;
  return (
    <AvisoFila
      icono={LockKeyhole}
      accion={
        <Button
          type="button"
          size="sm"
          onClick={() =>
            void solicitarStepUp(apiBaseUrl, token).then((ok) => {
              if (!ok) return;
              setEnRuta(null);
              onAbierto();
            })
          }
        >
          {t("superadmin.comun.verificacion.escribir")}
        </Button>
      }
    >
      {t("superadmin.comun.verificacion.cifras")}
    </AvisoFila>
  );
}

export function StepUpDialog() {
  const t = useT(superadminComun);
  const [pendiente, setPendiente] = useState<Pendiente | null>(null);
  const [codigo, setCodigo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enrolar, setEnrolar] = useState(false);
  const [verificando, setVerificando] = useState(false);
  const ref = useRef<Pendiente | null>(null);
  ref.current = pendiente;

  useEffect(() => {
    registrarStepUpPrompter(
      ({ apiBaseUrl, accessToken }) =>
        new Promise<void>((resolve, reject) => {
          // Una sola verificacion a la vez: una segunda peticion cancela la anterior.
          ref.current?.reject(new Error("reemplazado"));
          setCodigo("");
          setError(null);
          setEnrolar(false);
          setPendiente({ apiBaseUrl, accessToken, resolve, reject });
        }),
    );
    return () => registrarStepUpPrompter(null);
  }, []);

  function cerrar() {
    pendiente?.reject(new Error("cancelado"));
    setPendiente(null);
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!pendiente) return;
    if (!/^\d{6}$/u.test(codigo.replace(/\s+/gu, ""))) {
      setError(mensajeAviso("codigo6"));
      return;
    }
    setVerificando(true);
    setError(null);
    try {
      const r = await verificarMfa(pendiente.apiBaseUrl, pendiente.accessToken, codigo.replace(/\s+/gu, ""));
      if (r.ok) {
        const p = pendiente;
        setPendiente(null);
        p.resolve();
        return;
      }
      if (r.code === "conflict" || r.code === "mfa_enrollment_required") setEnrolar(true);
      setError(r.message ?? mensajeAviso("codigoFalla"));
    } finally {
      setVerificando(false);
    }
  }

  return (
    <Dialog open={pendiente !== null} onOpenChange={(open) => !open && cerrar()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("superadmin.comun.verificacion.titulo")}</DialogTitle>
          <DialogDescription>{t("superadmin.comun.verificacion.ayuda")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={enviar} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="stepup-codigo">{t("superadmin.comun.verificacion.codigo")}</Label>
            <Input id="stepup-codigo" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={7} value={codigo} onChange={(e) => setCodigo(e.target.value)} placeholder="123456" />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {enrolar && (
            <p className="text-sm text-muted-foreground">
              ¿Todavía no conectas tu app de autenticación? <Link to="/superadmin/seguridad" className="underline" onClick={cerrar}>Ve a Seguridad</Link>.
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={cerrar} disabled={verificando}>
              {textoBoton.cancelar()}
            </Button>
            <Button type="submit" disabled={verificando}>
              {verificando ? "Verificando…" : "Verificar"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
