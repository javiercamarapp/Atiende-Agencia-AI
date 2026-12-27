// @vitest-environment jsdom
//
// «Conectar mi número con Meta» (Embedded Signup): no disponible -> aviso honesto con lo que falta; disponible -> corre el flujo de
// Meta (doble), manda code + ids al servidor y muestra el PIN una vez. Y el lector del mensaje WA_EMBEDDED_SIGNUP solo acepta facebook.com.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConectarWhatsappMeta } from "../src/verticals/restaurantes/components/ConectarWhatsappMeta.tsx";
import { ParadasWhatsapp, useAvancePlantillas } from "../src/verticals/restaurantes/components/AvancePlantillasWhatsapp.tsx";
import { correrEmbeddedSignup, leerMensajeEmbeddedSignup } from "../src/verticals/restaurantes/lib/whatsapp-embedded-signup.ts";
import { click, esperarHasta, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
});

function respuesta(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("ConectarWhatsappMeta", () => {
  it("no disponible: dice a quién pedirlo, sin nombres internos de configuración, y sin boton", async () => {
    const fetchImpl = vi.fn(async () => respuesta(200, { disponible: false, faltantes: ["WHATSAPP_EMBEDDED_SIGNUP", "META_APP_ID"], appId: null, configId: null, graphApiVersion: "v21.0" })) as unknown as typeof fetch;
    rendered = renderComponent(<ConectarWhatsappMeta apiBaseUrl="https://api.test" token="t" propertyId="p1" branchId="b1" fetchImpl={fetchImpl} onConectado={() => {}} />);
    await esperarHasta(() => rendered!.container.textContent!.includes("aún no está disponible"), "aviso");
    expect(rendered.container.textContent).not.toMatch(/WHATSAPP_|META_/);
    expect(rendered.container.querySelector("button")).toBeNull();
  });

  it("número de cuenta: manda a Configuración → WhatsApp y no muestra el botón", async () => {
    const fetchImpl = vi.fn(async () => respuesta(200, { disponible: false, numeroDeCuenta: true, faltantes: [], appId: null, configId: null, graphApiVersion: "v21.0" })) as unknown as typeof fetch;
    rendered = renderComponent(<ConectarWhatsappMeta apiBaseUrl="https://api.test" token="t" propertyId="p1" branchId="b1" fetchImpl={fetchImpl} onConectado={() => {}} />);
    await esperarHasta(() => rendered!.container.textContent!.includes("un solo número"), "aviso");
    expect(rendered.container.querySelector("button")).toBeNull();
  });

  it("disponible: corre el flujo de Meta, manda code + ids y muestra el PIN", async () => {
    const posts: unknown[] = [];
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)));
        return respuesta(201, { phoneNumberId: "555000111", numero: "+52 999 123 4567", nombreVerificado: "Los Taquitos", pin: "042137" });
      }
      return respuesta(200, { disponible: true, faltantes: [], appId: "123", configId: "456", graphApiVersion: "v23.0" });
    }) as unknown as typeof fetch;
    const correrFlujo = vi.fn(async () => ({ code: "codigo-meta", wabaId: "1234567", phoneNumberId: "555000111", appDelCelular: false }));
    const onConectado = vi.fn();
    rendered = renderComponent(<ConectarWhatsappMeta apiBaseUrl="https://api.test" token="t" propertyId="p1" branchId="b1" fetchImpl={fetchImpl} correrFlujo={correrFlujo} onConectado={onConectado} />);
    await esperarHasta(() => rendered!.container.querySelector("button") !== null, "boton");
    click(rendered.container.querySelector("button")!);
    await esperarHasta(() => rendered!.container.textContent!.includes("042137"), "PIN");
    expect(correrFlujo).toHaveBeenCalledWith({ appId: "123", configId: "456", graphApiVersion: "v23.0" });
    expect(posts).toEqual([{ code: "codigo-meta", wabaId: "1234567", phoneNumberId: "555000111", appDelCelular: false }]);
    expect(onConectado).toHaveBeenCalledWith("555000111");
  });

  it("número del celular para toda la cuenta: usa la ruta de la cuenta, no muestra PIN y dice que el agente se calla cuando responde una persona", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      urls.push(String(url));
      if (init?.method === "POST") return respuesta(201, { phoneNumberId: "555000111", numero: "+52 999 123 4567", nombreVerificado: null, pin: null, coexistencia: true, mensajes: "en_revision" });
      return respuesta(200, { disponible: true, numeroPorSucursal: false, faltantes: [], appId: "123", configId: "456", graphApiVersion: "v23.0" });
    }) as unknown as typeof fetch;
    const correrFlujo = vi.fn(async () => ({ code: "codigo-meta", wabaId: "1234567", phoneNumberId: null, appDelCelular: true }));
    rendered = renderComponent(<ConectarWhatsappMeta apiBaseUrl="https://api.test" token="t" propertyId="p1" branchId={null} fetchImpl={fetchImpl} correrFlujo={correrFlujo} onConectado={() => {}} />);
    await esperarHasta(() => rendered!.container.querySelector("button") !== null, "boton");
    click(rendered.container.querySelector("button")!);
    await esperarHasta(() => rendered!.container.textContent!.includes("el agente se calla"), "aviso");
    expect(rendered.container.textContent).not.toContain("PIN");
    expect(rendered.container.textContent).toContain("se activan solos");
    expect(new Set(urls)).toEqual(new Set(["https://api.test/v1/restaurantes/p1/admin/config/whatsapp/embedded-signup"]));
  });
});

describe("correrEmbeddedSignup", () => {
  it("abre el flujo que admite un número del celular y entrega la cuenta aunque Meta no diga el número", async () => {
    const opciones: Array<Record<string, unknown>> = [];
    window.FB = {
      init: () => undefined,
      login: (cb, opts) => {
        opciones.push(opts);
        window.dispatchEvent(new MessageEvent("message", { origin: "https://www.facebook.com", data: JSON.stringify({ type: "WA_EMBEDDED_SIGNUP", event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", data: { waba_id: "1234567" } }) }));
        cb({ authResponse: { code: "codigo-meta" } });
      },
    };
    try {
      expect(await correrEmbeddedSignup({ appId: "1", configId: "456", graphApiVersion: "v27.0" })).toEqual({ code: "codigo-meta", wabaId: "1234567", phoneNumberId: null, appDelCelular: true });
      expect(opciones[0]).toMatchObject({ config_id: "456", response_type: "code", extras: { featureType: "whatsapp_business_app_onboarding" } });
    } finally {
      delete window.FB;
    }
  });
});

function Avance({ fetchImpl }: { readonly fetchImpl: typeof fetch }) {
  const avance = useAvancePlantillas("https://api.test", "t", "p1", true, 0, fetchImpl);
  return avance === undefined ? null : <ParadasWhatsapp conNumero={avance?.conectada === true} avance={avance} />;
}

describe("ParadasWhatsapp", () => {
  const montar = (cuerpo: unknown, status = 200) => {
    const fetchImpl = vi.fn(async () => respuesta(status, cuerpo)) as unknown as typeof fetch;
    rendered = renderComponent(<Avance fetchImpl={fetchImpl} />);
  };
  const hechas = () => [...rendered!.container.querySelectorAll("li[data-hecha]")].map((l) => l.getAttribute("data-testid"));
  it("dice cuántos mensajes aprobó Meta, qué pasa con los demás y no da por lista la cuenta", async () => {
    montar({ conectada: true, total: 20, aprobados: 12, enRevision: 5, conProblema: 1 });
    await esperarHasta(() => rendered!.container.textContent!.includes("12 de 20"), "avance");
    expect(rendered!.container.textContent).toContain("5 en revisión");
    expect(rendered!.container.textContent).toContain("1 rechazado o detenido");
    expect(rendered!.container.textContent).toContain("2Sin enviar");
    expect(hechas()).toEqual(["parada-numero"]);
  });
  it("lista solo con número y todo aprobado", async () => {
    montar({ conectada: true, total: 20, aprobados: 20, enRevision: 0, conProblema: 0 });
    await esperarHasta(() => hechas().length === 3, "lista");
  });
  it("sin número conectado dice qué pasará; si no se puede leer no inventa cifras", async () => {
    montar({ conectada: false, total: 20, aprobados: 0, enRevision: 0, conProblema: 0 });
    await esperarHasta(() => rendered!.container.textContent!.includes("Al conectar tu número"), "aviso");
    expect(rendered!.container.textContent).not.toContain("0 de 20");
    rendered!.unmount();
    montar({ message: "x" }, 500);
    await esperarHasta(() => rendered!.container.querySelector("ol") !== null, "paradas");
    expect(rendered!.container.textContent).not.toMatch(/\d+ de \d+/);
    expect(hechas()).toEqual([]);
  });
});

describe("leerMensajeEmbeddedSignup", () => {
  const ok = { type: "WA_EMBEDDED_SIGNUP", event: "FINISH", data: { waba_id: "1", phone_number_id: "2" } };
  it("solo acepta mensajes de facebook.com", () => {
    expect(leerMensajeEmbeddedSignup({ origin: "https://www.facebook.com", data: JSON.stringify(ok) })).toEqual({ wabaId: "1", phoneNumberId: "2", appDelCelular: false });
    expect(leerMensajeEmbeddedSignup({ origin: "https://evil.example", data: ok })).toBeNull();
    expect(leerMensajeEmbeddedSignup({ origin: "https://facebook.com.evil.example", data: ok })).toBeNull();
    expect(leerMensajeEmbeddedSignup({ origin: "https://www.facebook.com", data: { ...ok, event: "CANCEL" } })).toBe("cancelado");
    expect(leerMensajeEmbeddedSignup({ origin: "https://www.facebook.com", data: "no json" })).toBeNull();
  });
});
