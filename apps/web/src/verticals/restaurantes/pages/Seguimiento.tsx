// Página pública /seguir/:codigo: el cliente ve en qué va su pedido, a qué hora llega y, solo cuando su pedido es la siguiente parada, dónde viene el repartidor.
// Sin sesión y sin nada que tocar para enterarse: arriba qué pasa y cuándo llega, después el mapa y el avance. El servidor decide qué se ve
// (apps/api/.../seguimiento.ts); al entregar, cancelar o vencer, responde que terminó y aquí se dice.
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { AtiendeWordmark, EstadoCargando, EstadoError, EstadoVacio, RegionCargando, StatusBadge, cn, useT } from "@atiende/ui";
import type { LineaMapa, PuntoMapa } from "@atiende/ui/mapa";
import { metrosRestantes, segundosParaLlegar, useRutas } from "@atiende/ui/mapa-rutas";
import { restaurantesSeguimiento } from "@atiende/ui/i18n/restaurantes/seguimiento";
import { MarcoPublico } from "../../../components/MarcoPublico.tsx";
import { horaEsMx } from "../../../lib/formato-fecha.ts";
import { useDocumentTitle } from "../../../shell/use-document-title.ts";
import { useLecturaViva, useSegundosDesde } from "../components/envivo/useLecturaViva.ts";
import { useEscritorio } from "../components/operacion/useEscritorio.ts";
import { textoAntiguedad } from "../lib/en-vivo-presentacion.ts";
import { POSICION_VIEJA_S, fetchSeguimiento, llegadaDe, pasosSeguimiento } from "../lib/seguimiento-client.ts";
import type { Seguimiento } from "../lib/seguimiento-client.ts";

const MapaBase = lazy(() => import("@atiende/ui/mapa").then((m) => ({ default: m.MapaBase })));

export const SONDEO_SEGUIMIENTO_MS = 15_000;
/** Ya terminado solo se vuelve a mirar de vez en cuando (el repartidor puede deshacer una entrega marcada por error). */
const SONDEO_TERMINADO_MS = 120_000;

/** El enlace es de una persona: que ningún buscador lo guarde (además de la cabecera del servidor). */
function useNoIndexar() {
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow, noarchive";
    document.head.append(meta);
    return () => meta.remove();
  }, []);
}

/** Puntos y recorrido (pura). Solo coordenadas que mandó el servidor. `vieja` = pasó el tope desde ese aviso, aunque el sondeo lleve rato fallando. */
export function geometriaSeguimiento(s: Seguimiento, textos: { readonly domicilio: string; readonly repartidor: string }, vieja = (s.repartidor?.ubicacion?.antiguedadS ?? 0) > POSICION_VIEJA_S): { readonly puntos: PuntoMapa[]; readonly lineas: LineaMapa[] } {
  const puntos: PuntoMapa[] = [];
  if (s.sucursal) puntos.push({ id: "restaurante", tipo: "sucursal", lat: s.sucursal.lat, lng: s.sucursal.lng, titulo: s.restaurante });
  if (s.destino) puntos.push({ id: "domicilio", tipo: "cliente", lat: s.destino.lat, lng: s.destino.lng, titulo: textos.domicilio, aproximado: s.destino.aproximado });
  const u = s.repartidor?.ubicacion;
  if (!u) return { puntos, lineas: [] };
  const atMs = Date.parse(u.recordedAt);
  puntos.push({ id: "repartidor", tipo: "repartidor", lat: u.lat, lng: u.lng, titulo: s.repartidor?.nombre ?? textos.repartidor, desactualizado: vieja, rumbo: u.rumbo, atMs });
  const lineas: LineaMapa[] = s.destino ? [{ id: "entrega", desde: { lat: u.lat, lng: u.lng }, hasta: { lat: s.destino.lat, lng: s.destino.lng }, sigueA: "repartidor", desdeMs: atMs }] : [];
  return { puntos, lineas };
}

export function SeguimientoPage({ apiBaseUrl }: { readonly apiBaseUrl: string }) {
  const { codigo = "" } = useParams<{ codigo: string }>();
  const t = useT(restaurantesSeguimiento);
  useNoIndexar();
  useDocumentTitle(t("restaurantes.seguimiento.documento"));
  const [terminado, setTerminado] = useState(false);
  const { estado, refrescar } = useLecturaViva((senal) => fetchSeguimiento(fetch, apiBaseUrl, codigo, senal), codigo, terminado ? SONDEO_TERMINADO_MS : SONDEO_SEGUIMIENTO_MS);
  const fin = estado.fase === "ok" && estado.datos.fin;
  useEffect(() => setTerminado(fin), [fin]);

  if (estado.fase === "cargando") {
    return (
      <MarcoPublico titulo={t("restaurantes.seguimiento.documento")}>
        <EstadoCargando etiqueta={t("restaurantes.seguimiento.cargando")} />
      </MarcoPublico>
    );
  }
  if (estado.fase !== "ok") {
    return (
      <MarcoPublico titulo={t("restaurantes.seguimiento.documento")}>
        <EstadoError mensaje={t("restaurantes.seguimiento.error")} onReintentar={refrescar} />
      </MarcoPublico>
    );
  }
  if (estado.datos.fin) return <MarcoPublico titulo={t("restaurantes.seguimiento.fin.titulo")} descripcion={t("restaurantes.seguimiento.fin.texto")} imagen="bolsa" />;
  return <Vista s={estado.datos.seguimiento} recibidoAt={estado.recibidoAt} sinConexion={estado.fallo} />;
}

function Vista({ s, recibidoAt, sinConexion }: { readonly s: Seguimiento; readonly recibidoAt: number; readonly sinConexion: boolean }) {
  const t = useT(restaurantesSeguimiento);
  const escritorio = useEscritorio();
  const desdeConsulta = useSegundosDesde(recibidoAt) ?? 0;
  const vieja = (s.repartidor?.ubicacion?.antiguedadS ?? 0) + desdeConsulta > POSICION_VIEJA_S;
  const { puntos, lineas } = useMemo(() => geometriaSeguimiento(s, { domicilio: t("restaurantes.seguimiento.mapa.domicilio"), repartidor: t("restaurantes.seguimiento.mapa.repartidor") }, vieja), [s, t, vieja]);
  const rutas = useRutas(lineas);
  const ruta = rutas.get("entrega");
  const faltan = ruta ? metrosRestantes(ruta).at(-1) : undefined;
  const llegada = llegadaDe(s, ruta && faltan !== undefined ? segundosParaLlegar(faltan, ruta.porCalle, ruta.velocidadMps) : null, Date.now(), desdeConsulta);
  const nombre = s.repartidor?.nombre ?? null;
  const u = s.repartidor?.ubicacion ?? null;

  const titulo = s.conProblema
    ? t("restaurantes.seguimiento.titulo.problema")
    : s.paso === "en_camino" && nombre
      ? t("restaurantes.seguimiento.titulo.en_caminoCon", { nombre })
      : t(`restaurantes.seguimiento.titulo.${s.paso}`);
  const donde = s.conProblema
    ? t("restaurantes.seguimiento.problema")
    : s.otraEntrega
      ? t("restaurantes.seguimiento.ubicacion.otra")
      : s.demostracion
      ? t("restaurantes.seguimiento.demostracion.nota")
      : s.paso !== "en_camino"
      ? t("restaurantes.seguimiento.ubicacion.antes")
      : u
        ? t("restaurantes.seguimiento.ubicacion.hace", { tiempo: textoAntiguedad(u.antiguedadS + desdeConsulta) })
        : t("restaurantes.seguimiento.ubicacion.sin");

  return (
    <main id="contenido-principal" className="mx-auto flex min-h-dvh w-full max-w-[1080px] flex-col gap-4 px-4 py-4 sm:px-6 sm:py-6" data-testid="seguimiento">
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="m-0 truncate text-base font-semibold text-foreground">{s.restaurante}</p>
          {s.sucursalNombre ? <p className="m-0 truncate text-sm text-muted-foreground">{s.sucursalNombre}</p> : null}
        </div>
        {s.demostracion ? <StatusBadge tone="info">{t("restaurantes.seguimiento.demostracion")}</StatusBadge> : null}
      </header>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <section className="flex flex-col gap-4 card p-[18px] lg:order-2">
          <div aria-live="polite">
            <h1 className="m-0 !text-left font-display text-[26px] font-semibold leading-tight text-foreground [overflow-wrap:anywhere]">{titulo}</h1>
            <p className="m-0 mt-1 text-sm text-muted-foreground" data-testid="seguimiento-donde">{donde}</p>
          </div>
          {s.conProblema ? null : <LlegadaEstimada llegada={llegada} demostracion={s.demostracion} />}
          <Avance s={s} />
          {sinConexion ? <p role="status" className="m-0 rounded-lg bg-warning-tint px-3 py-2 text-sm text-warning">{t("restaurantes.seguimiento.sinConexion")}</p> : null}
        </section>

        <div className="min-w-0 lg:order-1">
          {puntos.length > 0 ? (
            <Suspense fallback={<RegionCargando etiqueta={t("restaurantes.seguimiento.mapa")} className="min-h-80 rounded-xl border border-border bg-canvas" />}>
              <MapaBase etiqueta={t("restaurantes.seguimiento.mapa")} alto={escritorio ? "xl" : "l"} puntos={puntos} lineas={lineas} rutas={rutas} centro={s.sucursal ?? s.destino} />
            </Suspense>
          ) : (
            <EstadoVacio compacto variante="centrado" titulo={t("restaurantes.seguimiento.mapa")} mensaje={t("restaurantes.seguimiento.mapa.sin")} />
          )}
        </div>
      </div>

      <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-muted-foreground">
        <p className="m-0">{t("restaurantes.seguimiento.privacidad")}</p>
        <AtiendeWordmark markClassName="h-4 w-auto" className="[&>span]:text-sm" />
      </footer>
    </main>
  );
}

function LlegadaEstimada({ llegada, demostracion }: { readonly llegada: ReturnType<typeof llegadaDe>; readonly demostracion: boolean }) {
  const t = useT(restaurantesSeguimiento);
  const hora = "iso" in llegada ? horaEsMx(llegada.iso) : "";
  const [valor, nota] =
    llegada.tipo === "minutos"
      ? [t("restaurantes.seguimiento.llegada.minutos", { count: llegada.minutos }), t("restaurantes.seguimiento.llegada.porRuta")]
      : llegada.tipo === "hora"
        ? [t("restaurantes.seguimiento.llegada.hora", { hora }), t("restaurantes.seguimiento.llegada.delRestaurante")]
        : llegada.tipo === "retraso"
          ? [t("restaurantes.seguimiento.llegada.retraso", { hora }), t("restaurantes.seguimiento.llegada.retrasoNota")]
          : [t("restaurantes.seguimiento.llegada.sinDato"), t("restaurantes.seguimiento.llegada.sinDatoNota")];
  return (
    <div data-testid="seguimiento-llegada">
      <p className="m-0 text-xs text-muted-foreground">{t("restaurantes.seguimiento.llegada")}</p>
      <p className={cn("m-0 text-xl font-semibold tabular-nums", llegada.tipo === "sin_dato" ? "text-muted-foreground" : "text-foreground")}>{valor}</p>
      {demostracion ? null : <p className="m-0 text-xs text-muted-foreground">{nota}</p>}
    </div>
  );
}

function Avance({ s }: { readonly s: Seguimiento }) {
  const t = useT(restaurantesSeguimiento);
  return (
    <div>
      <ol className="m-0 grid list-none grid-cols-4 gap-1.5 p-0" aria-label={t("restaurantes.seguimiento.avance")}>
        {pasosSeguimiento(s.paso).map(({ id, estado }) => (
          <li key={id} aria-current={estado === "actual" ? "step" : undefined} data-estado={estado}>
            <span aria-hidden="true" className={cn("block h-1.5 rounded-full", estado === "falta" ? "bg-border" : "bg-action")} />
            <span className={cn("mt-1.5 block text-xs", estado === "actual" ? "font-semibold text-foreground" : "text-muted-foreground")}>
              {t(`restaurantes.seguimiento.paso.${id}`)}
              <span className="sr-only">, {t(`restaurantes.seguimiento.paso.${estado}`)}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="m-0 mt-3 text-xs tabular-nums text-muted-foreground">
        {t("restaurantes.seguimiento.recibido", { hora: horaEsMx(s.recibidoAt) })}
        {s.salioAt ? ` · ${t("restaurantes.seguimiento.salio", { hora: horaEsMx(s.salioAt) })}` : ""}
      </p>
    </div>
  );
}
