// Pagina PUBLICA /demo/:orgSlug (R-19): chat estilo WhatsApp conectado al MISMO agente real que atiende el WhatsApp
// de la sucursal, sin Meta. Cada mensaje llama a POST /v1/restaurantes/demo/:orgSlug/mensaje; el pedido que tome el agente se
// crea con el motor real y aparece en el panel de cocina, y una escalacion abre un handoff real en Conversaciones.
// Nunca hay respuestas simuladas: sin agente (o sin demo cargada) el estado es honesto y el chat no se muestra.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import { RotateCcw, Send } from "@atiende/ui/iconos";
import { AtiendeWordmark, Button, Callout, EstadoCargando, EstadoError, EstadoVacio, ImagenPase, Input, NativeSelect, useT } from "@atiende/ui";
import { Ticket } from "@atiende/ui/plan/Ticket";
import { restaurantesPublicas } from "@atiende/ui/i18n/restaurantes/publicas";
import { crearClienteDemo, DemoError, nuevaSesionDemo, type EstadoDemo, type PedidoDemo } from "./demo-client.ts";
import { useMetaPublica } from "../../../lib/meta-publica.ts";

interface Burbuja {
  readonly id: number;
  readonly de: "cliente" | "agente";
  readonly texto: string;
  readonly hora: string;
  /** Se aviso a una persona del equipo (handoff abierto). */
  readonly escalado?: boolean;
  /** Pedido que el servidor ya guardo en este turno: de ahi sale el ticket, nunca de lo que se dijo en la conversacion. */
  readonly pedido?: PedidoDemo;
}

// Lo que un comensal diria en WhatsApp: llenan el cuadro, no se envian. En espanol, como el resto de la conversacion con el agente.
const EJEMPLOS = ["Hola, ¿qué me recomienda?", "¿Me comparte el menú?", "Quiero hacer un pedido para recoger"] as const; // i18n-ignorar: mensaje al agente

const pesos = (n: number) => new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(n);
/** Hasta dos iniciales de las palabras significativas del nombre ("Los Taquitos de PM" -> "TP"). */
export function iniciales(nombre: string): string {
  const palabras = nombre.split(/\s+/).filter((p) => p.length > 0 && !/^(los|las|el|la|de|del|y)$/i.test(p));
  return palabras.slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "R";
}
const hora = () => new Intl.DateTimeFormat("es-MX", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "America/Merida" }).format(new Date());

export function DemoWhatsAppPage({ apiBaseUrl, orgSlug }: { apiBaseUrl: string; orgSlug: string }) {
  const t = useT(restaurantesPublicas);
  useMetaPublica({ titulo: "Demo de WhatsApp", descripcion: "Conversación de demostración con el agente de WhatsApp.", indexable: false });
  const cliente = useMemo(() => crearClienteDemo(apiBaseUrl, orgSlug), [apiBaseUrl, orgSlug]);
  const [estado, setEstado] = useState<EstadoDemo | "cargando" | "error">("cargando");
  const [sesion, setSesion] = useState(() => nuevaSesionDemo());
  const [sucursal, setSucursal] = useState("");
  const [burbujas, setBurbujas] = useState<readonly Burbuja[]>([]);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviados, setEnviados] = useState(0);
  const siguienteId = useRef(1);
  const fin = useRef<HTMLDivElement | null>(null);
  const campo = useRef<HTMLInputElement | null>(null);

  const cargar = useCallback(() => {
    setEstado("cargando");
    cliente
      .estado()
      .then((e) => {
        setEstado(e);
        // El chat abre en la sucursal de la fase 1 (T7) si el servidor la ofrece; no pisa una eleccion ya hecha.
        const predeterminada = e.sucursales.find((s) => s.slug === e.sucursal_predeterminada)?.slug;
        if (predeterminada) setSucursal((actual) => actual || predeterminada);
      })
      .catch(() => setEstado("error"));
  }, [cliente]);
  useEffect(cargar, [cargar]);

  useEffect(() => {
    fin.current?.scrollIntoView?.({ block: "end" });
  }, [burbujas]);

  const nueva = () => {
    setSesion(nuevaSesionDemo());
    setBurbujas([]);
    setEnviados(0);
    setAviso(null);
  };

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const mensaje = texto.trim();
    if (!mensaje || enviando || typeof estado !== "object") return;
    setAviso(null);
    setEnviando(true);
    setTexto("");
    setBurbujas((b) => [...b, { id: siguienteId.current++, de: "cliente", texto: mensaje, hora: hora() }]);
    try {
      const r = await cliente.enviar({ sessionId: sesion, mensaje, sucursal: sucursal || undefined });
      setEnviados((n) => n + 1);
      setBurbujas((b) => [...b, { id: siguienteId.current++, de: "agente", texto: r.respuesta, hora: hora(), escalado: r.escalado, pedido: r.pedido ?? undefined }]);
    } catch (err) {
      // Solo los topes traen un mensaje escrito para quien usa la demo; lo demas puede ser tecnico y se dice en claro.
      setAviso(err instanceof DemoError && err.status === 429 ? err.message : t("restaurantes.publicas.demo.errorEnvio"));
      // El mensaje no se perdio: vuelve al cuadro para reenviarlo.
      setTexto(mensaje);
      setBurbujas((b) => b.slice(0, -1));
    } finally {
      setEnviando(false);
    }
  };

  const disponible = typeof estado === "object" && estado.disponible ? estado : null;
  const restante = disponible ? Math.max(0, disponible.limites.mensajes_por_sesion - enviados) : null;
  const nombre = typeof estado === "object" ? estado.restaurante?.nombre : undefined;

  const pedido = burbujas.findLast((b) => b.pedido)?.pedido;
  const ticket = (p: PedidoDemo, animar = false) => (
    <Ticket
      titulo={t("restaurantes.publicas.demo.ticket")}
      renglones={(p.renglones ?? []).map((x, i) => ({ id: `${p.id}-${i}`, cantidad: x.cantidad, nombre: x.nombre, importe: pesos(x.importe) }))}
      total={{ etiqueta: t("restaurantes.publicas.demo.ticketTotal"), valor: pesos(p.total) }}
      nota={t("restaurantes.publicas.demo.ticketNota")}
      animar={animar}
    />
  );

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <AtiendeWordmark markClassName="h-5 w-auto" className="shrink-0 [&>span]:text-lg [&>span]:leading-5" />
          <h1 className="min-w-0 truncate text-sm font-semibold tracking-tight">{[t("restaurantes.publicas.demo.titulo"), nombre].filter(Boolean).join(" · ")}</h1>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-4 sm:px-6">
        {estado === "cargando" && <EstadoCargando />}
        {estado === "error" && <EstadoError mensaje={t("restaurantes.publicas.demo.errorCarga")} onReintentar={cargar} />}
        {/* `estado.mensaje` no se pinta: lo escribe el servidor y puede traer texto tecnico. */}
        {typeof estado === "object" && !estado.disponible && <EstadoVacio imagen="conversacion" titulo={t("restaurantes.publicas.demo.noDisponible")} mensaje={t("restaurantes.publicas.demo.noDisponibleNota")} accion={<Button asChild><Link to="/restaurantes/registro">{t("restaurantes.publicas.demo.crear")}</Link></Button>} />}
        {disponible && (
          <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start lg:gap-6">
          <section aria-label={t("restaurantes.publicas.demo.conversacion")} className="flex h-[calc(100vh-7.5rem)] min-h-[28rem] flex-col overflow-hidden card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="grid size-8 place-items-center rounded-full bg-muted text-xs font-semibold" aria-hidden="true">
                  {iniciales(disponible.restaurante?.nombre ?? "")}
                </span>
                <div>
                  <p className="text-sm font-medium leading-tight">{disponible.restaurante?.nombre ?? t("restaurantes.publicas.demo.restaurante")}</p>
                  <p className="text-xs text-muted-foreground">{t("restaurantes.publicas.demo.asistente")}</p>
                </div>
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <label className="sr-only" htmlFor="demo-sucursal">
                  {t("restaurantes.publicas.demo.sucursal")}
                </label>
                <NativeSelect id="demo-sucursal" className="min-w-0" value={sucursal} onChange={(e) => setSucursal(e.target.value)} disabled={burbujas.length > 0}>
                  <option value="">{t("restaurantes.publicas.demo.general")}</option>
                  {disponible.sucursales.map((s) => (
                    <option key={s.slug} value={s.slug}>
                      {s.nombre}
                    </option>
                  ))}
                </NativeSelect>
                <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={nueva} disabled={enviando}>
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  {t("restaurantes.publicas.demo.nueva")}
                </Button>
              </div>
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto bg-muted/40 p-3" aria-live="polite" aria-label={t("restaurantes.publicas.demo.mensajes")}>
              {burbujas.length === 0 && (
                <div className="mx-auto grid max-w-sm justify-items-center gap-4 pt-6 text-center">
                  <p className="text-sm text-muted-foreground">{t("restaurantes.publicas.demo.empieza")}</p>
                  <div role="group" aria-label={t("restaurantes.publicas.demo.ejemplos")} className="flex flex-wrap justify-center gap-2">
                    {EJEMPLOS.map((ej) => (
                      <button
                        key={ej}
                        type="button"
                        className="chip min-h-11"
                        onClick={() => {
                          setTexto(ej);
                          campo.current?.focus();
                        }}
                      >
                        {ej}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {burbujas.map((b) => (
                <div key={b.id} className={b.de === "cliente" ? "flex flex-col items-end" : "flex flex-col items-start gap-2"}>
                  <div className={`max-w-[85%] rounded-xl px-3 py-2 text-sm ${b.de === "cliente" ? "bg-primary text-primary-foreground" : "border border-border bg-card"}`}>
                    <p className="whitespace-pre-wrap break-words">{b.texto}</p>
                    <p className={`mt-1 text-right text-xs ${b.de === "cliente" ? "text-primary-foreground/80" : "text-muted-foreground"}`}>{b.hora}</p>
                  </div>
                  {/* Desde 1024 px el ticket va al lado, siempre a la vista. */}
                  {b.pedido ? <div className="w-full max-w-[320px] lg:hidden">{ticket(b.pedido)}</div> : null}
                  {b.escalado && <p className="max-w-[85%] text-xs text-muted-foreground">{t("restaurantes.publicas.demo.escalado")}</p>}
                </div>
              ))}
              {enviando && <p className="text-xs text-muted-foreground">{t("restaurantes.publicas.demo.escribiendo")}</p>}
              <div ref={fin} />
            </div>

            {aviso && (
              <div className="border-t border-border px-3 pt-2">
                <Callout tone="danger" onDismiss={() => setAviso(null)}>
                  {aviso}
                </Callout>
              </div>
            )}
            <form onSubmit={enviar} className="flex items-center gap-2 border-t border-border p-3">
              <label className="sr-only" htmlFor="demo-mensaje">
                {t("restaurantes.publicas.demo.mensaje")}
              </label>
              <Input id="demo-mensaje" ref={campo} value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={disponible.limites.caracteres_por_mensaje} placeholder={t("restaurantes.publicas.demo.escriba")} autoComplete="off" readOnly={enviando} disabled={restante === 0} />
              <Button type="submit" size="sm" disabled={enviando || !texto.trim() || restante === 0}>
                <Send className="size-3.5" aria-hidden="true" />
                {t("restaurantes.publicas.demo.enviar")}
              </Button>
            </form>
            <p className="px-3 pb-2 text-xs text-muted-foreground">
              {restante === 0 ? t("restaurantes.publicas.demo.tope") : t("restaurantes.publicas.demo.restantes", { n: restante ?? 0 })} {t("restaurantes.publicas.demo.noSale")}
            </p>
          </section>
          <aside className="hidden lg:block" aria-live="polite">
            {pedido ? (
              <div key={pedido.id}>{ticket(pedido, true)}</div>
            ) : (
              <div className="grid justify-items-center gap-2 px-4 pt-16 text-center">
                <ImagenPase nombre="comanda" tamano={120} />
                <p className="m-0 text-ui text-muted-foreground">{t("restaurantes.publicas.demo.ticketEspera")}</p>
              </div>
            )}
          </aside>
          </div>
        )}
      </main>
    </div>
  );
}
