// @vitest-environment jsdom
// Credenciales de Meta por organizacion (migracion 0090): la pantalla muestra solo metadatos, manda los secretos una sola vez (solo
// escritura), los limpia al cerrar, asigna numeros por sucursal y es honesta sin llave o con la base sin migrar.
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SuperAdminWhatsappMetaPage } from "../src/superadmin/pages/WhatsappMeta.tsx";
import { changeValue, click, flushMicrotasks, renderComponent, submitForm, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
const ORG = "00000000-0000-4000-8000-0000000000b1";
const CRED = "00000000-0000-4000-8000-0000000000c1";
const SUC = "00000000-0000-4000-8000-0000000000d1";

async function esperar(): Promise<void> {
  await act(async () => {
    await flushMicrotasks();
    await flushMicrotasks();
  });
}
const json = (body: unknown, ok = true) => ({ ok, json: async () => body }) as unknown as Response;

afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

const DATOS = {
  disponible: true,
  credenciales: [{ id: CRED, etiqueta: "App de PM", appId: "1234567890", wabaId: "9876543210", tieneVerifyToken: true, activa: true, tokenRotadoEnMs: 1_762_500_000_000, numeros: 1 }],
  numeros: [
    { propertyId: SUC, propertyNombre: "Sucursal T7", phoneNumberId: "5550001", credencialId: CRED, origen: "sucursal" },
    { propertyId: "00000000-0000-4000-8000-0000000000d2", propertyNombre: "Sucursal Galerías", phoneNumberId: null, credencialId: null, origen: "sucursal" },
  ],
};

function montar() {
  rendered = renderComponent(
    <MemoryRouter initialEntries={[`/superadmin/organizaciones/${ORG}/whatsapp`]}>
      <Routes>
        <Route path="/superadmin/organizaciones/:id/whatsapp" element={<SuperAdminWhatsappMetaPage apiBaseUrl="https://api.test" token="tok" />} />
      </Routes>
    </MemoryRouter>,
  );
  return rendered;
}

const boton = (texto: string, raiz: ParentNode = document.body) => [...raiz.querySelectorAll("button")].find((b) => b.textContent?.trim() === texto || b.textContent?.includes(texto))!;

describe("SuperAdminWhatsappMetaPage", () => {
  it("lista apps y numeros por sucursal (solo metadatos)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(DATOS)));
    const r = montar();
    await esperar();
    const t = r.container.textContent ?? "";
    expect(t).toContain("App de PM");
    expect(t).toContain("1234567890");
    expect(t).toContain("Propio");
    expect(t).toContain("Sucursal T7");
    expect(t).toContain("5550001");
    expect(t).toContain("Sin número");
    expect(t).toContain("Plataforma");
    expect(t).toContain("Registrar app de Meta");
  });

  it("sin llave: aviso 'no disponible aún' y sin controles", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ disponible: false, motivo: "sin_llave", credenciales: [], numeros: [] })));
    const r = montar();
    await esperar();
    expect(r.container.textContent).toContain("WHATSAPP_CREDENTIALS_KEY");
    expect(r.container.textContent).not.toContain("Registrar app de Meta");
  });

  it("base sin migrar: aviso honesto", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ disponible: false, motivo: "no_migrada", credenciales: [], numeros: [] })));
    const r = montar();
    await esperar();
    expect(r.container.textContent).toContain("0090_whatsapp_credenciales_meta");
  });

  it("registrar: valida obligatorios, manda los secretos UNA vez y limpia los campos al cerrar", async () => {
    let enviado: Record<string, unknown> | null = null;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST" && url.endsWith("/credenciales")) {
        enviado = JSON.parse(String(init.body)) as Record<string, unknown>;
        return json({ credencial: { id: CRED } });
      }
      return json(DATOS);
    });
    vi.stubGlobal("fetch", fetchMock);
    const r = montar();
    await esperar();
    click(boton("Registrar app de Meta", r.container));
    await submitForm(document.body.querySelector("#form-whatsapp-meta") as HTMLFormElement);
    expect(document.body.textContent).toContain("Completa los campos obligatorios");
    expect(enviado).toBeNull();

    const secreto = document.body.querySelector("#wa-meta-app-secret") as HTMLInputElement;
    expect(secreto.type).toBe("password");
    changeValue(document.body.querySelector("#wa-meta-etiqueta") as HTMLInputElement, "App de PM");
    changeValue(document.body.querySelector("#wa-meta-app-id") as HTMLInputElement, "1234567890");
    changeValue(document.body.querySelector("#wa-meta-waba-id") as HTMLInputElement, "9876543210");
    changeValue(secreto, "abcdef0123456789abcdef0123456789");
    changeValue(document.body.querySelector("#wa-meta-access-token") as HTMLInputElement, "EAAGtokenDePrueba0123456789");
    await submitForm(document.body.querySelector("#form-whatsapp-meta") as HTMLFormElement);
    await esperar();
    expect(enviado).toEqual({ etiqueta: "App de PM", appId: "1234567890", wabaId: "9876543210", appSecret: "abcdef0123456789abcdef0123456789", accessToken: "EAAGtokenDePrueba0123456789" });
    expect(r.container.textContent).toContain("App registrada");

    click(boton("Registrar app de Meta", r.container));
    expect((document.body.querySelector("#wa-meta-app-secret") as HTMLInputElement).value).toBe("");
  });

  it("rotar manda solo lo que se escribio", async () => {
    let enviado: unknown = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "PUT" && url.includes(`/credenciales/${CRED}`)) {
          enviado = JSON.parse(String(init.body));
          return json({ rotada: true });
        }
        return json(DATOS);
      }),
    );
    const r = montar();
    await esperar();
    click(boton("Cambiar claves", r.container));
    changeValue(document.body.querySelector("#wa-meta-access-token") as HTMLInputElement, "EAAGotroTokenDePrueba0123456789");
    await submitForm(document.body.querySelector("#form-whatsapp-meta") as HTMLFormElement);
    await esperar();
    expect(enviado).toEqual({ accessToken: "EAAGotroTokenDePrueba0123456789" });
  });

  it("asignar: sucursal sin numero -> numero + app elegida", async () => {
    let enviado: unknown = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "PUT" && url.endsWith("/numeros")) {
          enviado = JSON.parse(String(init.body));
          return json({ asignado: true });
        }
        return json(DATOS);
      }),
    );
    const r = montar();
    await esperar();
    const botones = [...r.container.querySelectorAll("button")].filter((b) => b.textContent?.includes("Asignar"));
    click(botones[1]!);
    changeValue(document.body.querySelector("#wa-meta-phone-number-id") as HTMLInputElement, "5550002");
    changeValue(document.body.querySelector("#wa-meta-credencial") as HTMLSelectElement, CRED);
    await submitForm(document.body.querySelector("#form-whatsapp-meta") as HTMLFormElement);
    await esperar();
    expect(enviado).toEqual({ phoneNumberId: "5550002", credencialId: CRED, propertyId: "00000000-0000-4000-8000-0000000000d2" });
    expect(r.container.textContent).toContain("Número asignado");
  });
});

describe("numero de toda la cuenta", () => {
  it("sin la llave de credenciales se ven los numeros y se asigna uno a la cuenta", async () => {
    let enviado: unknown = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "PUT" && url.endsWith("/numeros")) {
          enviado = JSON.parse(String(init.body));
          return json({ asignado: true });
        }
        return json({ ...DATOS, disponible: false, motivo: "sin_llave", credenciales: [] });
      }),
    );
    const r = montar();
    await esperar();
    const botones = [...r.container.querySelectorAll("button")].filter((b) => b.textContent?.includes("Asignar"));
    click(botones.at(-1)!);
    changeValue(document.body.querySelector("#wa-meta-phone-number-id") as HTMLInputElement, "5550003");
    await submitForm(document.body.querySelector("#form-whatsapp-meta") as HTMLFormElement);
    await esperar();
    expect(enviado).toEqual({ phoneNumberId: "5550003", credencialId: null, propertyId: null, numeroDeCuenta: true });
  });
});

describe("mensajes que Meta debe aprobar", () => {
  const PLANTILLA = {
    nombre: "pedido_en_camino", categoria: "UTILITY", titulo: "Su pedido va en camino", cuando: "Cuando sale el repartidor.", vistaPrevia: "Su pedido con folio 1234 ya salió.",
    variables: [{ nombre: "folio", ejemplo: "1234" }],
    cuerpoMeta: { name: "pedido_en_camino", components: [{ type: "HEADER", text: "Su pedido va en camino" }, { type: "BODY", text: "Su pedido con folio {{1}} ya salió." }, { type: "FOOTER", text: "Mensaje automático" }] },
    activaEnAtiende: false, enMeta: [] as { wabaId: string; estado: string | null }[],
  };
  const con = (plantillas: unknown) => vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.endsWith("/plantillas") ? json(plantillas) : json(DATOS))));

  it("sin credencial: lo explica, muestra los pasos y deja copiar el JSON exacto y ver los textos", async () => {
    con({ estado: "sin_credencial", cuentas: [], plantillas: [PLANTILLA] });
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", Object.assign(Object.create(window.navigator) as Navigator, { clipboard: undefined }));
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const r = montar();
    await esperar();
    const texto = r.container.textContent ?? "";
    expect(texto).toContain("todavía no conecta un número de WhatsApp");
    expect(texto).not.toContain("Mandar a revisión");
    expect(texto).toContain("Sin dato");
    expect(texto).toContain("Sin activar");
    click(boton("Copiar JSON", r.container));
    await esperar();
    expect(writeText).toHaveBeenCalledWith(JSON.stringify(PLANTILLA.cuerpoMeta, null, 2));
    click(boton("Ver textos", r.container));
    await esperar();
    expect(document.body.textContent).toContain("Su pedido con folio {{1}} ya salió.");
    expect(document.body.textContent).toContain("{{1}} = 1234");
  });

  it("con credencial: muestra el estado de Meta y avisa si las claves vencieron", async () => {
    con({ estado: "leida", cuentas: [{ lectura: "ok" }], plantillas: [{ ...PLANTILLA, activaEnAtiende: true, enMeta: [{ wabaId: "1", estado: "APPROVED" }] }, { ...PLANTILLA, nombre: "otra", enMeta: [{ wabaId: "1", estado: null }] }] });
    const r = montar();
    await esperar();
    expect(r.container.textContent).toContain("Aprobada");
    expect(r.container.textContent).toContain("Sin crear");
    r.unmount();
    con({ estado: "leida", cuentas: [{ lectura: "token_invalido" }], plantillas: [PLANTILLA] });
    const r2 = montar();
    await esperar();
    expect(r2.container.textContent).toContain("Meta rechazó las claves");
  });

  it("rechazada: explica el motivo en claro; mandar a revision pide confirmacion, hace el POST y vuelve a leer", async () => {
    const rutas: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      rutas.push(`${init?.method ?? "GET"} ${url.split("/whatsapp-meta")[1]}`);
      if (url.endsWith("/plantillas/enviar")) return json({ cuentas: [{ lectura: "ok", enviadas: 3, noAceptadas: 0, pendientes: 0 }] });
      if (url.endsWith("/plantillas")) return json({ estado: "leida", cuentas: [{ lectura: "ok" }], plantillas: [{ ...PLANTILLA, enMeta: [{ wabaId: "1", estado: "REJECTED", motivo: "INVALID_FORMAT" }] }] });
      return json(DATOS);
    }));
    const r = montar();
    await esperar();
    expect(r.container.textContent).toContain("Rechazada");
    expect(r.container.textContent).toContain("el formato o las variables no son válidos");
    click(boton("Mandar a revisión las que faltan", r.container));
    await esperar();
    expect(rutas.some((x) => x.startsWith("POST"))).toBe(false);
    expect(document.body.textContent).toContain("No se envía nada a clientes");
    const confirmar = [...document.body.querySelectorAll("[role=alertdialog] button, [role=dialog] button")].find((b) => b.textContent?.includes("Mandar a revisión"));
    click(confirmar!);
    await esperar();
    expect(rutas.filter((x) => x.startsWith("POST"))).toEqual(["POST /plantillas/enviar"]);
    expect(rutas.filter((x) => x === "GET /plantillas")).toHaveLength(2);
  });

  it("si la lectura falla, ofrece reintentar sin tumbar la pagina", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.endsWith("/plantillas") ? json({ error: "x" }, false) : json(DATOS))));
    const r = montar();
    await esperar();
    expect(r.container.textContent).toContain("No se pudieron cargar los mensajes");
    expect(r.container.textContent).toContain("App de PM");
  });
});
