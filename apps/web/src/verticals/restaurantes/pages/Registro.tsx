// Registro autoservicio de restaurantes (/restaurantes/registro): el dueño crea su restaurante con su correo (enlace de un solo uso) o
// con Google. Nace en prueba de 14 dias con su primera sucursal inactiva (backend real: apps/api/src/routes/registro-restaurantes.ts,
// migracion 0077). Sin la migracion o sin repositorio el servidor dice «no disponible aún» y esta pantalla lo muestra tal cual.
// Anti-abuso sin captcha: campo oculto `sitioWeb` (trampa), el tiempo de llenado (`msLlenado`) que el servidor revisa y un reto que el navegador resuelve
// solo mientras la persona escribe (lib/reto-registro.ts): no hay nada que hacer ni que ver.
import { MarcoPublico } from "../../../components/MarcoPublico.tsx";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button, Callout, GoogleIcon, Input, Label, cn, useT } from "@atiende/ui";
import { restaurantesPublicas } from "@atiende/ui/i18n/restaurantes/publicas";
import { correoConForma, ERRORES_REGISTRO, fetchRegistroEstado, iniciarRegistroConReto, prepararReto, RegistroError } from "../lib/registro-client.ts";
import { marcarEntradaPedida } from "../../../lib/auth-client.ts";
import type { RegistroEstado } from "../lib/registro-client.ts";
import type { RetoResuelto } from "../lib/reto-registro.ts";

export interface RestaurantesRegistroPageProps {
  readonly apiBaseUrl: string;
  readonly fetchImpl?: typeof fetch;
  /** Navegacion a Google (inyectable en pruebas). */
  readonly irA?: (url: string) => void;
}

const LABEL_CLASES = "flex flex-col gap-1.5 text-sm text-foreground";

function zonaDelNavegador(): string | null {
  try {
    const z = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof z === "string" && z.includes("/") ? z : null;
  } catch {
    return null;
  }
}

/** La fachada con su letrero: lo que se escribe aparece ahí. Es texto sobre una zona lisa de la imagen; decorativo, el dato está en el campo. */
function Fachada({ nombre }: { readonly nombre: string }) {
  return (
    <div aria-hidden="true" data-testid="fachada" className="relative w-full max-w-[400px]">
      <img src="/images/fachada-letrero.webp" width={960} height={800} alt="" loading="lazy" decoding="async" draggable={false} className="block h-auto w-full" />
      <span className="absolute inset-x-[10.5%] top-[13.2%] flex h-[13.6%] items-center justify-center">
        <span className={cn("max-w-full truncate font-display text-xl font-semibold text-foreground motion-safe:transition-opacity motion-safe:duration-[160ms]", nombre ? "opacity-100" : "opacity-0")}>{nombre}</span>
      </span>
    </div>
  );
}

export function RestaurantesRegistroPage({ apiBaseUrl, fetchImpl = fetch, irA = (url) => window.location.assign(url) }: RestaurantesRegistroPageProps) {
  const t = useT(restaurantesPublicas);
  const [searchParams] = useSearchParams();
  const errorGoogle = searchParams.get("registro_error");
  const montadoEn = useRef(Date.now());
  const reto = useRef<Promise<RetoResuelto> | null>(null);
  const [estado, setEstado] = useState<RegistroEstado | null>(null);
  const [estadoError, setEstadoError] = useState(false);
  const [nombreNegocio, setNombreNegocio] = useState("");
  const [nombreSucursal, setNombreSucursal] = useState("");
  const [nombreCompleto, setNombreCompleto] = useState("");
  const [correo, setCorreo] = useState("");
  const [sitioWeb, setSitioWeb] = useState("");
  const [enviando, setEnviando] = useState<"correo" | "google" | null>(null);
  const [error, setError] = useState<string | null>(errorGoogle ? (ERRORES_REGISTRO[errorGoogle] ?? ERRORES_REGISTRO.error!) : null);
  const [enviadoA, setEnviadoA] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    fetchRegistroEstado(fetchImpl, apiBaseUrl)
      .then((e) => {
        if (!vivo) return;
        setEstado(e);
        if (!e.disponible) return;
        reto.current = prepararReto(fetchImpl, apiBaseUrl);
        reto.current.catch(() => undefined); // se vuelve a intentar al enviar
      })
      .catch(() => vivo && setEstadoError(true));
    return () => {
      vivo = false;
    };
  }, [apiBaseUrl, fetchImpl]);

  async function enviar(metodo: "correo" | "google") {
    setError(null);
    if (nombreNegocio.trim().length < 2 || nombreSucursal.trim().length < 2 || nombreCompleto.trim().length < 2) {
      setError(t("restaurantes.publicas.reg.vNombres"));
      return;
    }
    if (metodo === "correo" && !correoConForma(correo.trim())) {
      setError(t("restaurantes.publicas.reg.vCorreo"));
      return;
    }
    setEnviando(metodo);
    try {
      const adelantado = reto.current;
      reto.current = null;
      const { url } = await iniciarRegistroConReto(fetchImpl, apiBaseUrl, {
        metodo,
        ...(metodo === "correo" ? { correo: correo.trim() } : {}),
        nombreNegocio,
        nombreSucursal,
        nombreCompleto,
        zonaHoraria: zonaDelNavegador(),
        sitioWeb,
        msLlenado: Date.now() - montadoEn.current,
      }, adelantado);
      if (metodo === "google" && url) {
        marcarEntradaPedida(window.localStorage);
        irA(url);
        return;
      }
      setEnviadoA(correo.trim());
    } catch (err) {
      setError(err instanceof RegistroError ? err.message : t("restaurantes.publicas.errorInesperado"));
    } finally {
      setEnviando(null);
    }
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void enviar("correo");
  }

  if (enviadoA) {
    return (
      <MarcoPublico titulo={t("restaurantes.publicas.reg.revisa")} descripcion={t("restaurantes.publicas.reg.revisaNota", { correo: enviadoA })}>
        <Button type="button" variant="outline" onClick={() => setEnviadoA(null)}>
          {t("restaurantes.publicas.reg.corregir")}
        </Button>
      </MarcoPublico>
    );
  }

  const lateral = (
    <>
      <Fachada nombre={nombreNegocio.trim()} />
      <h2 className="sec-t mt-6">{t("restaurantes.publicas.reg.pasosTitulo")}</h2>
      <ol className="mt-3 grid gap-3">
        {([1, 2, 3] as const).map((n) => (
          <li key={n} className="flex gap-3 text-ui text-muted-foreground">
            <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-bold text-primary">
              {n}
            </span>
            {t(`restaurantes.publicas.reg.paso${n}`)}
          </li>
        ))}
      </ol>
    </>
  );

  const noDisponible = estadoError || (estado !== null && !estado.disponible);

  return (
    <MarcoPublico ancho="lista" titulo={t("restaurantes.publicas.reg.titulo")} descripcion={t("restaurantes.publicas.reg.descripcion")} lateral={lateral}>
      {/* Sin la columna lateral, los tres pasos caben en una línea. */}
      <ol aria-label={t("restaurantes.publicas.reg.pasosTitulo")} className="m-0 grid list-none grid-cols-3 gap-2 p-0 lg:hidden">
        {([1, 2, 3] as const).map((n) => (
          <li key={n} className="flex items-center gap-1.5 text-xs leading-tight text-muted-foreground">
            <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-bold text-primary">
              {n}
            </span>
            {t(`restaurantes.publicas.reg.corto${n}`)}
          </li>
        ))}
      </ol>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-label={t("restaurantes.publicas.reg.formulario")}>
        {noDisponible ? (
          <Callout tone="warning" titulo={t("restaurantes.publicas.reg.noDisponible")}>
            {t("restaurantes.publicas.reg.noDisponibleNota")}
          </Callout>
        ) : null}
        {error ? (
          <Callout tone="danger" role="alert">
            {error}
          </Callout>
        ) : null}

        <fieldset className="flex flex-col gap-2.5" disabled={noDisponible || enviando !== null}>
          <legend className="sec-t mb-2">{t("restaurantes.publicas.reg.tuRestaurante")}</legend>
          <Label className={LABEL_CLASES} htmlFor="registro-negocio">
            {t("restaurantes.publicas.reg.negocio")}
            <Input id="registro-negocio" value={nombreNegocio} onChange={(e) => setNombreNegocio(e.target.value)} maxLength={120} autoComplete="organization" required />
          </Label>
          <Label className={LABEL_CLASES} htmlFor="registro-sucursal">
            {t("restaurantes.publicas.reg.sucursal")}
            <Input id="registro-sucursal" value={nombreSucursal} onChange={(e) => setNombreSucursal(e.target.value)} maxLength={120} placeholder={t("restaurantes.publicas.reg.sucursalEj")} required />
          </Label>
          <Label className={LABEL_CLASES} htmlFor="registro-nombre">
            {t("restaurantes.publicas.reg.nombre")}
            <Input id="registro-nombre" value={nombreCompleto} onChange={(e) => setNombreCompleto(e.target.value)} maxLength={120} autoComplete="name" required />
          </Label>
          {/* Trampa de bots: invisible y fuera del orden de tabulacion; una persona nunca la llena. */}
          <div aria-hidden="true" className="hidden">
            <label htmlFor="registro-sitio">Sitio web</label>
            <input id="registro-sitio" name="sitioWeb" tabIndex={-1} autoComplete="off" value={sitioWeb} onChange={(e) => setSitioWeb(e.target.value)} />
          </div>
        </fieldset>

        <fieldset className="flex flex-col gap-2.5" disabled={noDisponible || enviando !== null}>
          <legend className="sec-t mb-2">{t("restaurantes.publicas.reg.comoEntras")}</legend>
          {estado?.google ? (
            <>
              <Button type="button" variant="outline" className="w-full" loading={enviando === "google"} onClick={() => void enviar("google")}>
                <GoogleIcon className="mr-2 h-4 w-4" />
                {t(enviando === "google" ? "restaurantes.publicas.reg.googleAbriendo" : "restaurantes.publicas.reg.google")}
              </Button>
              <p className="m-0 text-center text-xs text-muted-foreground">{t("restaurantes.publicas.reg.oCorreo")}</p>
            </>
          ) : null}
          <Label className={LABEL_CLASES} htmlFor="registro-correo">
            {t("restaurantes.publicas.reg.correo")}
            <Input id="registro-correo" type="email" value={correo} onChange={(e) => setCorreo(e.target.value)} maxLength={254} autoComplete="email" />
          </Label>
          <Button type="submit" className="w-full" loading={enviando === "correo"}>
            {t(enviando === "correo" ? "restaurantes.publicas.reg.enviando" : "restaurantes.publicas.reg.enviar")}
          </Button>
          <p className="m-0 text-xs text-muted-foreground">{t(estado?.google ? "restaurantes.publicas.reg.sinPass" : "restaurantes.publicas.reg.sinPassCorreo")}</p>
        </fieldset>

        <p className="m-0 text-center text-sm text-muted-foreground">
          {t("restaurantes.publicas.reg.yaTienes")}{" "}
          <Link to="/restaurantes/login" className="font-medium text-primary">
            {t("restaurantes.publicas.reg.inicia")}
          </Link>
        </p>
      </form>
    </MarcoPublico>
  );
}
