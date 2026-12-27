// Agente de voz de restaurantes: reconstruye la experiencia del panel original SIN
// ElevenLabs (sin SDK, sin widget, sin sliders de estabilidad/similitud/velocidad,
// sin filtros de acento ni gráficas fantasma) y con el motor elegido: Gemini Live,
// 30 voces predefinidas, sin clonación.
//
// Pestañas: Resumen, Voz, Conocimiento, Comportamiento, Mensaje inicial,
// Herramientas y Conversaciones (nueva). La config y las conversaciones vienen de
// endpoints de la API propia que construye otra tarea (lib/voz-client.ts): si
// responden 404/503 la pantalla lo dice, nunca inventa datos. La vista previa es una
// llamada REAL de prueba con Gemini Live por token efímero (voz/adaptador-gemini-live.ts);
// sin credencial en el servidor dice "no disponible: falta GEMINI_API_KEY" en vez de simular.
import { useCallback, useEffect, useMemo, useState } from "react";
import type { KeyboardEvent } from "react";
import { BookOpen, CheckCircle2, Circle, Lock, PlayCircle } from "lucide-react";
import { Button, Callout, Card, CardContent, CardDescription, CardHeader, CardTitle, Checkbox, EstadoCargando, EstadoError, EstadoVacio, PageContainer, PageHeader, Selector, Textarea, VistaPreviaLlamada, useT } from "@atiende/ui";
import type { Clave } from "@atiende/ui";
import { restaurantesAgenteVoz } from "@atiende/ui/i18n/restaurantes/agenteVoz";
import { VozNoDisponibleError, crearSesionPreviewVoz, ejecutarHerramientaPreviewVoz, fetchConversacionesVoz, fetchConversacionVoz, fetchSaludVoz, fetchVozConfig, updateVozConfig } from "../lib/voz-client.ts";
import { pedidoSimuladoDe } from "../lib/voz-client.ts";
import type { ConversacionVoz, PedidoSimulado, VozConfig, VozConfigInput } from "../lib/voz-client.ts";
import { TarjetaPedidoSimulado } from "../preview/TarjetaPedidoSimulado.tsx";
import { buscarVoz } from "../lib/voz-catalogo.ts";
import { VOCES_TELEFONO } from "../lib/voz-telefono-catalogo.ts";
import { crearFabricaGeminiLive } from "../../../lib/voz/adaptador-gemini-live.ts";
import type { EntornoVoz } from "../../../lib/voz/adaptador-gemini-live.ts";
import { entornoNavegador } from "../../../lib/voz/entorno-navegador.ts";
import { desdeError } from "../voz/carga.ts";
import type { Carga } from "../voz/carga.ts";
import { contarEjecuciones, HERRAMIENTAS_AGENTE } from "../voz/herramientas-agente.ts";
import { formatoCostoUsd, formatoDuracion } from "../voz/formato-voz.ts";
import { PestanaConversaciones } from "../voz/PestanaConversaciones.tsx";
import { ResumenKpisVoz } from "../voz/ResumenKpisVoz.tsx";
import { PestanaIndicadores } from "../voz/PestanaIndicadores.tsx";
import { GloboLlamada } from "../voz/GloboLlamada.tsx";
import { SecretoLlamadas } from "../voz/SecretoLlamadas.tsx";
import { SelectorVoz } from "../voz/SelectorVoz.tsx";
import { ConocimientoNegocio } from "../components/ConocimientoNegocio.tsx";
import type { MuestraAudio } from "../voz/SelectorVoz.tsx";
import { useSesionVoz } from "../../../lib/voz/useSesionVoz.ts";
import type { RestaurantesShellContext } from "../RestaurantesShell.tsx";

type PestanaId = "resumen" | "voz" | "conocimiento" | "comportamiento" | "mensaje" | "herramientas" | "conversaciones" | "indicadores";

const PESTANAS: readonly { readonly id: PestanaId; readonly clave: Clave }[] = [
  { id: "resumen", clave: "restaurantes.agenteVoz.pestana.resumen" },
  { id: "voz", clave: "restaurantes.agenteVoz.pestana.voz" },
  { id: "conocimiento", clave: "restaurantes.agenteVoz.pestana.conocimiento" },
  { id: "comportamiento", clave: "restaurantes.agenteVoz.pestana.comportamiento" },
  { id: "mensaje", clave: "restaurantes.agenteVoz.pestana.mensaje" },
  { id: "herramientas", clave: "restaurantes.agenteVoz.pestana.herramientas" },
  { id: "conversaciones", clave: "restaurantes.agenteVoz.pestana.conversaciones" },
  { id: "indicadores", clave: "restaurantes.agenteVoz.pestana.indicadores" },
];

const PESTANAS_EDITABLES: ReadonlySet<PestanaId> = new Set(["voz", "comportamiento", "mensaje"]);

const BORRADOR_VACIO: VozConfigInput = { vozId: null, promptSistema: "", mensajeInicial: "", mensajeInicialInterrumpible: true, habilitado: false };

/** Regla de transparencia: el saludo debe presentarse como asistente virtual. */
export function mencionaAsistenteVirtual(texto: string): boolean {
  return /asistente\s+virtual/i.test(texto);
}

function aBorrador(c: VozConfig | null): VozConfigInput {
  return c
    ? { vozId: c.vozId, promptSistema: c.promptSistema, mensajeInicial: c.mensajeInicial, mensajeInicialInterrumpible: c.mensajeInicialInterrumpible, habilitado: c.habilitado, vozTelefono: c.vozTelefono ?? null, vozTelefonoDisponible: c.vozTelefonoDisponible === true }
    : BORRADOR_VACIO;
}

function iguales(a: VozConfigInput, b: VozConfigInput): boolean {
  return a.vozId === b.vozId && a.promptSistema === b.promptSistema && a.mensajeInicial === b.mensajeInicial && a.mensajeInicialInterrumpible === b.mensajeInicialInterrumpible && a.habilitado === b.habilitado && (a.vozTelefono ?? null) === (b.vozTelefono ?? null);
}

export interface AgenteVozPageProps extends RestaurantesShellContext {
  /** Solo para pruebas: reemplaza la reproducción real de la muestra de voz. */
  readonly crearAudio?: (url: string) => MuestraAudio;
  /** Solo para pruebas: reemplaza el navegador (WebSocket, micrófono, reproducción) de la llamada de prueba. */
  readonly entornoVoz?: EntornoVoz;
}

/** Configurar el agente es de dueño o administrador (el servidor lo exige): a los demas se les dice, sin pedir datos que van a rechazarse. */
export function AgenteVozPage(props: AgenteVozPageProps) {
  const t = useT(restaurantesAgenteVoz);
  if (props.role === "owner" || props.role === "admin") return <AgenteVozContenido {...props} />;
  return (
    <PageContainer padding="none">
      <PageHeader titulo={t("restaurantes.agenteVoz.titulo")} />
      <EstadoVacio icon={Lock} titulo={t("restaurantes.agenteVoz.sinAcceso")} mensaje={t("restaurantes.agenteVoz.soloGestion")} />
    </PageContainer>
  );
}

function AgenteVozContenido({ apiBaseUrl, token, propertyId, role, nombreSucursal, crearAudio, entornoVoz }: AgenteVozPageProps) {
  const t = useT(restaurantesAgenteVoz);
  const [pestana, setPestana] = useState<PestanaId>("resumen");
  const [config, setConfig] = useState<Carga<VozConfig | null>>({ estado: "cargando" });
  const [conversaciones, setConversaciones] = useState<Carga<readonly ConversacionVoz[]>>({ estado: "cargando" });
  const [guardado, setGuardado] = useState<VozConfigInput>(BORRADOR_VACIO);
  const [borrador, setBorrador] = useState<VozConfigInput>(BORRADOR_VACIO);
  const [guardando, setGuardando] = useState(false);
  const [errorGuardado, setErrorGuardado] = useState<string | null>(null);
  const [avisoGuardado, setAvisoGuardado] = useState(false);
  const [vistaPrevia, setVistaPrevia] = useState(false);
  const [version, setVersion] = useState(0);
  // La llamada de prueba se monta en un marco FIJO del tamaño de la ventana: dentro del marco del shell medía lo que la página y, en las pestañas
  // largas, la cabecera y los botones se salían de la pantalla. Vacío no ocupa ni tapa nada (`empty:hidden`).
  const [marco] = useState<HTMLElement>(() => {
    const el = document.createElement("div");
    el.className = "fixed inset-0 z-50 empty:hidden";
    return el;
  });
  useEffect(() => {
    document.body.appendChild(marco);
    return () => marco.remove();
  }, [marco]);
  // «Vista previa» vive en la barra superior de la página (escritorio), como en el original; en móvil (sin esa barra) queda el botón del encabezado de la página.
  const botonVistaPrevia = (
    <Button type="button" variant="outline" size="sm" onClick={() => setVistaPrevia(true)}>
      <PlayCircle aria-hidden="true" />
      {t("restaurantes.agenteVoz.vistaPrevia")}
    </Button>
  );

  useEffect(() => {
    let cancelado = false;
    setConfig({ estado: "cargando" });
    (async () => {
      try {
        const c = await fetchVozConfig(fetch, apiBaseUrl, token, propertyId);
        if (cancelado) return;
        setConfig({ estado: "listo", datos: c });
        setGuardado(aBorrador(c));
        setBorrador(aBorrador(c));
      } catch (err) {
        if (!cancelado) setConfig(desdeError(err, t("restaurantes.agenteVoz.error.cargarConfig")));
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, version]);

  useEffect(() => {
    let cancelado = false;
    setConversaciones({ estado: "cargando" });
    (async () => {
      try {
        const lista = await fetchConversacionesVoz(fetch, apiBaseUrl, token, propertyId);
        if (!cancelado) setConversaciones({ estado: "listo", datos: lista });
      } catch (err) {
        if (!cancelado) setConversaciones(desdeError(err, t("restaurantes.agenteVoz.error.cargarConversaciones")));
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, version]);

  const reintentar = useCallback(() => setVersion((v) => v + 1), []);

  const sucio = !iguales(borrador, guardado);
  const servicioListo = config.estado === "listo";

  async function guardar() {
    if (!servicioListo || guardando || !sucio) return;
    setGuardando(true);
    setErrorGuardado(null);
    setAvisoGuardado(false);
    try {
      const c = await updateVozConfig(fetch, apiBaseUrl, token, propertyId, borrador);
      setConfig({ estado: "listo", datos: c });
      setGuardado(aBorrador(c));
      setBorrador(aBorrador(c));
      setAvisoGuardado(true);
    } catch (err) {
      setErrorGuardado(err instanceof Error ? err.message : t("restaurantes.agenteVoz.error.guardar"));
    } finally {
      setGuardando(false);
    }
  }

  // Patron ARIA de pestanas: flechas (con vuelta), Inicio y Fin mueven el foco y activan la pestana; solo la activa entra por Tab.
  function alTeclearPestanas(e: KeyboardEvent<HTMLDivElement>) {
    const i = PESTANAS.findIndex((p) => p.id === pestana);
    let destino = -1;
    if (e.key === "ArrowRight") destino = (i + 1) % PESTANAS.length;
    else if (e.key === "ArrowLeft") destino = (i - 1 + PESTANAS.length) % PESTANAS.length;
    else if (e.key === "Home") destino = 0;
    else if (e.key === "End") destino = PESTANAS.length - 1;
    if (destino < 0) return;
    e.preventDefault();
    const siguiente = PESTANAS[destino]!;
    setPestana(siguiente.id);
    document.getElementById(`pestana-${siguiente.id}`)?.focus();
  }

  const ejecuciones = useMemo(() => contarEjecuciones(conversaciones.estado === "listo" ? conversaciones.datos : null), [conversaciones]);

  return (
    <div className="relative min-h-[620px] h-full">
      <PageContainer padding="none" className="pb-24">
        {/* «Vista previa» arriba a la derecha de la página, como en el original (píldora compacta con PlayCircle); en escritorio vive en la barra. */}
        <PageHeader
          titulo={t("restaurantes.agenteVoz.titulo")}
          descripcion={t("restaurantes.agenteVoz.subtitulo")}
          acciones={botonVistaPrevia}
        />

        <div role="tablist" aria-label={t("restaurantes.agenteVoz.secciones")} onKeyDown={alTeclearPestanas} className="tabs tabs-linea">
          {PESTANAS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              id={`pestana-${p.id}`}
              aria-selected={pestana === p.id}
              aria-controls={`panel-${p.id}`}
              tabIndex={pestana === p.id ? 0 : -1}
              onClick={() => setPestana(p.id)}
              data-state={pestana === p.id ? "active" : "inactive"}
              className="tab shrink-0"
            >
              {t(p.clave)}
            </button>
          ))}
        </div>

        {config.estado === "no_disponible" ? (
          <p role="status" data-testid="aviso-servicio" className="nota">
            {t("restaurantes.agenteVoz.avisoServicio")}
          </p>
        ) : null}
        {config.estado === "error" ? <EstadoError mensaje={config.mensaje} onReintentar={reintentar} /> : null}

        <div role="tabpanel" id={`panel-${pestana}`} aria-labelledby={`pestana-${pestana}`}>
          {config.estado === "cargando" && PESTANAS_EDITABLES.has(pestana) ? <EstadoCargando etiqueta={t("restaurantes.agenteVoz.cargandoConfig")} /> : null}

          {pestana === "resumen" ? <Resumen onIr={setPestana} config={config} borrador={guardado} conversaciones={conversaciones} onVistaPrevia={() => setVistaPrevia(true)} apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} role={role} nombreSucursal={nombreSucursal ?? t("restaurantes.agenteVoz.secreto.estaSucursal")} /> : null}

          {pestana === "voz" && config.estado !== "cargando" ? (
            <div className="card space-y-3 p-[18px]">
              <Checkbox
                id="voz-habilitado"
                checked={borrador.habilitado}
                onChange={(e) => setBorrador({ ...borrador, habilitado: e.target.checked })}
                label={t("restaurantes.agenteVoz.habilitado")}
              />
              <SelectorVoz vozId={borrador.vozId} onElegir={(id) => setBorrador({ ...borrador, vozId: id })} baseUrl={import.meta.env.BASE_URL} crearAudio={crearAudio} />
              <div>
                <label htmlFor="voz-telefono" className="block mb-1.5 text-ui font-semibold text-foreground">
                  {t("restaurantes.agenteVoz.vozTelefono")}
                </label>
                {borrador.vozTelefonoDisponible === true ? (
                  <>
                    <Selector id="voz-telefono" data-testid="selector-voz-telefono" value={borrador.vozTelefono ?? VOCES_TELEFONO[0]!.id} onChange={(e) => setBorrador({ ...borrador, vozTelefono: e.target.value === VOCES_TELEFONO[0]!.id ? null : e.target.value })}>
                      {VOCES_TELEFONO.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.nombre} — {v.estilo}
                        </option>
                      ))}
                    </Selector>
                    <p className="mt-1 text-xs text-muted-foreground">{t("restaurantes.agenteVoz.vozTelefono.nota")}</p>
                  </>
                ) : (
                  <p role="note" data-testid="aviso-voz-telefono" className="nota">
                    {config.estado === "listo" && config.datos === null
                      ? t("restaurantes.agenteVoz.vozTelefono.guardePrimero")
                      : t("restaurantes.agenteVoz.vozTelefono.sinMigrar")}
                  </p>
                )}
              </div>
            </div>
          ) : null}

          {pestana === "conocimiento" ? (
            <div className="space-y-4">
              {role === "owner" || role === "admin" ? (
                <ConocimientoNegocio apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} canal="voz" />
              ) : (
                <p role="note" data-testid="aviso-conocimiento" className="nota">
                  {t("restaurantes.agenteVoz.avisoConocimiento")}
                </p>
              )}
              <div>
                <p className="mb-1.5 text-ui font-semibold text-foreground flex items-center gap-1.5">
                  <BookOpen className="h-4 w-4" strokeWidth={1.75} />
                  {t("restaurantes.agenteVoz.datosEnVivo")}
                </p>
                <p className="text-xs text-muted-foreground">{t("restaurantes.agenteVoz.datosEnVivo.nota")}</p>
              </div>
            </div>
          ) : null}

          {pestana === "comportamiento" && config.estado !== "cargando" ? (
            <div className="card space-y-3 p-[18px]">
              <label htmlFor="voz-prompt" className="block mb-1.5 text-ui font-semibold text-foreground">
                {t("restaurantes.agenteVoz.comportamiento")}
              </label>
              <Textarea
                id="voz-prompt"
                value={borrador.promptSistema}
                onChange={(e) => setBorrador({ ...borrador, promptSistema: e.target.value })}
                rows={14}
                placeholder={t("restaurantes.agenteVoz.comportamiento.placeholder")}
              />
              <p className="mt-1 text-xs text-muted-foreground">{t("restaurantes.agenteVoz.comportamiento.nota")}</p>
            </div>
          ) : null}

          {pestana === "mensaje" && config.estado !== "cargando" ? (
            <div className="card space-y-3 p-[18px]">
              <div role="note" data-testid="aviso-asistente-virtual" className="nota">
                <strong>{t("restaurantes.agenteVoz.transparencia")}</strong> {t("restaurantes.agenteVoz.transparencia.texto")}
              </div>
              <div>
                <label htmlFor="voz-mensaje-inicial" className="block mb-1.5 text-ui font-semibold text-foreground">
                  {t("restaurantes.agenteVoz.primerMensaje")}
                </label>
                <Textarea
                  id="voz-mensaje-inicial"
                  value={borrador.mensajeInicial}
                  onChange={(e) => setBorrador({ ...borrador, mensajeInicial: e.target.value })}
                  rows={4}
                  // i18n-ignorar: ejemplo del saludo que la voz le dice al cliente; va en espanol en los dos idiomas.
                  placeholder="Hola, le atiende el asistente virtual de …"
                />
              </div>
              <Checkbox
                id="voz-saludo-interrumpible"
                checked={borrador.mensajeInicialInterrumpible}
                onChange={(e) => setBorrador({ ...borrador, mensajeInicialInterrumpible: e.target.checked })}
                label={t("restaurantes.agenteVoz.interrumpible")}
              />
              <p className="text-xs text-muted-foreground">
                {borrador.mensajeInicialInterrumpible
                  ? t("restaurantes.agenteVoz.interrumpible.si")
                  : t("restaurantes.agenteVoz.interrumpible.no")}
              </p>
              {borrador.mensajeInicial.trim() !== "" && !mencionaAsistenteVirtual(borrador.mensajeInicial) ? (
                <Callout tone="warning" role="alert" data-testid="alerta-sin-asistente-virtual">
                  {t("restaurantes.agenteVoz.alertaSinAsistente")}
                </Callout>
              ) : null}
            </div>
          ) : null}

          {pestana === "herramientas" ? (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">{t("restaurantes.agenteVoz.herramientas.nota")}</p>
              <ul className="card filas">
                {HERRAMIENTAS_AGENTE.map((h) => (
                  <li key={h.nombre} data-herramienta={h.nombre} className="fila">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">{h.titulo}</p>
                      <p className="text-xs text-muted-foreground">{h.descripcion}</p>
                    </div>
                    {ejecuciones.disponible ? (
                    <span data-testid={`ejecuciones-${h.nombre}`} className="shrink-0 text-xs text-muted-foreground text-right">
                        {(ejecuciones.cuentas[h.nombre] ?? 0) > 0 ? (
                          <>
                            {t("restaurantes.agenteVoz.herramientas.ejecuciones", { count: ejecuciones.cuentas[h.nombre] ?? 0 })}
                            <span className="block text-xs">{t("restaurantes.agenteVoz.herramientas.enUltimas", { n: ejecuciones.llamadas })}</span>
                          </>
                        ) : (
                          <>{t("restaurantes.agenteVoz.herramientas.sinEjecuciones", { n: ejecuciones.llamadas })}</>
                        )}
                    </span>
                    ) : null}
                  </li>
                ))}
              </ul>
              {!ejecuciones.disponible ? (
                <p role="status" data-testid="motivo-sin-ejecuciones" className="text-xs text-muted-foreground">
                  {ejecuciones.motivo}
                </p>
              ) : null}
            </div>
          ) : null}

          {pestana === "conversaciones" ? <PestanaConversaciones conversaciones={conversaciones} onReintentar={reintentar} cargarDetalle={(id) => fetchConversacionVoz(fetch, apiBaseUrl, token, propertyId, id)} /> : null}

          {/* R-13: se monta solo al abrir la pestaña (carga KPI, evalúa alertas del día y lee umbrales). */}
          {pestana === "indicadores" ? <PestanaIndicadores apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} /> : null}
        </div>

        {PESTANAS_EDITABLES.has(pestana) && config.estado !== "cargando" ? (
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
            <Button type="button" onClick={() => void guardar()} disabled={!servicioListo || !sucio || borrador.vozId === null} loading={guardando}>
              {t("restaurantes.agenteVoz.guardar")}
            </Button>
            {sucio ? <span className="text-xs text-muted-foreground">{t("restaurantes.agenteVoz.sinGuardar")}</span> : null}
            {borrador.vozId === null ? <span data-testid="aviso-elegir-voz" className="text-xs text-muted-foreground">{t("restaurantes.agenteVoz.elegirVozParaGuardar")}</span> : null}
            {avisoGuardado && !sucio ? (
              <span role="status" className="text-xs text-primary">
                {t("restaurantes.agenteVoz.guardados")}
              </span>
            ) : null}
            {errorGuardado ? (
              <span role="alert" className="text-xs text-destructive">
                {errorGuardado}
              </span>
            ) : null}
          </div>
        ) : null}
      </PageContainer>

      {vistaPrevia || !(role === "owner" || role === "admin") ? null : <GloboLlamada onAbrir={() => setVistaPrevia(true)} />}

      {vistaPrevia ? (
        <VistaPreviaVoz apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} nombreSucursal={nombreSucursal ?? t("restaurantes.agenteVoz.llamadaPrueba")} vozId={guardado.vozId} servicioListo={servicioListo} entorno={entornoVoz ?? entornoNavegador} portalEn={marco} onCerrar={() => setVistaPrevia(false)} />
      ) : null}
    </div>
  );
}

function Resumen({ onIr, config, borrador, conversaciones, onVistaPrevia, apiBaseUrl, token, propertyId, role, nombreSucursal }: { onIr: (p: PestanaId) => void; config: Carga<VozConfig | null>; borrador: VozConfigInput; conversaciones: Carga<readonly ConversacionVoz[]>; onVistaPrevia: () => void; apiBaseUrl: string; token: string; propertyId: string; role: string; nombreSucursal: string }) {
  const t = useT(restaurantesAgenteVoz);
  const voz = buscarVoz(borrador.vozId);
  const tieneMensaje = borrador.mensajeInicial.trim() !== "";
  const pasos: readonly { readonly ok: boolean; readonly texto: string; readonly accion: string; readonly pestana: PestanaId }[] = [
    { ok: voz !== undefined, texto: t("restaurantes.agenteVoz.paso.voz"), accion: t("restaurantes.agenteVoz.paso.voz.accion"), pestana: "voz" },
    { ok: borrador.promptSistema.trim() !== "", texto: t("restaurantes.agenteVoz.paso.comportamiento"), accion: t("restaurantes.agenteVoz.paso.comportamiento.accion"), pestana: "comportamiento" },
    { ok: tieneMensaje && mencionaAsistenteVirtual(borrador.mensajeInicial), texto: t("restaurantes.agenteVoz.paso.mensaje"), accion: t("restaurantes.agenteVoz.paso.mensaje.accion"), pestana: "mensaje" },
  ];
  // Lo que falta, arriba y con el único botón lleno en el paso que sigue.
  const ordenados = [...pasos].sort((a, b) => Number(a.ok) - Number(b.ok));
  const siguiente = ordenados.find((p) => !p.ok);
  const nombreVoz = voz ? `${voz.nombre}, ${voz.tono.toLowerCase()}` : t("restaurantes.agenteVoz.sinElegir");

  return (
    <div className="stack">
      {config.estado === "cargando" ? (
        <EstadoCargando etiqueta={t("restaurantes.agenteVoz.consultando")} />
      ) : config.estado === "listo" && !siguiente ? (
        <div className="card flex flex-wrap items-center gap-x-4 gap-y-3 p-[18px]" data-testid="voz-lista">
          <CheckCircle2 aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          <p className="m-0 min-w-0 flex-1 text-base font-semibold text-foreground">
            {t(borrador.habilitado ? "restaurantes.agenteVoz.lista" : "restaurantes.agenteVoz.listaApagada")} · {nombreVoz}
          </p>
          <Button type="button" variant="outline" onClick={onVistaPrevia}>
            {t("restaurantes.agenteVoz.abrirPrueba")}
          </Button>
          {borrador.habilitado ? null : (
            <Button type="button" onClick={() => onIr("voz")}>
              {t("restaurantes.agenteVoz.encender")}
            </Button>
          )}
        </div>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{t("restaurantes.agenteVoz.antesDeSalir")}</CardTitle>
          </CardHeader>
          <CardContent>
            {config.estado === "no_disponible" ? <p className="m-0 mb-2 text-sm text-muted-foreground">{t("restaurantes.agenteVoz.servicio")}: {t("restaurantes.agenteVoz.servicio.noDisponible")}</p> : null}
            {config.estado === "error" ? <p className="m-0 mb-2 text-sm text-destructive">{t("restaurantes.agenteVoz.servicio.error", { mensaje: config.mensaje })}</p> : null}
            {config.estado === "listo" && config.datos === null ? <p className="m-0 mb-2 text-sm text-muted-foreground">{t("restaurantes.agenteVoz.servicio.sinConfig")}</p> : null}
            <ul className="filas text-sm">
              {ordenados.map((p) => (
                <li key={p.texto} data-ok={p.ok ? "true" : "false"} className="flex min-h-11 flex-wrap items-center gap-2 py-1.5">
                  {p.ok ? (
                    <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                  ) : (
                    <Circle aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                  )}
                  <span className={p.ok ? "min-w-0 flex-1 text-muted-foreground" : "min-w-0 flex-1 font-semibold text-foreground"}>
                    {p.texto}
                    {p.pestana === "voz" && voz ? ` · ${nombreVoz}` : ""}
                  </span>
                  {p.ok || config.estado !== "listo" ? null : (
                    <Button type="button" size="sm" variant={p === siguiente ? "default" : "outline"} onClick={() => onIr(p.pestana)}>
                      {p.accion}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onVistaPrevia}>
              {t("restaurantes.agenteVoz.abrirPrueba")}
            </Button>
          </CardContent>
        </Card>
      )}
      <ResumenKpisVoz apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} role={role} />
      <Card>
        <CardHeader>
          <CardTitle>{t("restaurantes.agenteVoz.llamadas")}</CardTitle>
          <CardDescription>{t("restaurantes.agenteVoz.llamadas.nota")}</CardDescription>
        </CardHeader>
        <CardContent className="text-sm" data-testid="resumen-llamadas">
          {conversaciones.estado === "cargando" ? <EstadoCargando etiqueta={t("restaurantes.agenteVoz.cargandoHistorial")} /> : null}
          {conversaciones.estado === "no_disponible" ? <Linea1 titulo={t("restaurantes.agenteVoz.sinHistorial")} mensaje={t("restaurantes.agenteVoz.sinHistorial.mensaje")} /> : null}
          {conversaciones.estado === "error" ? <p className="text-destructive">{t("restaurantes.agenteVoz.errorHistorial", { mensaje: conversaciones.mensaje })}</p> : null}
          {conversaciones.estado === "listo" && conversaciones.datos.length === 0 ? <Linea1 titulo={t("restaurantes.agenteVoz.sinLlamadas")} mensaje={t("restaurantes.agenteVoz.sinLlamadas.mensaje")} /> : null}
          {conversaciones.estado === "listo" && conversaciones.datos.length > 0 ? <ResumenLlamadas lista={conversaciones.datos} /> : null}
        </CardContent>
      </Card>
      <SecretoLlamadas apiBaseUrl={apiBaseUrl} token={token} propertyId={propertyId} nombreSucursal={nombreSucursal} />
    </div>
  );
}

/** Vacío dentro de una tarjeta: una línea, sin caja. */
function Linea1({ titulo, mensaje }: { readonly titulo: string; readonly mensaje: string }) {
  return (
    <p role="status" className="m-0 text-muted-foreground">
      <b className="font-semibold text-foreground">{titulo}.</b> {mensaje}
    </p>
  );
}

function ResumenLlamadas({ lista }: { lista: readonly ConversacionVoz[] }) {
  const t = useT(restaurantesAgenteVoz);
  const conDuracion = lista.filter((c) => c.duracionSegundos !== null);
  const totalSeg = conDuracion.reduce((a, c) => a + (c.duracionSegundos ?? 0), 0);
  const conCosto = lista.filter((c) => c.costoUsd !== null);
  const totalCosto = conCosto.reduce((a, c) => a + (c.costoUsd ?? 0), 0);
  return (
    <dl className="grid grid-cols-3 gap-2">
      <div>
        <dt className="text-xs text-muted-foreground">{t("restaurantes.agenteVoz.pestana.conversaciones")}</dt>
        <dd className="text-base font-semibold tabular-nums">{lista.length}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">{t("restaurantes.agenteVoz.duracionTotal")}</dt>
        <dd className="text-base font-semibold tabular-nums">{conDuracion.length > 0 ? formatoDuracion(totalSeg) : "—"}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">{t("restaurantes.agenteVoz.costoTotal")}</dt>
        <dd className="text-base font-semibold tabular-nums">{conCosto.length > 0 ? formatoCostoUsd(totalCosto) : "—"}</dd>
      </div>
    </dl>
  );
}

interface VistaPreviaVozProps {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  /** Subtítulo del encabezado (sucursal activa, como en el original). */
  readonly nombreSucursal: string;
  /** Voz GUARDADA de la sucursal (la sesión de prueba usa la guardada, no un borrador sin guardar). */
  readonly vozId: string | null;
  readonly servicioListo: boolean;
  readonly entorno: EntornoVoz;
  readonly portalEn: HTMLElement | null;
  readonly onCerrar: () => void;
}

/** Llamada de prueba real con el agente configurado. Antes de ofrecer el botón consulta la salud del proveedor: sin credencial muestra el motivo y no simula nada. */
/** Por qué la llamada de prueba no está lista (se traduce al pintar: cambia de idioma sin volver a consultar). */
type MotivoVistaPrevia = { readonly tipo: "comprobando" | "no_activo" | "error" } | { readonly tipo: "detalle"; readonly detalle: string };

function VistaPreviaVoz({ apiBaseUrl, token, propertyId, nombreSucursal, vozId, servicioListo, entorno, portalEn, onCerrar }: VistaPreviaVozProps) {
  const t = useT(restaurantesAgenteVoz);
  const [estadoMotivo, setMotivo] = useState<MotivoVistaPrevia | null>(servicioListo ? { tipo: "comprobando" } : { tipo: "no_activo" });
  useEffect(() => {
    if (!servicioListo) return;
    let cancelado = false;
    (async () => {
      try {
        const salud = await fetchSaludVoz(fetch, apiBaseUrl, token, propertyId);
        if (!cancelado) setMotivo(salud.ok ? null : { tipo: "detalle", detalle: salud.detalle });
      } catch (err) {
        if (!cancelado) setMotivo(err instanceof VozNoDisponibleError ? { tipo: "no_activo" } : { tipo: "error" });
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [apiBaseUrl, token, propertyId, servicioListo]);

  // Pedido simulado de la ultima llamada: lo devuelve `crear_pedido` en modo preview (no existe en la base).
  const [pedidoSimulado, setPedidoSimulado] = useState<PedidoSimulado | null>(null);
  const fabrica = useMemo(
    () =>
      crearFabricaGeminiLive({
        entorno,
        crearSesion: () => {
          setPedidoSimulado(null);
          return crearSesionPreviewVoz(fetch, apiBaseUrl, token, propertyId, vozId ? { voiceId: vozId } : {});
        },
        ejecutarHerramienta: async (sesion, llamada) => {
          const r = await ejecutarHerramientaPreviewVoz(fetch, apiBaseUrl, token, propertyId, sesion, llamada.nombre, llamada.argumentos);
          if (llamada.nombre === "crear_pedido") {
            const pedido = pedidoSimuladoDe(r.resultado);
            if (pedido) setPedidoSimulado(pedido);
          }
          return r.resultado;
        },
      }),
    [entorno, apiBaseUrl, token, propertyId, vozId],
  );
  const controller = useSesionVoz(fabrica);
  const motivo =
    estadoMotivo === null
      ? null
      : estadoMotivo.tipo === "detalle"
        ? t("restaurantes.agenteVoz.vp.noDisponible", { detalle: estadoMotivo.detalle })
        : t(estadoMotivo.tipo === "comprobando" ? "restaurantes.agenteVoz.vp.comprobando" : estadoMotivo.tipo === "no_activo" ? "restaurantes.agenteVoz.vp.noActivo" : "restaurantes.agenteVoz.vp.errorSalud");
  // Chip como en el original: «Vista previa» en reposo y «● Llamada en curso» mientras dura la llamada (escuchando, pensando o hablando).
  const enCurso = t("restaurantes.agenteVoz.chip.enCurso");
  const etiquetasChip = useMemo(() => ({ escuchando: enCurso, pensando: enCurso, hablando: enCurso }), [enCurso]);
  return (
    <VistaPreviaLlamada
      controller={controller}
      nombreAgente={t("restaurantes.agenteVoz.titulo")}
      nombreSucursal={nombreSucursal}
      onCerrar={onCerrar}
      videoSrc={`${import.meta.env.BASE_URL}media/orbe-agente.mp4`}
      videoSiempre
      portalEn={portalEn}
      etiquetasChip={etiquetasChip}
      {...(motivo ? { motivoNoDisponible: motivo } : {})}
      pie={
        <>
          <Callout tone="info" role="note" data-testid="aviso-prueba" className="mx-4 mb-3">
            {t("restaurantes.agenteVoz.vp.aviso")}
          </Callout>
          {pedidoSimulado ? (
            <div className="mx-4 mb-3">
              <TarjetaPedidoSimulado pedido={pedidoSimulado} />
            </div>
          ) : null}
        </>
      }
    />
  );
}
