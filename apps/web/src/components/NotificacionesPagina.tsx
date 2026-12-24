// Pagina de notificaciones compartida por restaurantes y superadmin: vista (sin leer / todas), categoria y «Marcar todas» en una fila, y una
// lista con un renglon por aviso (titulo, severidad, texto, «Resolver» a la pantalla donde se resuelve y «Marcar leído»). Lo leido se OCULTA
// de la lista por omision; «Todas» lo muestra atenuado. Cada aviso es una fila real de `core.notification` y leerlo es estado por usuario
// en el servidor (`core.notification_read`): sobrevive a otro navegador y no apaga el aviso de otro usuario.
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Bell, CheckCheck, CircleAlert, Info, TriangleAlert } from "lucide-react";
import { Button, Card, EstadoCargando, EstadoError, EstadoVacio, NativeSelect, StatusBadge, cn, useT, useTituloBarra } from "@atiende/ui";
import type { StatusTone } from "@atiende/ui";
import { notif } from "@atiende/ui/i18n/notif";
import { NOTIFICACIONES_CAMBIO_EVENTO, anunciarCambioNotificaciones } from "../lib/useNotifications.ts";
import type { CambioNotificaciones } from "../lib/useNotifications.ts";
import { CATEGORIAS_ROTULO, SEVERIDAD_ROTULO, formatoRelativo, rotuloCategoria } from "../lib/notificaciones-presentacion.ts";
import { NotificacionesError, listarNotificaciones, marcarLeida, marcarTodasLeidas } from "../lib/notificaciones-client.ts";
import type { NotificacionFila, NotificacionSeveridad } from "../lib/notificaciones-client.ts";

export const NOTIFICACIONES_POR_PAGINA = 30;

const TONO: Readonly<Record<NotificacionSeveridad, StatusTone>> = { info: "neutral", atencion: "warning", critica: "danger" };
const ICONO = { info: Info, atencion: TriangleAlert, critica: CircleAlert } as const;
const COLOR_ICONO: Readonly<Record<NotificacionSeveridad, string>> = { info: "text-muted-foreground", atencion: "text-warning", critica: "text-destructive" };

type Vista = "sin-leer" | "todas";
type Fase = "cargando" | "error" | "listo";

export interface NotificacionesPaginaProps {
  readonly apiBaseUrl: string;
  readonly token: string;
}

export function NotificacionesPagina({ apiBaseUrl, token }: NotificacionesPaginaProps) {
  const t = useT(notif);
  useTituloBarra("Notificaciones", Bell);
  const [vista, setVista] = useState<Vista>("sin-leer");
  const [categoria, setCategoria] = useState<string | null>(null);
  const [fase, setFase] = useState<Fase>("cargando");
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [filas, setFilas] = useState<readonly NotificacionFila[]>([]);
  const [hayMas, setHayMas] = useState(false);
  const [cargandoMas, setCargandoMas] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [errorAccion, setErrorAccion] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  // Cada carga lleva un numero: una respuesta vieja (otro filtro) nunca pisa a la nueva.
  const cargaRef = useRef(0);
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const unreadRef = useRef(0);
  unreadRef.current = unreadCount;

  const cargar = useCallback(
    async (silenciosa: boolean) => {
      const mia = ++cargaRef.current;
      if (!silenciosa) {
        setFase("cargando");
        setErrorCarga(null);
      }
      try {
        const r = await listarNotificaciones(fetch, apiBaseUrl, tokenRef.current, { soloNoLeidas: vista === "sin-leer", categoria, limit: NOTIFICACIONES_POR_PAGINA });
        if (mia !== cargaRef.current) return;
        setFilas(r.notificaciones);
        setHayMas(r.notificaciones.length === NOTIFICACIONES_POR_PAGINA);
        setUnreadCount(r.unreadCount);
        setFase("listo");
        // La campana debe coincidir con lo que la pagina acaba de leer del servidor.
        anunciarCambioNotificaciones({ unreadCount: r.unreadCount, origen: "pagina" });
      } catch (err) {
        if (mia !== cargaRef.current) return;
        if (silenciosa) return;
        setErrorCarga(err instanceof NotificacionesError ? err.message : "No se pudieron cargar las notificaciones.");
        setFase("error");
      }
    },
    [apiBaseUrl, vista, categoria],
  );

  useEffect(() => {
    if (token === "") return;
    void cargar(false);
  }, [cargar, token]);

  // Llego algo nuevo (lo detecto el sondeo de la campana): se recarga la lista sin parpadeo.
  useEffect(() => {
    const alCambiar = (e: Event) => {
      const d = (e as CustomEvent<CambioNotificaciones>).detail;
      if (d?.origen === "sondeo" && typeof d.unreadCount === "number" && d.unreadCount > unreadRef.current) void cargar(true);
    };
    window.addEventListener(NOTIFICACIONES_CAMBIO_EVENTO, alCambiar);
    return () => window.removeEventListener(NOTIFICACIONES_CAMBIO_EVENTO, alCambiar);
  }, [cargar]);

  async function cargarMas() {
    const ultima = filas[filas.length - 1];
    if (!ultima || cargandoMas) return;
    setCargandoMas(true);
    setErrorAccion(null);
    try {
      const r = await listarNotificaciones(fetch, apiBaseUrl, tokenRef.current, { soloNoLeidas: vista === "sin-leer", categoria, before: ultima.createdAt, limit: NOTIFICACIONES_POR_PAGINA });
      setFilas((cur) => [...cur, ...r.notificaciones.filter((n) => !cur.some((c) => c.id === n.id))]);
      setHayMas(r.notificaciones.length === NOTIFICACIONES_POR_PAGINA);
    } catch (err) {
      setErrorAccion(err instanceof NotificacionesError ? err.message : "No se pudieron cargar más notificaciones.");
    } finally {
      setCargandoMas(false);
    }
  }

  async function leer(id: string) {
    const fila = filas.find((f) => f.id === id);
    if (!fila || fila.readAt !== null) return;
    setErrorAccion(null);
    const respaldo = { filas, unreadCount };
    // Optimista: el punto de la campana y la fila cambian al instante; si el servidor falla se revierte.
    const marca = new Date().toISOString();
    setFilas((cur) => (vista === "sin-leer" ? cur.filter((f) => f.id !== id) : cur.map((f) => (f.id === id ? { ...f, readAt: marca } : f))));
    const esperado = Math.max(0, unreadCount - 1);
    setUnreadCount(esperado);
    anunciarCambioNotificaciones({ unreadCount: esperado, origen: "pagina" });
    try {
      const real = await marcarLeida(fetch, apiBaseUrl, tokenRef.current, id);
      setUnreadCount(real);
      anunciarCambioNotificaciones({ unreadCount: real, origen: "pagina" });
    } catch (err) {
      setFilas(respaldo.filas);
      setUnreadCount(respaldo.unreadCount);
      anunciarCambioNotificaciones({ unreadCount: respaldo.unreadCount, origen: "pagina" });
      setErrorAccion(err instanceof NotificacionesError ? err.message : "No se pudo marcar como leída.");
    }
  }

  async function leerTodas() {
    if (ocupado) return;
    setOcupado(true);
    setErrorAccion(null);
    try {
      await marcarTodasLeidas(fetch, apiBaseUrl, tokenRef.current);
      anunciarCambioNotificaciones({ unreadCount: 0, origen: "pagina" });
      await cargar(false);
    } catch (err) {
      setErrorAccion(err instanceof NotificacionesError ? err.message : "No se pudieron marcar como leídas.");
    } finally {
      setOcupado(false);
    }
  }

  const sinLeerEnLista = filas.filter((f) => f.readAt === null).length;
  const leidasOcultas = vista === "sin-leer" ? 0 : filas.length - sinLeerEnLista;

  return (
    <div className="space-y-2.5">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t("notif.pagina.descripcion")}</p>
        {unreadCount > 0 && (
          <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => void leerTodas()} disabled={ocupado}>
            <CheckCheck className="size-[13px]" strokeWidth={1.75} />
            {t("notif.marcarTodas")}
          </Button>
        )}
      </div>
      <div role="group" aria-label={t("notif.pagina.filtros")} className="flex flex-wrap items-center gap-2">
        <FiltroPildora activo={vista === "sin-leer"} onClick={() => setVista("sin-leer")}>
          {t("notif.sinLeer")}
        </FiltroPildora>
        <FiltroPildora activo={vista === "todas"} onClick={() => setVista("todas")}>
          {t("notif.pagina.todas")}
        </FiltroPildora>
        <NativeSelect size="sm" wrapperClassName="w-auto" aria-label={t("notif.pagina.categoria")} value={categoria ?? ""} onChange={(e) => setCategoria(e.target.value === "" ? null : e.target.value)}>
          <option value="">{t("notif.pagina.todasCategorias")}</option>
          {Object.entries(CATEGORIAS_ROTULO).map(([clave, rotulo]) => (
            <option key={clave} value={clave}>
              {rotulo}
            </option>
          ))}
        </NativeSelect>
      </div>

      {errorAccion && (
        <p role="alert" className="text-xs text-destructive">
          {errorAccion}
        </p>
      )}

      {fase === "cargando" && <EstadoCargando variante="tarjeta" etiqueta="Cargando notificaciones…" />}
      {fase === "error" && <EstadoError titulo="No se pudieron cargar las notificaciones" mensaje={errorCarga ?? undefined} onReintentar={() => void cargar(false)} compacto />}

      {fase === "listo" && filas.length === 0 && (
        <EstadoVacio
          icon={Bell}
          titulo={t(vista === "sin-leer" && categoria === null ? "notif.pagina.vacioTitulo" : "notif.pagina.sinResultadosTitulo")}
          mensaje={t(vista === "sin-leer" && categoria === null ? "notif.pagina.vacio" : "notif.pagina.sinResultados")}
        />
      )}

      {fase === "listo" && filas.length > 0 && (
        <Card>
          <ul className="filas">
            {filas.map((n) => (
              <FilaNotificacion key={n.id} fila={n} onLeer={() => void leer(n.id)} />
            ))}
          </ul>
        </Card>
      )}

      {fase === "listo" && hayMas && (
        <div className="flex justify-center pt-1">
          <Button type="button" variant="outline" size="xs" onClick={() => void cargarMas()} disabled={cargandoMas}>
            {cargandoMas ? "Cargando…" : "Cargar más"}
          </Button>
        </div>
      )}

      {fase === "listo" && leidasOcultas > 0 && (
        <p className="pt-1 text-xs text-faint">
          {leidasOcultas} {leidasOcultas === 1 ? "aviso ya leído" : "avisos ya leídos"} en esta lista.
        </p>
      )}
    </div>
  );
}

function FiltroPildora({ activo, onClick, children }: { activo: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button type="button" size="sm" variant={activo ? "default" : "ghost"} aria-pressed={activo} onClick={onClick}>
      {children}
    </Button>
  );
}

function FilaNotificacion({ fila, onLeer }: { fila: NotificacionFila; onLeer: () => void }) {
  const Icono = ICONO[fila.severidad];
  const sinLeer = fila.readAt === null;
  const categoria = rotuloCategoria(fila.categoria);
  return (
    <li className="fila" data-testid="notificacion" data-sin-leer={sinLeer ? "true" : "false"} data-severidad={fila.severidad}>
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-3">
        <Icono aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", COLOR_ICONO[fila.severidad])} strokeWidth={1.75} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className={cn("text-ui", sinLeer ? "font-medium text-foreground" : "text-muted-foreground")}>{fila.titulo}</p>
            {fila.severidad !== "info" && (
              <StatusBadge tone={TONO[fila.severidad]} dot={false}>
                {SEVERIDAD_ROTULO[fila.severidad]}
              </StatusBadge>
            )}
          </div>
          {fila.cuerpo && <p className="mt-0.5 text-xs text-muted-foreground">{fila.cuerpo}</p>}
          <p className="mt-0.5 text-xs text-faint">{[categoria, formatoRelativo(fila.createdAt)].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {sinLeer && (
          <Button type="button" variant="ghost" size="sm" onClick={onLeer}>
            Marcar leído
          </Button>
        )}
        {fila.enlace && (
          <Button asChild variant="outline" size="sm">
            {/* Ir a donde se resuelve cuenta como atenderlo: la marca de leida viaja con el clic. */}
            <Link to={fila.enlace} onClick={onLeer}>
              Resolver
              <ArrowRight className="size-[13px]" strokeWidth={1.75} />
            </Link>
          </Button>
        )}
      </div>
    </li>
  );
}
