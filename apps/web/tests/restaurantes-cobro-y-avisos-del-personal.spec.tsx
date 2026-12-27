// @vitest-environment jsdom
//
// Transferencias (insignia, confirmación, filtro), formas de pago en todos los rótulos, cobro y aviso de pedido nuevo del repartidor, retomar y mensajes
// nuevos en Conversaciones, y los ajustes de avisos. `fetch` simulado por ruta; se afirma la petición exacta y lo que ve la persona.
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { construirTicketCocina } from "@atiende/ui";
import { etiquetaFormaPago } from "../src/verticals/restaurantes/cfo/formato.ts";
import { AvisoEnCaminoTarjeta } from "../src/verticals/restaurantes/components/AvisoEnCaminoTarjeta.tsx";
import { useSilencioWhatsapp } from "../src/verticals/restaurantes/components/SilencioWhatsapp.tsx";
import { CobroEntrega } from "../src/verticals/restaurantes/components/chofer/CobroEntrega.tsx";
import { PedidoDetalle } from "../src/verticals/restaurantes/components/pedidos/PedidoDetalle.tsx";
import { etiquetaFormaPagoComanda, textoParaPos } from "../src/verticals/restaurantes/lib/pos-comandas-client.ts";
import type { ComandaWire } from "../src/verticals/restaurantes/lib/pos-comandas-client.ts";
import { ConversacionesPage } from "../src/verticals/restaurantes/pages/Conversaciones.tsx";
import { PedidosPage } from "../src/verticals/restaurantes/pages/Pedidos.tsx";
import { RepartidorPedidosView } from "../src/verticals/restaurantes/pages/Repartidor.tsx";
import type { RestaurantesShellContext } from "../src/verticals/restaurantes/RestaurantesShell.tsx";
import { changeValue, click, flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";
import { prepararJsdomParaRadix } from "./test-utils/seleccionar.tsx";

beforeAll(prepararJsdomParaRadix);
vi.mock("@atiende/ui/mapa", () => ({ MapaBase: () => <figure data-testid="mapa-doble" /> }));

const CTX: RestaurantesShellContext = { apiBaseUrl: "https://api.test", token: "tok", propertyId: "prop-1", orgSlug: "demo", role: "owner", staffFullName: "Ana", staffEmail: "ana@example.com" };
const CONEXION = { apiBaseUrl: "https://api.test", token: "tok", propertyId: "prop-1" };
type Llamada = { readonly metodo: string; readonly ruta: string; readonly cuerpo: unknown };
let rendered: RenderedComponent | undefined;
let llamadas: Llamada[];

function servir(respuesta: (l: Llamada) => unknown): void {
  llamadas = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const l: Llamada = { metodo: init?.method ?? "GET", ruta: String(url).replace("https://api.test/v1/restaurantes/prop-1", ""), cuerpo: init?.body ? JSON.parse(String(init.body)) : undefined };
      llamadas.push(l);
      const cuerpo = respuesta(l);
      const ok = cuerpo !== undefined;
      return { ok, status: ok ? 200 : 404, json: async () => cuerpo ?? { message: "No existe" }, text: async () => JSON.stringify(cuerpo ?? {}) } as unknown as Response;
    }),
  );
}
async function esperar(ms = 0): Promise<void> {
  await act(async () => {
    if (ms > 0) await vi.advanceTimersByTimeAsync(ms);
    await flushMicrotasks();
    await flushMicrotasks();
  });
}
const boton = (texto: string): HTMLElement => {
  const b = Array.from(document.querySelectorAll<HTMLElement>("button")).find((x) => x.textContent?.trim() === texto);
  if (!b) throw new Error(`no hay botón «${texto}»`);
  return b;
};
const texto = (): string => document.body.textContent ?? "";

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const PEDIDO = {
  id: "ord-1", orderNumber: 1010, propertyId: "prop-1", branch: "Centro", customerId: null, customerName: "Marta Prueba", customerPhone: "•••• 0101", customerAddress: "Calle 1", total: 250, status: "preparando",
  items: [], source: "whatsapp", notes: null, paymentMethod: "transferencia", pagoTransferenciaEstado: "por_verificar", createdAt: "2026-12-24T18:00:00.000Z", assignedRepartidorId: null, estimatedDeliveryAt: null, incidentNote: null, canal: "domicilio",
};

describe("transferencias en Pedidos", () => {
  it("el enlace de Inicio abre el filtro; «No llegó» pide confirmación, manda el POST y la fila sale de la lista", async () => {
    window.history.replaceState(null, "", "/restaurantes/demo/pedidos?filtro=transferencia");
    let pedidos = [PEDIDO];
    servir(({ ruta, metodo }) => {
      if (metodo === "POST" && ruta.endsWith("/orders/ord-1/pago-transferencia/no-llego")) {
        pedidos = [];
        return { estado: "no_llego", anterior: "por_verificar" };
      }
      return ruta.includes("transferencia=por_verificar") ? { orders: pedidos, nextCursor: null } : ruta.includes("/admin/orders?") ? { orders: [], nextCursor: null } : undefined;
    });
    rendered = renderComponent(<MemoryRouter><PedidosPage {...CTX} /></MemoryRouter>);
    await esperar();
    expect(texto()).toContain("Marta Prueba");
    expect(document.querySelector('[data-testid="transferencia-ord-1"]')?.textContent).toBe("Transferencia por verificar");
    click(boton("No llegó"));
    await esperar();
    expect(texto()).toContain("¿Marcar que los $250.00 no llegaron?");
    expect(llamadas.some((l) => l.metodo === "POST")).toBe(false);
    click(boton("Sí, no llegó"));
    await esperar();
    expect(llamadas.filter((l) => l.metodo === "POST" && l.ruta.includes("pago-transferencia")).map((l) => l.ruta)).toEqual(["/admin/orders/ord-1/pago-transferencia/no-llego"]);
    await esperar();
    expect(texto()).toContain("No hay transferencias por verificar");
  });

  it("detalle: verificar cambia la insignia y deja corregir", async () => {
    servir(({ ruta, metodo }) => (metodo === "POST" && ruta.endsWith("/verificar") ? { estado: "verificado", anterior: "por_verificar" } : ruta === "/admin/orders/ord-1" ? { order: { ...PEDIDO, canal: "recoger" } } : undefined));
    rendered = renderComponent(<PedidoDetalle {...CONEXION} orderId="ord-1" repartidores={[]} onVolver={() => undefined} onSelect={() => undefined} onHistorial={() => undefined} />);
    await esperar();
    expect(texto()).toContain("El cliente dice que ya transfirió");
    click(boton("Verificada"));
    await esperar();
    click(boton("Sí, ya llegó"));
    await esperar();
    expect(document.querySelector('[data-testid="transferencia-ord-1"]')?.textContent).toBe("Transferencia verificada");
    expect(boton("Corregir: no llegó")).toBeTruthy();
  });

  it("«Listo» a domicilio manda el POST y no cambia el estado visible", async () => {
    let listoAt: string | null = null;
    servir(({ ruta, metodo }) => {
      if (metodo === "POST" && ruta.endsWith("/listo")) {
        listoAt = "2026-12-24T18:20:00.000Z";
        return { yaAplicado: false, listoAt };
      }
      return ruta.includes("status=preparando") ? { orders: [{ ...PEDIDO, paymentMethod: "efectivo", pagoTransferenciaEstado: null, listoAt }], nextCursor: null } : ruta.includes("/admin/orders?") ? { orders: [], nextCursor: null } : undefined;
    });
    rendered = renderComponent(<MemoryRouter><PedidosPage {...CTX} /></MemoryRouter>);
    await esperar();
    click(document.querySelector('[aria-label="Marcar listo el pedido de Marta Prueba"]')!);
    await esperar();
    await esperar();
    expect(llamadas.some((l) => l.metodo === "POST" && l.ruta === "/admin/orders/ord-1/listo")).toBe(true);
    expect(document.querySelector('[data-testid="estado-ord-1"]')?.textContent).toBe("Preparando");
    expect(document.querySelector('[data-testid="listo-ord-1"]')?.textContent).toContain("Listo desde las");
    expect(document.querySelector('[aria-label="Marcar listo el pedido de Marta Prueba"]')).toBeNull();
  });
});

describe("la forma de pago se dice igual en todos los rótulos", () => {
  const comanda = (formaPago: string): ComandaWire => ({ orderId: "ord-1", comanda: { sucursal: "T1", tipo: "recoger", cliente: { nombre: "A", telefono: "1" }, formaPago, items: [] } }) as unknown as ComandaWire;
  const ticket = (paymentMethod: "efectivo" | "tarjeta" | "transferencia" | null): string => construirTicketCocina({ ...PEDIDO, paymentMethod } as never).formaPago;
  it.each([
    ["efectivo", "Efectivo"],
    ["tarjeta", "Tarjeta"],
    ["transferencia", "Transferencia"],
  ] as const)("%s", (forma, etiqueta) => {
    expect(etiquetaFormaPagoComanda(forma)).toBe(etiqueta);
    expect(textoParaPos(comanda(forma))).toContain(`Forma de pago: ${etiqueta}`);
    expect(etiquetaFormaPago(forma)).toBe(etiqueta);
    expect(ticket(forma)).toBe(etiqueta);
  });
  it("sin dato nunca se convierte en «Efectivo»", () => {
    expect(etiquetaFormaPagoComanda("otra")).toBe("Forma de pago sin registrar");
    expect(textoParaPos(comanda("otra"))).toContain("Forma de pago: Sin registrar");
    expect(etiquetaFormaPago("sin_dato")).toBe("Sin dato");
    expect(ticket(null)).toBe("Por definir");
  });
});

describe("pantalla del repartidor", () => {
  it.each([
    [{ forma: "efectivo", total: 180, pagaCon: 500 }, ["Cobra al entregar", "$180.00", "Paga con $500.00: lleva $320.00 de cambio"]],
    [{ forma: "efectivo", total: 180, pagaCon: 180 }, ["Paga exacto: no necesitas cambio"]],
    [{ forma: "tarjeta", total: 180 }, ["Tarjeta · lleva la terminal"]],
    [{ forma: "transferencia", total: 180, transferencia: "verificado" }, ["Ya está pagado: no cobres"]],
    [{ forma: "transferencia", total: 180, transferencia: "por_verificar" }, ["Pregunta antes de entregar", "todavía no confirma esta transferencia"]],
    [{ forma: "transferencia", total: 180, transferencia: "no_llego" }, ["La transferencia no ha llegado"]],
    [{ forma: null, total: 180 }, ["Forma de pago sin registrar"]],
  ] as const)("cobro %#", (props, partes) => {
    rendered = renderComponent(<CobroEntrega {...props} />);
    for (const p of partes) expect(texto()).toContain(p);
  });

  it("se actualiza sola cada 20 s; el pedido nuevo suena, se anuncia y se marca; con el sonido apagado no suena", async () => {
    vi.useFakeTimers();
    const tonos = vi.fn();
    vi.stubGlobal("AudioContext", class { currentTime = 0; destination = {}; createOscillator() { tonos(); return { frequency: {}, connect: (x: unknown) => x, start() {}, stop() {} }; } createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (x: unknown) => x }; } close() { return Promise.resolve(); } });
    const entrega = (id: string, nombre: string) => ({ ...PEDIDO, id, customerName: nombre, orderNumber: null, status: "en_camino", paymentMethod: "efectivo", pagaCon: 300, indicacionesEntrega: "Portón verde" });
    let orders = [entrega("e-1", "Primero")];
    servir(({ ruta }) => (ruta === "/repartidor/orders" ? { orders } : undefined));
    rendered = renderComponent(<RepartidorPedidosView {...CONEXION} />);
    await esperar();
    expect(texto()).toContain("Cómo llegar: Portón verde");
    expect(texto()).not.toContain("Tienes un pedido nuevo");
    orders = [entrega("e-2", "Segundo"), ...orders];
    await esperar(20_000);
    expect(texto()).toContain("Tienes un pedido nuevo");
    expect(tonos).toHaveBeenCalled();
    click(boton("Entendido"));
    expect(texto()).not.toContain("Tienes un pedido nuevo");
    click(document.querySelector('[role="switch"][aria-label="Sonido al recibir un pedido"]')!);
    tonos.mockClear();
    orders = [entrega("e-3", "Tercero"), ...orders];
    await esperar(20_000);
    expect(texto()).toContain("Tienes un pedido nuevo");
    expect(tonos).not.toHaveBeenCalled();
  });
});

describe("Conversaciones", () => {
  const COBERTURA = { sinCobertura: true, turnosVigentes: [], guardia: [] };
  const item = (id: string, actividadEn: string) => ({ canal: "whatsapp", conversationId: id, telefono: null, vistaPrevia: `mensaje de ${id}`, actividadEn, estado: "tomada", handoffId: `h-${id}`, motivo: null, solicitadaEn: null, tomadaPor: "u", tomadaPorNombre: "Ana", resultadoVoz: null, escalacion: null });
  const detalle = (mensajes: string[]) => ({ canal: "whatsapp", conversationId: "c-1", transcripcionDisponible: true, mensajes: mensajes.map((t) => ({ rol: "cliente", texto: t, creadoEn: null })), handoff: { handoffId: "h-c-1", estado: "tomada", solicitadoPor: "staff", motivo: null, solicitadaEn: "", tomadaPor: "u", tomadaPorNombre: "Ana" }, notas: [] });

  it("el hilo y la lista se actualizan solos, sin perder lo que la persona escribe, y la otra conversación avisa mensaje nuevo", async () => {
    vi.useFakeTimers();
    let items = [item("c-1", "2026-12-24T18:00:00Z"), item("c-2", "2026-12-24T17:00:00Z")];
    let mensajes = ["hola"];
    servir(({ ruta }) => (ruta.endsWith("/retomar") ? { puede: false, motivo: "ventana_abierta", mensaje: "x", vistaPrevia: "x" } : ruta.includes("/conversaciones/whatsapp/") ? detalle(mensajes) : { disponible: true, total: 2, nextOffset: null, cobertura: COBERTURA, items }));
    rendered = renderComponent(<ConversacionesPage {...CTX} />);
    await esperar();
    click(document.querySelector("[aria-label='Conversaciones'] li button")!);
    await esperar();
    const area = document.querySelector("textarea")!;
    changeValue(area, "Voy a revi");
    mensajes = ["hola", "¿sigue ahí?"];
    items = [item("c-2", "2026-12-24T18:05:00Z"), item("c-1", "2026-12-24T18:04:00Z")];
    await esperar(20_000);
    expect(texto()).toContain("¿sigue ahí?");
    expect(document.querySelector("textarea")).toBe(area);
    expect(area.value).toBe("Voy a revi");
    const filas = Array.from(document.querySelectorAll("[aria-label='Conversaciones'] li")).map((f) => f.textContent ?? "");
    expect(filas.find((f) => f.includes("mensaje de c-2"))).toContain("Mensaje nuevo");
    expect(filas.find((f) => f.includes("mensaje de c-1"))).not.toContain("Mensaje nuevo");
  });

  it("pasadas 24 h: enseña el texto exacto, confirma y manda { confirmar: true }; ya enviado, dice qué hacer y quita el botón", async () => {
    let enviado = false;
    servir(({ ruta, metodo }) => {
      if (ruta.endsWith("/handoffs/h-c-1/retomar")) {
        if (metodo === "POST") {
          enviado = true;
          return { encolado: true };
        }
        return enviado ? { puede: false, motivo: "ya_enviado", mensaje: "Ya se envió el mensaje de seguimiento.", vistaPrevia: "Hola" } : { puede: true, motivo: null, mensaje: null, vistaPrevia: "Hola, le escribimos de Centro." };
      }
      return ruta.includes("/conversaciones/whatsapp/") ? detalle(["hola"]) : { disponible: true, total: 1, nextOffset: null, cobertura: COBERTURA, items: [item("c-1", "2026-12-20T18:00:00Z")] };
    });
    rendered = renderComponent(<ConversacionesPage {...CTX} />);
    await esperar();
    click(document.querySelector("[aria-label='Conversaciones'] li button")!);
    await esperar();
    await esperar();
    expect(document.querySelector("textarea")).toBeNull();
    click(boton("Enviar mensaje para retomar"));
    await esperar();
    expect(texto()).toContain("Hola, le escribimos de Centro.");
    click(boton("Enviar mensaje"));
    await esperar();
    await esperar();
    expect(llamadas.find((l) => l.metodo === "POST")).toMatchObject({ ruta: "/admin/handoffs/h-c-1/retomar", cuerpo: { confirmar: true } });
    expect(texto()).toContain("Ya se envió el mensaje de seguimiento.");
    expect(texto()).not.toContain("Enviar mensaje para retomar");
  });

  it("el aviso de una llamada por devolver abre esa pestaña", async () => {
    window.history.replaceState(null, "", "/restaurantes/demo/conversaciones?ver=llamadas");
    servir(({ ruta }) => (ruta.includes("/callbacks") ? { disponible: true, items: [] } : { disponible: true, total: 0, nextOffset: null, cobertura: COBERTURA, items: [] }));
    rendered = renderComponent(<ConversacionesPage {...CTX} />);
    await esperar();
    expect(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Llamadas por devolver");
  });
});

describe("ajustes de avisos", () => {
  it("«va en camino»: el interruptor manda { activo: false }; quien no puede cambiarlo lo ve apagado para tocar", async () => {
    servir(({ metodo }) => ({ disponible: true, activo: metodo === "GET" }));
    rendered = renderComponent(<AvisoEnCaminoTarjeta {...CONEXION} puedeEditar />);
    await esperar();
    click(document.querySelector('[role="switch"]')!);
    await esperar();
    expect(llamadas.at(-1)).toEqual({ metodo: "PUT", ruta: "/admin/whatsapp/aviso-en-camino", cuerpo: { activo: false } });
    expect(texto()).toContain("Aviso apagado");
    rendered.unmount();
    rendered = renderComponent(<AvisoEnCaminoTarjeta {...CONEXION} puedeEditar={false} />);
    await esperar();
    expect(document.querySelector<HTMLButtonElement>('[role="switch"]')!.disabled).toBe(true);
  });

  it("«WhatsApp en silencio»: fuera de rango no llama al servidor; válido guarda los tres valores", async () => {
    servir(({ metodo, cuerpo }) => (metodo === "PUT" ? { disponible: true, ...(cuerpo as object) } : { disponible: true, silencioActivo: true, silencioVentanaMin: 60, silencioHistoricoMin: 3 }));
    function Seccion() {
      const s = useSilencioWhatsapp(CONEXION);
      return (
        <>
          {s.nodo}
          <button type="button" onClick={() => s.validar() && void s.guardar()}>
            Guardar
          </button>
          {s.sucio ? "sin guardar" : "al día"}
        </>
      );
    }
    rendered = renderComponent(<Seccion />);
    await esperar();
    const [ventana] = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="number"]'));
    changeValue(ventana!, "5");
    click(boton("Guardar"));
    await esperar();
    expect(texto()).toContain("Escribe un número entero de 15 a 360.");
    expect(llamadas.filter((l) => l.metodo === "PUT")).toHaveLength(0);
    changeValue(ventana!, "90");
    click(boton("Guardar"));
    await esperar();
    expect(llamadas.at(-1)).toEqual({ metodo: "PUT", ruta: "/admin/alertas-duenio", cuerpo: { silencioActivo: true, silencioVentanaMin: 90, silencioHistoricoMin: 3 } });
    expect(texto()).toContain("al día");
  });
});
