// Probador de conversación del Agente de WhatsApp: gemelo del probador de voz (VistaPreviaLlamada de @atiende/ui).
//  · GLOBO flotante «Probar conversación» (glifo de WhatsApp) abajo a la derecha, mismas medidas y entrada que el de voz; se oculta mientras
//    la vista previa está abierta.
//  · VISTA PREVIA a pantalla completa (fija, montada en <body>): cabecera «‹ Atrás», panel decorativo a la izquierda y el CHAT a
//    la derecha, con la forma de WhatsApp (cabecera con avatar y estado, fondo con patrón, burbujas con cola, hora y palomitas, separador de fecha,
//    agrupación, «escribiendo…», formato de texto, tarjeta del pedido simulado). Diálogo modal: foco atrapado, Escape y «Atrás» cierran.
// Conectado al agente REAL en modo preview (la lógica de simulación no cambió):
//  · el servidor corre las mismas herramientas SIN efectos: `crear_pedido` devuelve un pedido simulado PRUEBA-xxxx; nada se escribe ni se avisa a nadie;
//    el historial vive solo en el navegador;
//  · sin proveedor de IA el servidor contesta 503/429 y el chat lo dice tal cual en una burbuja del agente: nunca hay respuestas por palabras clave.
// Simular cliente, probar con los cambios sin guardar y Reiniciar viven en el encabezado. Estilos y variables --wa-* (re-tematizables): widget-whatsapp.css.
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { CheckCheck } from "lucide-react";
import { Check, RotateCcw, Send, SlidersHorizontal } from "@atiende/ui/iconos";
import { Checkbox, FormField, Selector, useT } from "@atiende/ui";
import { restaurantesPreview } from "@atiende/ui/i18n/restaurantes/preview";
import { hora24EsMx } from "../../../lib/formato-fecha.ts";
import { enviarMensajePrueba } from "../lib/agente-whatsapp-client.ts";
import type { ConfigAgenteForm, MensajePrueba } from "../lib/agente-whatsapp-client.ts";
import { fetchBranchTimezone } from "../lib/config-client.ts";
import { fetchCustomers } from "../lib/customers-client.ts";
import type { CustomerSummary } from "../lib/customers-client.ts";
import { pedidoSimuladoDe } from "../lib/voz-client.ts";
import type { PedidoSimulado } from "../lib/voz-client.ts";
import { agruparMensajes } from "./agrupar-mensajes.ts";
import { FormatoWhatsApp } from "./formato-whatsapp.tsx";
import { TarjetaPedidoSimulado } from "./TarjetaPedidoSimulado.tsx";
import { WhatsAppIcon } from "./WhatsAppIcon.tsx";
import "./widget-whatsapp.css";

interface Props {
  readonly apiBaseUrl: string;
  readonly token: string;
  readonly propertyId: string;
  /** Nombre que se muestra en el encabezado (sucursal activa). */
  readonly nombreNegocio?: string;
  /** Configuración del formulario (sin guardar): si se pasa, aparece «Probar con los cambios sin guardar» en las opciones. */
  readonly borrador?: ConfigAgenteForm;
  /** Cada vez que sube se abre el chat: otro botón de la página lleva a la misma prueba. */
  readonly abrir?: number;
}

type Mensaje =
  | { readonly id: string; readonly rol: "cliente" | "agente"; readonly texto: string; readonly hora: Date }
  | { readonly id: string; readonly rol: "sistema"; readonly texto: string; readonly hora: Date; readonly pedido: PedidoSimulado };

/** Tope del servidor (AGENTE_PREVIEW_LIMITES.maxMensajes). */
const LIMITE_MENSAJES = 40;
const CONSULTA_ESCRITORIO = "(min-width: 768px)";
const ENFOCABLES = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** `true`/`false` según el ancho de la ventana; `null` sin matchMedia (pruebas). Misma regla que la vista previa de llamada. */
function useEscritorio(): boolean | null {
  return useSyncExternalStore(
    (aviso) => {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => undefined;
      const mq = window.matchMedia(CONSULTA_ESCRITORIO);
      mq.addEventListener("change", aviso);
      return () => mq.removeEventListener("change", aviso);
    },
    () => (typeof window.matchMedia === "function" ? window.matchMedia(CONSULTA_ESCRITORIO).matches : null),
    () => null,
  );
}

/** Palomitas: una gris (enviado), dos grises (entregado) o dos azules (leído). El estado también va en texto para lectores de pantalla. */
function Palomitas({ leido, entregado }: { readonly leido: boolean; readonly entregado: boolean }) {
  const t = useT(restaurantesPreview);
  const estado = t(leido ? "restaurantes.preview.palomitas.leido" : entregado ? "restaurantes.preview.palomitas.entregado" : "restaurantes.preview.palomitas.enviado");
  return (
    <span className="wa-palomitas" data-estado={leido ? "leido" : entregado ? "entregado" : "enviado"}>
      {entregado ? <CheckCheck aria-hidden="true" strokeWidth={2.25} /> : <Check aria-hidden="true" strokeWidth={2.25} />}
      <span className="wa-solo-lectores">{estado}</span>
    </span>
  );
}

const nuevaSesion = (): string => crypto.randomUUID();
const inicial = (nombre: string): string => (nombre.trim().charAt(0) || "A").toLocaleUpperCase("es-MX");

export function WidgetWhatsApp({ apiBaseUrl, token, propertyId, nombreNegocio: nombreNegocioProp, borrador, abrir = 0 }: Props) {
  const t = useT(restaurantesPreview);
  const nombreNegocio = nombreNegocioProp ?? t("restaurantes.preview.agente");
  const [abierto, setAbierto] = useState(false);
  useEffect(() => {
    if (abrir > 0) setAbierto(true);
  }, [abrir]);
  const [opcionesAbiertas, setOpcionesAbiertas] = useState(false);
  const [sesionId, setSesionId] = useState(nuevaSesion);
  const [mensajes, setMensajes] = useState<readonly Mensaje[]>([]);
  const [borradorTexto, setBorradorTexto] = useState("");
  const [escribiendo, setEscribiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [usarBorrador, setUsarBorrador] = useState(false);
  const [clientes, setClientes] = useState<readonly CustomerSummary[]>([]);
  const [clienteId, setClienteId] = useState("");
  // Zona horaria de la sucursal para la hora de las burbujas; sin ella (o si falla) rige la de la plataforma (America/Mexico_City).
  const [zona, setZona] = useState<string | undefined>(undefined);
  const fin = useRef<HTMLDivElement | null>(null);
  const campo = useRef<HTMLInputElement | null>(null);
  const globo = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const yaAbrio = useRef(false);
  const idOpciones = useId();
  const escritorio = useEscritorio();
  // Siempre pantalla completa FIJA, montada en <body>: dentro del marco del shell (que mide lo que la página) el chat quedaba tan alto como la
  // página y la cabecera y el botón «Atrás» se salían de la ventana. Sin matchMedia (`null`) se pinta en su sitio.
  const enBody = escritorio !== null;

  // Clientes de la organización para «Simular cliente»: se piden en cada apertura.
  useEffect(() => {
    if (!abierto) return undefined;
    let cancelado = false;
    fetchCustomers(fetch, apiBaseUrl, token, propertyId, { limit: 25 })
      .then((p) => {
        if (!cancelado) setClientes(p.customers);
      })
      .catch(() => {
        if (!cancelado) setClientes([]);
      });
    return () => {
      cancelado = true;
    };
  }, [abierto, apiBaseUrl, token, propertyId]);

  useEffect(() => {
    if (!abierto) return undefined;
    let cancelado = false;
    fetchBranchTimezone(fetch, apiBaseUrl, token, propertyId)
      .then((c) => {
        if (!cancelado && c.zonaHoraria) setZona(c.zonaHoraria);
      })
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, [abierto, apiBaseUrl, token, propertyId]);

  // Scroll automático al último mensaje (suave, salvo con movimiento reducido).
  useEffect(() => {
    const reducido = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    fin.current?.scrollIntoView?.({ behavior: reducido ? "auto" : "smooth", block: "end" });
  }, [mensajes, escribiendo, error, abierto]);

  // Diálogo modal: el foco entra al campo al abrir, Escape cierra y al cerrar vuelve al globo (que reaparece al cerrar).
  const alCerrar = useRef(() => setAbierto(false));
  useEffect(() => {
    if (!abierto) {
      if (yaAbrio.current) globo.current?.focus();
      return undefined;
    }
    yaAbrio.current = true;
    campo.current?.focus();
    const alTeclear = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // La lista de Simular cliente vive en un portal: Escape con ELLA abierta (el evento nace en su lista o su selector está expandido) cierra solo la lista.
      // Se acota a este diálogo: un listbox ajeno en el documento no debe impedir cerrar el chat.
      const objetivo = e.target as HTMLElement | null;
      if (objetivo?.closest?.('[role="listbox"]') || panel.current?.querySelector('[role="combobox"][aria-expanded="true"]')) return;
      // Otro diálogo/alerta encima (p. ej. una confirmación): Escape es suyo; este chat sigue abierto.
      // Se mira el documento entero (no solo el origen del evento): el foco puede estar en <body> con la confirmación abierta.
      const otro = Array.from(document.querySelectorAll('[role="dialog"],[role="alertdialog"]')).some((d) => d !== panel.current && !panel.current?.contains(d));
      if (otro) return;
      e.stopPropagation();
      alCerrar.current();
    };
    document.addEventListener("keydown", alTeclear);
    return () => document.removeEventListener("keydown", alTeclear);
  }, [abierto]);

  // Móvil con teclado: la pantalla completa sigue al viewport visual (el teclado lo recorta) para que la barra de entrada no quede tapada.
  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    const el = panel.current;
    if (!abierto || !enBody || !vv || !el) return undefined;
    const ajustar = () => {
      el.style.setProperty("--wa-alto", `${vv.height}px`);
      el.style.setProperty("--wa-arriba", `${vv.offsetTop}px`);
    };
    ajustar();
    vv.addEventListener("resize", ajustar);
    vv.addEventListener("scroll", ajustar);
    return () => {
      vv.removeEventListener("resize", ajustar);
      vv.removeEventListener("scroll", ajustar);
    };
  }, [abierto, enBody]);

  function reiniciar() {
    setSesionId(nuevaSesion());
    setMensajes([]);
    setError(null);
    setAviso(null);
    setBorradorTexto("");
  }

  async function enviar() {
    const limpio = borradorTexto.trim();
    if (!limpio || escribiendo) return;
    // El servidor acepta hasta 40 mensajes por prueba: antes de rebasarlos se reinicia sola la conversación (sin esperar un 400 técnico).
    if (mensajes.filter((m) => m.rol !== "sistema").length + 1 > LIMITE_MENSAJES) {
      reiniciar();
      setBorradorTexto(limpio);
      setAviso(t("restaurantes.preview.limite", { n: LIMITE_MENSAJES }));
      return;
    }
    setAviso(null);
    const mio: Mensaje = { id: crypto.randomUUID(), rol: "cliente", texto: limpio, hora: new Date() };
    const antes = mensajes;
    const historial: readonly MensajePrueba[] = [...antes, mio].flatMap((m): MensajePrueba[] => (m.rol === "sistema" ? [] : [{ rol: m.rol === "cliente" ? "usuario" : "agente", texto: m.texto }]));
    setMensajes([...antes, mio]);
    setBorradorTexto("");
    setEscribiendo(true);
    setError(null);
    try {
      const r = await enviarMensajePrueba(fetch, apiBaseUrl, token, propertyId, { sesionId, mensajes: historial, clienteSimuladoId: clienteId || null, borrador: usarBorrador && borrador ? borrador : null });
      const nuevos: Mensaje[] = [mio, { id: crypto.randomUUID(), rol: "agente", texto: r.respuesta, hora: new Date() }];
      const simulado = pedidoSimuladoDe({ order: r.pedidoSimulado });
      if (simulado) nuevos.push({ id: crypto.randomUUID(), rol: "sistema", texto: t("restaurantes.preview.pedidoSimulado", { folio: simulado.folio }), hora: new Date(), pedido: simulado });
      setMensajes([...antes, ...nuevos]);
    } catch (err) {
      // El mensaje del cliente se quita para que pueda reenviarlo: el servidor no guardó nada de este turno.
      setMensajes(antes);
      setBorradorTexto(limpio);
      setError(err instanceof Error ? err.message : t("restaurantes.preview.errorProbar"));
    } finally {
      setEscribiendo(false);
    }
  }

  // Tab no sale del diálogo (foco atrapado).
  function atraparTab(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab" || !panel.current) return;
    // La lista de «Simular cliente» vive en un portal (fuera del panel) pero sus eventos burbujean hasta aquí: con ella abierta o con el foco en ella,
    // Tab es del selector (cierra la lista y sigue); no se roba el foco.
    const activo = document.activeElement as HTMLElement | null;
    if (activo?.closest?.('[role="listbox"]') || panel.current.querySelector('[role="combobox"][aria-expanded="true"]')) return;
    const items = Array.from(panel.current.querySelectorAll<HTMLElement>(ENFOCABLES));
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const primero = items[0]!;
    const ultimo = items[items.length - 1]!;
    const dentro = panel.current.contains(document.activeElement);
    if (e.shiftKey && (document.activeElement === primero || document.activeElement === panel.current || !dentro)) {
      e.preventDefault();
      ultimo.focus();
    } else if (!e.shiftKey && (document.activeElement === ultimo || !dentro)) {
      e.preventDefault();
      primero.focus();
    }
  }

  const noDisponible = error?.startsWith("No disponible") ?? false;
  const hayMensajes = mensajes.length > 0;
  const marcas = agruparMensajes(mensajes, zona);
  const estadoChat = t(escribiendo ? "restaurantes.preview.escribiendo" : "restaurantes.preview.enLinea");
  const chip = t(escribiendo ? "restaurantes.preview.chip.escribiendo" : hayMensajes ? "restaurantes.preview.chip.conversacion" : "restaurantes.preview.chip.vistaPrevia");
  // Palomitas: azules cuando el agente ya contestó después de ese mensaje; grises (entregado) mientras espera.
  const ultimoAgente = mensajes.reduce((acc, m, i) => (m.rol === "agente" ? i : acc), -1);

  const vista = (
    <div
      ref={panel}
      role="dialog"
      aria-modal="true"
      aria-label={t("restaurantes.preview.dialogo", { negocio: nombreNegocio })}
      tabIndex={-1}
      onKeyDown={atraparTab}
      className={`wa-widget wa-vista voz-aparece ${enBody ? "wa-vista--fija" : "wa-vista--marco"}`}
      data-testid="chat-whatsapp"
    >
      <header className="wa-top">
        <div className="wa-top__izq">
          <button type="button" className="wa-atras" onClick={() => setAbierto(false)} aria-label={t("restaurantes.preview.atrasAria")} data-testid="cerrar-chat-whatsapp">
            {t("restaurantes.preview.atras")}
          </button>
          <span className="wa-top__sep" aria-hidden="true">
            |
          </span>
          <div className="wa-top__titulo">
            <p>{t("restaurantes.preview.agente")}</p>
            <p>{nombreNegocio}</p>
          </div>
        </div>
        <div className="wa-top__der">
          <button type="button" className="wa-icono" onClick={reiniciar} disabled={escribiendo} aria-label={t("restaurantes.preview.reiniciar")} title={t("restaurantes.preview.reiniciar")} data-testid="reiniciar-prueba">
            <RotateCcw aria-hidden="true" strokeWidth={1.75} />
          </button>
          <button type="button" className="wa-icono" onClick={() => setOpcionesAbiertas((v) => !v)} aria-expanded={opcionesAbiertas} aria-controls={idOpciones} aria-label={t("restaurantes.preview.opciones")} title={t("restaurantes.preview.opciones")}>
            <SlidersHorizontal aria-hidden="true" strokeWidth={1.75} />
          </button>
          <span data-testid="chip-estado" className="wa-chip" data-activo={escribiendo || hayMensajes ? "true" : undefined}>
            {chip}
          </span>
        </div>
      </header>

      {opcionesAbiertas ? (
        <div id={idOpciones} className="wa-opciones" role="group" aria-label={t("restaurantes.preview.opciones")}>
          <FormField label={t("restaurantes.preview.simularCliente")} {...(hayMensajes ? { hint: t("restaurantes.preview.simularAyuda") } : {})}>
            <Selector value={clienteId} onChange={(e) => setClienteId(e.target.value)} disabled={hayMensajes}>
              <option value="">{t("restaurantes.preview.clienteNuevo")}</option>
              {clientes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name ?? t("restaurantes.preview.sinNombre")} · {t("restaurantes.preview.pedidos", { count: c.orderCount })}
                </option>
              ))}
            </Selector>
          </FormField>
          {borrador ? <Checkbox label={t("restaurantes.preview.conBorrador")} checked={usarBorrador} onChange={(e) => setUsarBorrador(e.target.checked)} /> : null}
        </div>
      ) : null}

      <div className="wa-cuerpo-vista">
        <aside className="wa-lateral">
          <span className="wa-lateral__logo">
            <WhatsAppIcon />
          </span>
          <p className="wa-lateral__titulo">{t(hayMensajes ? "restaurantes.preview.enCurso" : "restaurantes.preview.sinConversacion")}</p>
          <p className="wa-lateral__texto" aria-hidden="true">{t("restaurantes.preview.lateral")}</p>
        </aside>

        <section className="wa-chat" aria-label={t("restaurantes.preview.chat")}>
          <div className="wa-chat__cabecera">
            <span className="wa-avatar" aria-hidden="true">
              {inicial(nombreNegocio)}
            </span>
            <div className="wa-chat__cabecera-texto">
              <p className="wa-chat__nombre">{nombreNegocio}</p>
              <p className="wa-chat__estado">{t("restaurantes.preview.estadoPrueba", { estado: estadoChat })}</p>
            </div>
          </div>

          <div className="wa-cuerpo" role="log" aria-live="polite" aria-relevant="additions" aria-label={t("restaurantes.preview.conversacion")}>
            {!hayMensajes && !error ? (
              <div className="wa-vacio">
                <p>
                  {t("restaurantes.preview.vacio", { negocio: nombreNegocio })}
                </p>
              </div>
            ) : null}

            {mensajes.map((m, i) => {
              const { primero, separador } = marcas[i]!;
              const sep = separador ? (
                <div className="wa-fecha" key={`f-${m.id}`}>
                  <span>{separador}</span>
                </div>
              ) : null;
              if (m.rol === "sistema") {
                return (
                  <div key={m.id} className="wa-sistema">
                    {sep}
                    <span className="wa-sistema__pildora">{m.texto}</span>
                    <div className="wa-sistema__tarjeta">
                      <TarjetaPedidoSimulado pedido={m.pedido} compacta />
                    </div>
                  </div>
                );
              }
              const pie = (
                <span className="wa-hora">
                  {hora24EsMx(m.hora, zona)}
                  {m.rol === "cliente" ? <Palomitas entregado leido={i < ultimoAgente} /> : null}
                </span>
              );
              return (
                <div key={m.id} className="wa-grupo">
                  {sep}
                  <div className={`wa-fila wa-fila--${m.rol}`} data-primero={primero ? "true" : undefined}>
                    <div className={`wa-burbuja wa-burbuja--${m.rol}`} data-cola={primero ? "true" : undefined}>
                      <span className="wa-solo-lectores">{t(m.rol === "cliente" ? "restaurantes.preview.lector.cliente" : "restaurantes.preview.lector.agente")}</span>
                      <FormatoWhatsApp texto={m.texto} fin={pie} />
                    </div>
                  </div>
                </div>
              );
            })}

            {escribiendo ? (
              <div className="wa-fila wa-fila--agente" role="status" data-primero="true">
                <span className="wa-solo-lectores">{t("restaurantes.preview.agenteEscribiendo")}</span>
                <div className="wa-escribiendo wa-burbuja--agente" data-cola="true" aria-hidden="true">
                  <span className="wa-punto" />
                  <span className="wa-punto" />
                  <span className="wa-punto" />
                </div>
              </div>
            ) : null}

            {aviso ? (
              <div className="wa-sistema" role="status" data-testid="aviso-limite">
                <span className="wa-sistema__pildora">{aviso}</span>
              </div>
            ) : null}

            {error ? (
              <div className="wa-fila wa-fila--agente" role="alert" data-testid="error-prueba" data-primero="true">
                <div className="wa-burbuja wa-burbuja--agente wa-burbuja--error" data-cola="true">
                  <span>{t(noDisponible ? "restaurantes.preview.noPuedoContestar" : "restaurantes.preview.fallo")}</span>
                  <span className="wa-burbuja__detalle">{error}</span>
                </div>
              </div>
            ) : null}
            <div ref={fin} />
          </div>

          <form
            className="wa-barra"
            onSubmit={(e) => {
              e.preventDefault();
              void enviar();
            }}
          >
            <input ref={campo} className="wa-campo" aria-label={t("restaurantes.preview.mensajeAria")} maxLength={1000} value={borradorTexto} placeholder={t("restaurantes.preview.mensaje")} onChange={(e) => setBorradorTexto(e.target.value)} disabled={escribiendo} autoComplete="off" />
            <button type="submit" className="wa-enviar" aria-label={t("restaurantes.preview.enviar")} disabled={escribiendo || borradorTexto.trim() === ""}>
              <Send aria-hidden="true" strokeWidth={2} />
            </button>
          </form>
        </section>
      </div>
    </div>
  );

  const destino = enBody ? document.body : null;

  return (
    <>
      {/* En su lugar, al final de la página: flotando tapaba los renglones y las tarjetas. */}
      {abierto ? null : (
        <div className="wa-widget flex justify-end pt-3">
          <button
            ref={globo}
            type="button"
            className="globo-whatsapp"
            data-testid="globo-whatsapp"
            aria-label={t("restaurantes.preview.globoAria")}
            onClick={() => setAbierto(true)}
          >
            <span className="globo-whatsapp__logo" aria-hidden="true">
              <WhatsAppIcon />
            </span>
            <span>{t("restaurantes.preview.globo")}</span>
          </button>
        </div>
      )}
      {abierto ? (destino ? createPortal(vista, destino) : vista) : null}
    </>
  );
}
