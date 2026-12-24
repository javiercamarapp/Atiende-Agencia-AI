// @vitest-environment jsdom
//
// «Pregúntale a tus datos» en el diseno ds3 (piezas nuevas del shell compartido): temas con preguntas, historial con la anatomia del
// Drawer (cabecera, «Chat nuevo», grupos Hoy/Ayer/7/30 dias/Anteriores, pie y logo), «Cómo se calculó» con la evidencia que mando el
// servidor, y textos en ES/EN. Todo lo nuevo nace con `hidden` (+ `ds3-solo`): la bandera lo revela por CSS (cop-css.spec.ts);
// sin ella no se ve ni se anuncia y la pantalla actual no cambia.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatDatosShell } from "../src/components/copiloto/ChatDatosShell";
import { partirUltimoMes } from "../src/components/copiloto/formato";
import { traductorCopiloto } from "../src/components/copiloto/idioma";
import type { ConversacionResumen } from "../src/components/copiloto/tipos";
import { CLAVE_IDIOMA, guardarIdioma } from "../src/lib/idioma";
import { textoMs } from "../src/components/copiloto/CopilotoTraza";
import { RESPUESTA_OK, clic, envioColgado, limpiarDom, microtareas, montar, propsBase, transporteFalso, type Montado } from "./copiloto-utils";

let montado: Montado | undefined;
afterEach(() => {
  montado?.unmount();
  montado = undefined;
  limpiarDom();
  window.localStorage.removeItem(CLAVE_IDIOMA);
});

const AHORA = new Date("2026-10-01T18:00:00Z");
const ZONA = "America/Mexico_City";
const CONVS: ConversacionResumen[] = [
  { id: "c1", titulo: "Ventas de hoy", actualizadaEn: "2026-10-01T16:00:00Z" },
  { id: "c2", titulo: "Hace dos semanas", actualizadaEn: "2026-09-17T20:00:00Z" },
  { id: "c3", titulo: "Hace dos meses", actualizadaEn: "2026-08-01T20:00:00Z" },
];
const visibles = (raiz: ParentNode, sel: string) => Array.from(raiz.querySelectorAll<HTMLElement>(sel)).filter((e) => !e.closest("[hidden]"));

describe("temas sugeridos", () => {
  it("salen de las categorias de la vertical y elegir una pregunta la envia", async () => {
    const { t, enviar } = transporteFalso();
    montado = montar(<ChatDatosShell {...propsBase(t, { directas: { "Ticket medio": { tool: "ticket_medio" } } })} />);
    const temas = montado.container.querySelector("[data-testid=copiloto-temas]") as HTMLElement;
    const botones = Array.from(temas.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"));
    expect(botones.map((b) => b.textContent)).toEqual(["Ventas", "Operación", "Clientes"]);
    expect(botones.map((b) => b.dataset.serie)).toEqual(["1", "2", "3"]);
    expect(botones[0]?.getAttribute("aria-pressed")).toBe("true");
    clic(botones[1] as HTMLButtonElement);
    expect(botones[1]?.getAttribute("aria-pressed")).toBe("true");
    expect(temas.textContent).toContain("Pedidos por canal");
    clic(botones[0] as HTMLButtonElement);
    clic(temas.querySelector("[title='Ticket medio']") as HTMLButtonElement);
    await microtareas();
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(enviar.mock.calls[0]?.[0]).toMatchObject({ pregunta: "Ticket medio", directa: { tool: "ticket_medio" } });
  });

  it("sin categorias no hay temas y los chips siguen", () => {
    const { t } = transporteFalso();
    montado = montar(<ChatDatosShell {...propsBase(t, { categorias: [] })} />);
    expect(montado.container.querySelector("[data-testid=copiloto-temas]")).toBeNull();
    expect(montado.container.querySelector("[data-cop='chips']")).not.toBeNull();
  });
});

describe("historial con la anatomia del Drawer", () => {
  async function abrirHistorial(listar = vi.fn(async () => CONVS)) {
    const { t } = transporteFalso({ listar, borrar: vi.fn(async () => undefined), renombrar: vi.fn(async () => undefined) });
    montado = montar(<ChatDatosShell {...propsBase(t, { zonaHoraria: ZONA, ahora: () => AHORA })} />);
    clic(montado.container.querySelector("button[aria-controls]") as HTMLButtonElement);
    await microtareas();
    return montado.container.querySelector("[role=dialog]") as HTMLElement;
  }

  it("cabecera «Historial» con cuantos chats hay en la cuenta, pie de privacidad y logo", async () => {
    const panel = await abrirHistorial();
    const cabecera = panel.querySelector("header") as HTMLElement;
    expect(cabecera.textContent).toContain("Historial");
    expect(cabecera.textContent).toContain("3 chats guardados en tu cuenta");
    expect((panel.querySelector("footer") as HTMLElement).textContent).toContain("Se guardan en tu cuenta de Atiende");
    const marca = panel.querySelector("[data-testid=copiloto-hist-marca]") as HTMLElement;
    expect(marca.getAttribute("aria-hidden")).toBe("true");
    expect(visibles(panel, "button").map((b) => b.getAttribute("aria-label"))).toContain("Cerrar historial");
  });

  it("el foco entra en «Chat nuevo», cuyo nombre accesible es su texto visible", async () => {
    const panel = await abrirHistorial();
    expect(panel.getAttribute("aria-modal")).toBe("true");
    const nuevo = panel.querySelector(".cop-hist-nuevo") as HTMLButtonElement;
    expect(nuevo.hasAttribute("aria-label")).toBe(false);
    expect(nuevo.textContent).toBe("Chat nuevo");
    expect(document.activeElement).toBe(nuevo);
    expect(panel.querySelectorAll(".cop-hist-titulo")).toHaveLength(3);
  });

  it("agrupa por fecha: hoy, últimos 30 días y anteriores", async () => {
    const panel = await abrirHistorial();
    expect(visibles(panel, "h2").map((h) => h.textContent)).toEqual(["Hoy", "Últimos 30 días", "Anteriores"]);
    expect(Array.from(panel.querySelectorAll(".cop-hist-titulo")).map((b) => b.textContent)).toEqual(["Ventas de hoy", "Hace dos semanas", "Hace dos meses"]);
  });

  it("con el panel abierto el fondo queda inert (hilo, compositor y lo de fuera del chat) y se restaura al cerrar; «Historial» sigue vivo", async () => {
    const fuera = document.createElement("nav");
    document.body.appendChild(fuera);
    const panel = await abrirHistorial();
    const c = montado?.container as HTMLElement;
    const cuerpoChat = c.querySelector("[data-cop='cuerpo']") as HTMLElement;
    expect(cuerpoChat.hasAttribute("inert")).toBe(true);
    expect(fuera.hasAttribute("inert")).toBe(true);
    expect(panel.closest("[inert]")).toBeNull();
    expect((c.querySelector("button[aria-controls]") as HTMLElement).closest("[inert]")).toBeNull();
    const { act } = await import("react");
    act(() => {
      panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await new Promise((r) => setTimeout(r, 520));
    await microtareas();
    expect(cuerpoChat.hasAttribute("inert")).toBe(false);
    expect(fuera.hasAttribute("inert")).toBe(false);
    fuera.remove();
  });

  it("el velo (clic fuera) cierra el panel", async () => {
    const panel = await abrirHistorial();
    expect(panel).not.toBeNull();
    const velo = montado?.container.querySelector(".cop-velo") as HTMLElement;
    clic(velo);
    await new Promise((r) => setTimeout(r, 520));
    await microtareas();
    expect(montado?.container.querySelector("[role=dialog]")).toBeNull();
  });

  it("partirUltimoMes: 8 a 30 dias en la zona de la organizacion, el resto aparte, mismo orden", () => {
    const { mes, resto } = partirUltimoMes(CONVS.slice(1), AHORA, ZONA);
    expect(mes.map((c) => c.id)).toEqual(["c2"]);
    expect(resto.map((c) => c.id)).toEqual(["c3"]);
    expect(partirUltimoMes([{ id: "x", titulo: "x", actualizadaEn: "no-es-fecha" }], AHORA, ZONA).resto).toHaveLength(1);
  });
});

describe("«Cómo se calculó»", () => {
  it("bajo una respuesta con fuentes abre el Drawer con fuente, periodo, alcance y la consulta legible", async () => {
    const { t } = transporteFalso();
    montado = montar(<ChatDatosShell {...propsBase(t)} />);
    const c = montado.container;
    clic(Array.from(c.querySelectorAll("button")).find((b) => b.textContent === "¿Cuánto vendí esta semana?") as HTMLButtonElement);
    await microtareas();
    await microtareas();
    const boton = c.querySelector(".cop-calculo") as HTMLButtonElement;
    clic(boton);
    await microtareas();
    const drawer = document.querySelector("[data-testid=copiloto-como-se-calculo]") as HTMLElement;
    expect(drawer).not.toBeNull();
    const dialogo = drawer.closest("[role=dialog]") as HTMLElement;
    expect(dialogo.textContent).toContain("Cómo se calculó: Ventas por día");
    expect(drawer.textContent).toContain("Pedidos");
    expect(drawer.textContent).toContain("Últimos 7 días");
    expect(drawer.textContent).toContain("Todas tus sucursales");
    expect(dialogo.textContent).toContain("Leyendo ventas por día · 2 filas");
    expect(dialogo.textContent).not.toContain("Qué no sabemos");
  });

  it("una tabla recortada aparece en «Qué no sabemos»; una respuesta sin fuentes ni bloques no ofrece el boton", async () => {
    const recortada = { ...RESPUESTA_OK, blocks: RESPUESTA_OK.blocks?.map((b) => ({ ...b, truncated: true })) };
    const { t } = transporteFalso({ enviar: vi.fn(async () => recortada) });
    montado = montar(<ChatDatosShell {...propsBase(t)} />);
    clic(Array.from(montado.container.querySelectorAll("button")).find((b) => b.textContent === "¿Cuánto vendí esta semana?") as HTMLButtonElement);
    await microtareas();
    await microtareas();
    clic(montado.container.querySelector(".cop-calculo") as HTMLButtonElement);
    await microtareas();
    expect(document.body.textContent).toContain("Qué no sabemos");
    montado.unmount();
    limpiarDom();

    const { t: t2 } = transporteFalso({ enviar: vi.fn(async () => ({ text: "Hola.", status: "ok" as const })) });
    montado = montar(<ChatDatosShell {...propsBase(t2)} />);
    clic(Array.from(montado.container.querySelectorAll("button")).find((b) => b.textContent === "¿Cuánto vendí esta semana?") as HTMLButtonElement);
    await microtareas();
    await microtareas();
    expect(montado.container.textContent).toContain("Hola.");
    expect(montado.container.querySelector(".cop-calculo")).toBeNull();
  });
});

describe("pensamiento en vivo y «Cómo llegué a esto»", () => {
  it("mientras piensa: «Pensamiento del sistema en vivo · n» pliega y despliega los pasos", async () => {
    const colgado = envioColgado();
    const { t } = transporteFalso({ enviar: colgado.enviar });
    montado = montar(<ChatDatosShell {...propsBase(t)} />);
    const c = montado.container;
    clic(Array.from(c.querySelectorAll("button")).find((b) => b.textContent === "¿Cuánto vendí esta semana?") as HTMLButtonElement);
    await microtareas();
    const { act } = await import("react");
    act(() => colgado.emitir({ t: "paso", fase: "inicio", herramienta: "ventas_por_dia" }));
    const pensando = c.querySelector("[data-testid=copiloto-pensando]") as HTMLElement;
    const toggle = pensando.querySelector(".cop-pensamiento") as HTMLButtonElement;
    expect(toggle.textContent).toBe("Pensamiento del sistema en vivo · 1");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const lista = pensando.querySelector("ul") as HTMLElement;
    expect(lista.hidden).toBe(false);
    expect(lista.textContent).toContain("Leyendo ventas por día");
    clic(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(lista.hidden).toBe(true);
    act(() => colgado.p.resolver(RESPUESTA_OK));
    await microtareas();
  });

  it("al terminar, la respuesta lleva la traza de pasos del servidor con su tiempo; sin pasos no hay traza", async () => {
    const { t } = transporteFalso({
      enviar: vi.fn(async (args) => {
        args.onEvento({ t: "paso", fase: "inicio", herramienta: "ventas_por_dia" });
        args.onEvento({ t: "paso", fase: "fin", herramienta: "ventas_por_dia" });
        return RESPUESTA_OK;
      }),
    });
    montado = montar(<ChatDatosShell {...propsBase(t)} />);
    clic(Array.from(montado.container.querySelectorAll("button")).find((b) => b.textContent === "¿Cuánto vendí esta semana?") as HTMLButtonElement);
    await microtareas();
    await microtareas();
    const traza = montado.container.querySelector("[data-testid=copiloto-traza]") as HTMLElement;
    expect(traza.querySelector("summary")?.textContent).toMatch(/^Cómo llegué a esto · 1 paso · \d+ ms$/);
    expect(traza.querySelector("li")?.textContent).toMatch(/^Leyendo ventas por día · \d+ ms$/);
    expect(montado.container.querySelector(".cop-calculo")?.textContent).toBe("Ver cómo lo calculé");
    montado.unmount();
    limpiarDom();

    const { t: t2 } = transporteFalso();
    montado = montar(<ChatDatosShell {...propsBase(t2)} />);
    clic(Array.from(montado.container.querySelectorAll("button")).find((b) => b.textContent === "¿Cuánto vendí esta semana?") as HTMLButtonElement);
    await microtareas();
    await microtareas();
    expect(montado.container.querySelector("[data-testid=copiloto-traza]")).toBeNull();
  });

  it("textoMs: ms por debajo de un segundo y segundos con un decimal", () => {
    expect(textoMs(850)).toBe("850 ms");
    expect(textoMs(1234)).toBe("1.2 s");
    expect(textoMs(1234, "en")).toBe("1.2 s");
    expect(textoMs(null)).toBe("");
  });
});

describe("idioma (ES/EN)", () => {
  it("en espanol los textos son los de siempre; en ingles cambia la carroceria", () => {
    const es = traductorCopiloto("es");
    const en = traductorCopiloto("en");
    expect(es("historialAria")).toBe("Historial de chats");
    expect(es("subtituloVarios", { n: 4 })).toBe("4 chats guardados en tu cuenta");
    expect(en("historial")).toBe("History");
    expect(en("grupoMes")).toBe("Last 30 days");
    expect(en("comoSeCalculoDe", { t: "Sales" })).toBe("How it was calculated: Sales");
  });

  it("el boton de historial sigue la preferencia del selector de idioma en vivo", async () => {
    const { t } = transporteFalso({ listar: vi.fn(async () => CONVS) });
    montado = montar(<ChatDatosShell {...propsBase(t)} />);
    const boton = montado.container.querySelector("button[aria-controls]") as HTMLButtonElement;
    expect(boton.getAttribute("aria-label")).toBe("Historial de chats");
    const { act } = await import("react");
    act(() => guardarIdioma("en"));
    expect(boton.getAttribute("aria-label")).toBe("Chat history");
    expect(boton.textContent).toContain("History");
  });
});
