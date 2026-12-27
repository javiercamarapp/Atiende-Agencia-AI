// Pagina del Copiloto ("Pregúntale a tus datos"), GENERICA para todas las verticales: recibe la configuracion de la vertical
// (textos, chips, categorias), un transporte ya conectado a su API y un lector de /estado, y monta el `ChatDatosShell` de
// @atiende/ui. No tiene datos propios ni respuestas simuladas: sin proveedor de IA o sin acceso muestra un estado honesto.
// El nombre de la pagina lo pinta la barra superior del shell; el h1 visible ("Pregúntale a tus datos") es el de la portada.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { Callout, ChatDatosShell, EstadoCargando, EstadoError, EstadoVacio, useBarraDeConsola, useIdiomaCopiloto } from "@atiende/ui";
import { SinAcceso } from "@atiende/ui/plan/SinAcceso";
import type { CopilotoTransporte } from "@atiende/ui";
import { configEnIdioma } from "../lib/copiloto/config/idioma.ts";
import type { CopilotoConfigVertical } from "../lib/copiloto/config/tipos.ts";
import type { EstadoCopiloto } from "../lib/copiloto/transporte.ts";

export interface CopilotoPageProps {
  readonly config: CopilotoConfigVertical;
  /** Transporte conectado a la API de la vertical. `reiniciar` (si existe) se llama al iniciar un chat nuevo. */
  readonly transporte: CopilotoTransporte & { reiniciar?: () => void };
  /** GET /estado de la vertical (403 = sin_acceso). */
  readonly consultarEstado: (senal: AbortSignal) => Promise<EstadoCopiloto>;
  /** Sucursal/propiedad activa: al cambiarla se vuelve a consultar el estado y el chat arranca limpio. */
  readonly propertyId: string;
  readonly orgSlug: string;
  /** Nombre visible del alcance ("Sucursal: Centro"); opcional. */
  readonly contexto?: string;
  readonly zonaHoraria?: string;
}

type Carga = { readonly fase: "cargando" } | { readonly fase: "listo"; readonly estado: EstadoCopiloto };

/** Sustituye `:orgSlug` en las rutas de fuente; descarta cualquier ruta que no sea interna. */
export function rutasFuenteDe(rutas: Readonly<Record<string, string>>, orgSlug: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [tool, ruta] of Object.entries(rutas)) {
    const r = ruta.replaceAll(":orgSlug", encodeURIComponent(orgSlug));
    if (r.startsWith("/") && !r.startsWith("//")) out[tool] = r;
  }
  return out;
}

export function CopilotoPage({ config: configEs, transporte, consultarEstado, propertyId, orgSlug, contexto, zonaHoraria }: CopilotoPageProps) {
  // Decision del dueno: «Pregúntale a tus datos» NUNCA va en el encabezado. La barra lleva el titulo de la consola; el nombre vive en el
  // menu (pildora del pie) y en el unico h1 de la portada.
  useBarraDeConsola();
  const { t, idioma } = useIdiomaCopiloto();
  // Textos, temas y chips en el idioma de la consola; las consultas directas en ingles apuntan a la misma herramienta.
  const config = useMemo(() => configEnIdioma(configEs, idioma), [configEs, idioma]);
  const [carga, setCarga] = useState<Carga>({ fase: "cargando" });
  const [intento, setIntento] = useState(0);
  const [params, setParams] = useSearchParams();
  // La conversacion abierta se refleja en `?c=<id>` para poder volver a ella; se lee UNA vez (el shell la abre al montar).
  const [conversacionInicial] = useState(() => params.get("c") ?? undefined);
  // `?q=<pregunta>`: una pregunta que llega de otra pantalla (Resumen general). Se lee UNA vez y se quita de la URL para que recargar
  // la pagina no la vuelva a enviar. Solo se envia sola si la navegacion salio de la consola (`state.enviar`); en un enlace de fuera queda
  // escrita en la caja y la persona decide. El servidor la valida igual que una escrita (tope, alcance por membresia, rol).
  const [preguntaInicial] = useState(() => params.get("q")?.trim().slice(0, config.maxCaracteres) || undefined);
  const { state } = useLocation();
  const [enviarSola] = useState(() => (state as { enviar?: unknown } | null)?.enviar === true);
  useEffect(() => {
    if (!params.has("q")) return;
    setParams(
      (prev) => {
        const sig = new URLSearchParams(prev);
        sig.delete("q");
        return sig;
      },
      { replace: true },
    );
  }, []);

  useEffect(() => {
    const ctl = new AbortController();
    setCarga({ fase: "cargando" });
    void consultarEstado(ctl.signal).then((estado) => {
      if (!ctl.signal.aborted) setCarga({ fase: "listo", estado });
    });
    return () => ctl.abort();
    // `consultarEstado` se recrea en cada render del shell; el estado depende solo de la sucursal y del reintento.
  }, [propertyId, intento]);

  const rutasFuente = useMemo(() => rutasFuenteDe(config.rutasFuente, orgSlug), [config.rutasFuente, orgSlug]);
  const textos = useMemo(() => (contexto ? { ...config.textos, contexto } : config.textos), [config.textos, contexto]);

  const alCambiarConversacion = useCallback(
    (id?: string) => {
      if (!id) transporte.reiniciar?.();
      setParams(
        (prev) => {
          const sig = new URLSearchParams(prev);
          if (id) sig.set("c", id);
          else sig.delete("c");
          return sig;
        },
        { replace: true },
      );
    },
    [setParams, transporte],
  );

  if (carga.fase === "cargando") {
    return (
      <div className="p-4">
        <EstadoCargando etiqueta={t("paginaPreparando")} />
      </div>
    );
  }

  const { estado } = carga;
  if (estado.tipo === "sin_acceso") {
    return (
      <div className="p-4">
        <SinAcceso titulo={t("paginaSinAcceso")} mensaje={config.textoSinAcceso} nivel={1} />
      </div>
    );
  }
  if (estado.tipo === "error") {
    return (
      <div className="p-4">
        <EstadoError titulo={t("paginaErrorTitulo")} mensaje={t("paginaErrorMensaje")} onReintentar={() => setIntento((n) => n + 1)} />
      </div>
    );
  }
  if (!estado.available) {
    return (
      <div className="p-4">
        <EstadoVacio
          imagen="conversacion"
          titulo={t("paginaProntoTitulo")}
          mensaje={t("paginaProntoMensaje")}
        />
      </div>
    );
  }

  return (
    <>
      {!estado.permitido && estado.motivo === "tope_diario" ? (
        <div className="px-4 pt-4">
          <Callout tone="warning" titulo={t("paginaTopeTitulo")}>
            {t("paginaTopeMensaje")}
          </Callout>
        </div>
      ) : null}
      <ChatDatosShell
        transporte={transporte}
        textos={textos}
        sugerencias={config.sugerencias}
        categorias={config.categorias}
        directas={config.directas}
        etiquetasHerramienta={config.etiquetasHerramienta}
        rutasFuente={rutasFuente}
        maxCaracteres={config.maxCaracteres}
        vertical={config.vertical}
        {...(estado.usoHoyPct !== null ? { uso: { pct: estado.usoHoyPct, etiqueta: t("usoHoy") } } : {})}
        {...(conversacionInicial ? { conversacionInicial } : {})}
        {...(preguntaInicial && !conversacionInicial ? (enviarSola ? { preguntaInicial } : { preguntaSugerida: preguntaInicial }) : {})}
        onConversacionCambia={alCambiarConversacion}
        {...(zonaHoraria ? { zonaHoraria } : {})}
      />
    </>
  );
}
