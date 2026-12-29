// Verificación en dos pasos de la propia cuenta (voluntaria): activar con QR o clave, códigos de recuperación (se ven una sola vez), generar nuevos y
// quitarla. El servidor manda en todo (secreto cifrado, bloqueo por intentos, códigos de un solo uso). El QR se dibuja aquí: el secreto no sale.
// Con el factor activo, el servidor lo pide en cada inicio de sesión (`sesionOReto`, apps/api/src/routes/auth.ts). Las sesiones ya abiertas siguen: al
// activarlo se ofrece cerrarlas con el mecanismo de siempre (/auth/sessions/cerrar-todas).
import { LogosServicio } from "../../components/LogoServicio.tsx";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { KeyRound } from "lucide-react";
import { Copy, Download, ShieldCheck } from "@atiende/ui/iconos";
import { Button, Card, Checkbox, EstadoCargando, EstadoError, FormDialogElegante, FormField, ImagenPase, Input, Plegado, StatusBadge, notify, useConfirm, useT } from "@atiende/ui";
import { restaurantesDosPasos } from "@atiende/ui/i18n/restaurantes/dosPasos";
import { useMediaQuery } from "../../lib/use-media-query.ts";
import { leerSegundoFactor } from "../../lib/segundo-factor.ts";
import { trazoQr } from "../../lib/qr.ts";
import { fechaHoraEsMx } from "../../lib/formato-fecha.ts";
import { DemasiadosIntentosError, clienteCuenta, solicitarRestablecerContrasena } from "./cuenta-client.ts";
import type { CuentaEstado, DosPasosEstado } from "./cuenta-client.ts";
import type { CuentaCardProps } from "./SeguridadCuenta.tsx";

type Dialogo =
  | { readonly tipo: "verificar" }
  | { readonly tipo: "alta"; readonly secret: string; readonly otpauthUrl: string }
  | { readonly tipo: "codigos"; readonly codigos: readonly string[]; readonly alta: boolean }
  | { readonly tipo: "nuevos" }
  | { readonly tipo: "quitar" };

export function DosPasosCard({ apiBaseUrl, token, vertical, estado: cuentaEstado, onAviso, onError, onCambio }: CuentaCardProps & { readonly estado: CuentaEstado; readonly onCambio?: () => Promise<void> }) {
  const t = useT(restaurantesDosPasos);
  const cuenta = useMemo(() => clienteCuenta(vertical), [vertical]);
  const [estado, setEstado] = useState<DosPasosEstado | "error" | null>(null);
  const [dialogo, setDialogo] = useState<Dialogo | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { confirmar, dialogo: confirmacion } = useConfirm();

  const cargar = useCallback(async () => {
    try {
      setEstado(await cuenta.fetchDosPasos(fetch, apiBaseUrl, token));
    } catch {
      setEstado("error");
    }
  }, [cuenta, apiBaseUrl, token]);
  useEffect(() => {
    void cargar();
  }, [cargar]);

  /** Corre una escritura y pinta su error donde está la persona: en el diálogo abierto o, sin diálogo, en la página. */
  async function correr(fn: () => Promise<void>) {
    if (ocupado) return;
    setOcupado(true);
    setError(null);
    onError(null);
    onAviso(null);
    try {
      await fn();
    } catch (err) {
      const texto = err instanceof DemasiadosIntentosError ? t("restaurantes.dosPasos.demasiados") : err instanceof Error && err.message ? err.message : t("restaurantes.dosPasos.error");
      if (dialogo) setError(texto);
      else onError(texto);
    } finally {
      setOcupado(false);
    }
  }
  const abrir = (d: Dialogo) => {
    setError(null);
    setDialogo(d);
  };
  const cerrar = () => {
    setError(null);
    setDialogo(null);
  };

  /** Recién activada: las sesiones que ya estaban abiertas no pasan por el código; se ofrece cerrarlas. */
  async function alGuardarCodigos(alta: boolean) {
    cerrar();
    if (!alta) return;
    const ok = await confirmar({ titulo: t("restaurantes.dosPasos.otras.titulo"), descripcion: t("restaurantes.dosPasos.otras.texto"), confirmar: t("restaurantes.dosPasos.otras.cerrar"), cancelar: t("restaurantes.dosPasos.otras.dejar") });
    if (!ok) return;
    await correr(async () => {
      await cuenta.cerrarOtrasSesiones(fetch, apiBaseUrl, token);
      notify.success(t("restaurantes.dosPasos.otras.listo"));
      await onCambio?.();
    });
  }

  const alVerificar = (password: string) => void correr(async () => abrir({ tipo: "alta", ...(await cuenta.iniciarDosPasos(fetch, apiBaseUrl, token, password)) }));
  const alCrearContrasena = () =>
    void correr(async () => {
      await solicitarRestablecerContrasena(fetch, apiBaseUrl, cuentaEstado.email, vertical);
      onAviso(t("restaurantes.dosPasos.enlaceEnviado", { correo: cuentaEstado.email }));
    });

  let cuerpo: ReactNode;
  if (estado === null) cuerpo = <EstadoCargando lineas={2} />;
  else if (estado === "error") cuerpo = <EstadoError compacto mensaje={t("restaurantes.dosPasos.errorLeer")} onReintentar={() => void cargar()} />;
  else if (!estado.available) cuerpo = <p className="text-xs text-muted-foreground">{t("restaurantes.dosPasos.noDisponible")}</p>;
  else {
    // Quitarla pide la contraseña: sin ella la persona quedaría atrapada, así que primero se crea.
    const faltaContrasena = !estado.enabled && cuentaEstado.available && !cuentaEstado.hasPassword;
    const bloqueada = estado.lockedUntil !== null && Date.parse(estado.lockedUntil) > Date.now() ? estado.lockedUntil : null;
    cuerpo = (
      <>
        <p className="text-xs text-muted-foreground">{t("restaurantes.dosPasos.alcance")}</p>
        {estado.enabled && <p className="text-xs text-foreground">{t("restaurantes.dosPasos.quedan", { count: estado.backupCodesRemaining, n: estado.backupCodesRemaining })}</p>}
        {bloqueada && <p className="text-xs text-warning">{t("restaurantes.dosPasos.bloqueada", { fecha: fechaHoraEsMx(bloqueada) })}</p>}
        {faltaContrasena && <p className="text-xs text-foreground">{t("restaurantes.dosPasos.sinContrasena")}</p>}
        <div className="flex flex-wrap gap-2">
          {estado.enabled ? (
            <>
              <Button size="xs" variant="outline" className="max-md:h-11" onClick={() => abrir({ tipo: "nuevos" })}>
                {t("restaurantes.dosPasos.nuevosCodigos")}
              </Button>
              <Button size="xs" variant="ghost" className="max-md:h-11" onClick={() => abrir({ tipo: "quitar" })}>
                {t("restaurantes.dosPasos.quitar")}
              </Button>
            </>
          ) : faltaContrasena ? (
            <Button size="xs" variant="outline" className="max-md:h-11" loading={ocupado} onClick={alCrearContrasena}>
              {t("restaurantes.dosPasos.crearContrasena")}
            </Button>
          ) : (
            <Button onClick={() => abrir({ tipo: "verificar" })}>
              {t("restaurantes.dosPasos.activar")}
            </Button>
          )}
        </div>
      </>
    );
  }

  return (
    <Card className="p-[18px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="sec-t">{t("restaurantes.dosPasos.titulo")}</h2>
        {estado !== null && estado !== "error" && estado.available && <StatusBadge tone={estado.enabled ? "success" : "neutral"}>{t(estado.enabled ? "restaurantes.dosPasos.activa" : "restaurantes.dosPasos.inactiva")}</StatusBadge>}
      </div>
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="mt-1 text-xs text-muted-foreground">{t("restaurantes.dosPasos.texto")}</p>
          <div className="mt-2">
            <LogosServicio nombres={["Google Authenticator", "Microsoft Authenticator", "1Password"]} />
          </div>
          <div className="mt-2.5 flex flex-col gap-2.5">{cuerpo}</div>
        </div>
        {estado !== null && estado !== "error" && estado.available ? <ImagenPase nombre={estado.enabled ? "seguridad" : "candado-abierto"} tamano={96} className="max-[480px]:hidden" /> : null}
      </div>

      {dialogo?.tipo === "verificar" && <DialogoVerificar ocupado={ocupado} error={error} onCerrar={cerrar} onConfirmar={alVerificar} />}
      {dialogo?.tipo === "alta" && (
        <DialogoAlta
          {...dialogo}
          ocupado={ocupado}
          error={error}
          onCerrar={cerrar}
          onConfirmar={(codigo) =>
            void correr(async () => {
              const codigos = await cuenta.confirmarDosPasos(fetch, apiBaseUrl, token, codigo);
              abrir({ tipo: "codigos", codigos, alta: true });
              await cargar();
            })
          }
        />
      )}
      {dialogo?.tipo === "codigos" && <DialogoCodigos codigos={dialogo.codigos} onCerrar={() => void alGuardarCodigos(dialogo.alta)} />}
      {confirmacion}
      {(dialogo?.tipo === "nuevos" || dialogo?.tipo === "quitar") && (
        <DialogoConfirmar
          key={dialogo.tipo}
          tipo={dialogo.tipo}
          ocupado={ocupado}
          error={error}
          onCerrar={cerrar}
          onConfirmar={(factor, password) =>
            void correr(async () => {
              if (dialogo.tipo === "quitar") {
                await cuenta.quitarDosPasos(fetch, apiBaseUrl, token, password, factor);
                cerrar();
                notify.success(t("restaurantes.dosPasos.quitada"));
              } else abrir({ tipo: "codigos", codigos: await cuenta.renovarCodigos(fetch, apiBaseUrl, token, factor), alta: false });
              await cargar();
            })
          }
        />
      )}
    </Card>
  );
}

/** Un solo campo ancho y con aire entre cifras: acepta pegar el código con espacios. */
const CAMPO_CODIGO = "h-12 text-center text-lg tracking-[0.3em]";

interface PropsDialogo {
  readonly ocupado: boolean;
  readonly error: string | null;
  readonly onCerrar: () => void;
}

/** Antes del alta: el servidor pide la contraseña actual (una sesión abierta no basta para decidir quién vuelve a entrar). */
function DialogoVerificar({ ocupado, error, onCerrar, onConfirmar }: PropsDialogo & { readonly onConfirmar: (password: string) => void }) {
  const t = useT(restaurantesDosPasos);
  const [password, setPassword] = useState("");
  const [falta, setFalta] = useState(false);
  return (
    <FormDialogElegante
      open
      onOpenChange={onCerrar}
      icono={KeyRound}
      titulo={t("restaurantes.dosPasos.verificar.titulo")}
      subtitulo={t("restaurantes.dosPasos.verificar.subtitulo")}
      bloquearCierre={ocupado}
      guardando={ocupado}
      textoBotonGuardar={t("restaurantes.dosPasos.verificar.confirmar")}
      onGuardar={() => {
        setFalta(password === "");
        if (password === "") document.getElementById("dos-pasos-verificar")?.focus();
        else onConfirmar(password);
      }}
    >
      <FormField label={t("restaurantes.dosPasos.contrasena")} id="dos-pasos-verificar" error={falta ? t("restaurantes.dosPasos.contrasenaError") : (error ?? undefined)}>
        <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </FormField>
    </FormDialogElegante>
  );
}

function DialogoAlta({ secret, otpauthUrl, ocupado, error, onCerrar, onConfirmar }: PropsDialogo & { readonly secret: string; readonly otpauthUrl: string; readonly onConfirmar: (codigo: string) => void }) {
  const t = useT(restaurantesDosPasos);
  const [codigo, setCodigo] = useState("");
  const [invalido, setInvalido] = useState(false);
  const qr = useMemo(() => trazoQr(otpauthUrl), [otpauthUrl]);
  // En grupos de 4 se teclea sin perderse; las apps ignoran los espacios.
  const clave = secret.match(/.{1,4}/gu)?.join(" ") ?? secret;

  const enTelefono = useMediaQuery("(max-width: 767px)");
  const dibujoQr = (
    <svg role="img" aria-label={t("restaurantes.dosPasos.alta.qr")} viewBox={`0 0 ${qr.lado} ${qr.lado}`} shapeRendering="crispEdges" className="mx-auto size-44 rounded-lg bg-white">
      <path d={qr.d} fill="#000" />
    </svg>
  );

  async function copiar() {
    try {
      await navigator.clipboard.writeText(secret);
      notify.success(t("restaurantes.dosPasos.alta.claveCopiada"));
    } catch {
      notify.error(t("restaurantes.dosPasos.codigos.noCopiado"));
    }
  }

  return (
    <FormDialogElegante
      open
      onOpenChange={onCerrar}
      icono={ShieldCheck}
      titulo={t("restaurantes.dosPasos.alta.titulo")}
      subtitulo={t(enTelefono ? "restaurantes.dosPasos.alta.subtituloTelefono" : "restaurantes.dosPasos.alta.subtitulo")}
      bloquearCierre={ocupado}
      guardando={ocupado}
      textoBotonGuardar={t("restaurantes.dosPasos.alta.confirmar")}
      onGuardar={() => {
        const limpio = codigo.replace(/\s+/gu, "");
        const mal = !/^\d{6}$/u.test(limpio);
        setInvalido(mal);
        if (mal) document.getElementById("dos-pasos-codigo")?.focus();
        else onConfirmar(limpio);
      }}
    >
      {/* En el teléfono nadie escanea su propia pantalla: se abre la app y el QR queda para otro dispositivo. */}
      {enTelefono ? (
        <>
          <Button asChild className="h-11 w-full">
            <a href={otpauthUrl}>{t("restaurantes.dosPasos.alta.abrir")}</a>
          </Button>
          <Plegado titulo={t("restaurantes.dosPasos.alta.otroDispositivo")}>{dibujoQr}</Plegado>
        </>
      ) : (
        dibujoQr
      )}
      <div>
        <p className="mb-1 text-xs text-muted-foreground">{t("restaurantes.dosPasos.alta.clave")}</p>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 select-all break-words font-mono text-ui text-foreground">{clave}</code>
          <Button type="button" variant="ghost" size="icon-sm" className="max-md:size-11" aria-label={t("restaurantes.dosPasos.alta.copiarClave")} onClick={() => void copiar()}>
            <Copy aria-hidden="true" />
          </Button>
        </div>
      </div>
      <FormField label={t("restaurantes.dosPasos.codigo")} id="dos-pasos-codigo" error={invalido ? t("restaurantes.dosPasos.codigoError") : (error ?? undefined)}>
        <Input inputMode="numeric" autoComplete="one-time-code" maxLength={14} placeholder="123456" value={codigo} onChange={(e) => setCodigo(e.target.value)} className={CAMPO_CODIGO} />
      </FormField>
    </FormDialogElegante>
  );
}

function DialogoCodigos({ codigos, onCerrar }: { readonly codigos: readonly string[]; readonly onCerrar: () => void }) {
  const t = useT(restaurantesDosPasos);
  const [guardados, setGuardados] = useState(false);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(codigos.join("\n"));
      notify.success(t("restaurantes.dosPasos.codigos.copiados"));
    } catch {
      notify.error(t("restaurantes.dosPasos.codigos.noCopiado"));
    }
  }
  function descargar() {
    const url = URL.createObjectURL(new Blob([`${t("restaurantes.dosPasos.codigos.archivo")}\n\n${codigos.join("\n")}\n`], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "atiende-codigos-de-recuperacion.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    // No se cierra con Escape ni clic fuera: estos códigos no se vuelven a mostrar.
    <FormDialogElegante open onOpenChange={() => undefined} bloquearCierre icono={KeyRound} titulo={t("restaurantes.dosPasos.codigos.titulo")} subtitulo={t("restaurantes.dosPasos.codigos.subtitulo")} textoBotonGuardar={t("restaurantes.dosPasos.codigos.listo")} guardarDeshabilitado={!guardados} onGuardar={onCerrar}>
      <ul aria-label={t("restaurantes.dosPasos.codigos.lista")} className="sub m-0 grid list-none grid-cols-2 gap-x-4 gap-y-1.5 text-center font-mono text-ui text-foreground">
        {codigos.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="outline" className="max-md:h-11" onClick={() => void copiar()}>
          <Copy aria-hidden="true" />
          {t("restaurantes.dosPasos.codigos.copiar")}
        </Button>
        <Button type="button" variant="outline" className="max-md:h-11" onClick={descargar}>
          <Download aria-hidden="true" />
          {t("restaurantes.dosPasos.codigos.descargar")}
        </Button>
      </div>
      <Checkbox label={t("restaurantes.dosPasos.codigos.guardados")} checked={guardados} onChange={() => setGuardados((v) => !v)} />
    </FormDialogElegante>
  );
}

function DialogoConfirmar({ tipo, ocupado, error, onCerrar, onConfirmar }: PropsDialogo & { readonly tipo: "nuevos" | "quitar"; readonly onConfirmar: (factor: NonNullable<ReturnType<typeof leerSegundoFactor>>, password: string) => void }) {
  const t = useT(restaurantesDosPasos);
  const [password, setPassword] = useState("");
  const [codigo, setCodigo] = useState("");
  const [mal, setMal] = useState<{ readonly password?: boolean; readonly codigo?: boolean }>({});
  return (
    <FormDialogElegante
      open
      onOpenChange={onCerrar}
      icono={KeyRound}
      titulo={t(`restaurantes.dosPasos.${tipo}.titulo`)}
      subtitulo={t(`restaurantes.dosPasos.${tipo}.subtitulo`)}
      bloquearCierre={ocupado}
      guardando={ocupado}
      textoBotonGuardar={t(tipo === "quitar" ? "restaurantes.dosPasos.quitar" : "restaurantes.dosPasos.nuevos.confirmar")}
      onGuardar={() => {
        const factor = leerSegundoFactor(codigo);
        const revision = { password: tipo === "quitar" && password === "", codigo: factor === null };
        setMal(revision);
        if (revision.password || !factor) document.getElementById(revision.password ? "dos-pasos-contrasena" : "dos-pasos-factor")?.focus();
        else onConfirmar(factor, password);
      }}
    >
      {tipo === "quitar" && (
        <FormField label={t("restaurantes.dosPasos.contrasena")} id="dos-pasos-contrasena" error={mal.password ? t("restaurantes.dosPasos.contrasenaError") : undefined}>
          <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </FormField>
      )}
      <FormField label={t("restaurantes.dosPasos.codigoORecuperacion")} id="dos-pasos-factor" error={mal.codigo ? t("restaurantes.dosPasos.codigoORecuperacionError") : (error ?? undefined)}>
        <Input autoComplete="one-time-code" maxLength={14} value={codigo} onChange={(e) => setCodigo(e.target.value)} />
      </FormField>
    </FormDialogElegante>
  );
}
