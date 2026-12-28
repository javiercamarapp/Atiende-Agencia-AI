// @vitest-environment jsdom
//
// PR-4 del plan de diseno-ux: <VerticalLogin> unico (Google + magic link) que
// sustituye al Login.tsx de cada vertical; se monta con restaurantes.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { VerticalLogin, esCorreoValido, type VerticalLoginProps } from "../src/components/VerticalLogin.tsx";
import { changeValue, click, flushMicrotasks, renderComponent, submitForm, type RenderedComponent } from "./test-utils/render.tsx";

const iniciarMagicLink = vi.fn();
const verificarGoogle = vi.fn();
vi.mock("../src/lib/google-auth.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/google-auth.ts")>();
  return { ...actual, iniciarMagicLink: (...a: unknown[]) => iniciarMagicLink(...a), verificarGoogleConfigurado: (...a: unknown[]) => verificarGoogle(...a) };
});

const BASE: VerticalLoginProps = {
  apiBaseUrl: "https://api.test",
  vertical: "restaurantes",
  nombre: "restaurantes",
  descripcion: "El panel de operación de tu restaurante.",
  hero: { imagen: "images/login-hero-restaurantes.jpg", alt: "Cocina de un restaurante", kicker: "Pedidos por WhatsApp", texto: "El agente toma el pedido." },
};

let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
});
beforeEach(() => {
  iniciarMagicLink.mockReset();
  verificarGoogle.mockReset().mockResolvedValue(true);
});

async function montar(props: Partial<VerticalLoginProps> = {}, ruta = "/restaurantes/login") {
  rendered = renderComponent(
    <MemoryRouter initialEntries={[ruta]}>
      <VerticalLogin {...BASE} {...props} />
    </MemoryRouter>,
  );
  await act(async () => {
    await flushMicrotasks();
  });
  return rendered.container;
}

const correo = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[type="email"]')!;

describe("esCorreoValido", () => {
  it("acepta correos normales y rechaza vacíos o sin dominio", () => {
    expect(esCorreoValido("a@b.co")).toBe(true);
    expect(esCorreoValido(" a@b.co ")).toBe(true);
    for (const malo of ["", "a", "a@b", "a b@c.com", "@x.com"]) expect(esCorreoValido(malo)).toBe(false);
  });
});

describe("VerticalLogin", () => {
  it("pinta el titulo de la vertical, un solo h1, landmark main y el campo de correo etiquetado", async () => {
    const c = await montar();
    expect(c.querySelectorAll("h1")).toHaveLength(1);
    expect(c.querySelector("h1")!.textContent).toContain("atiende restaurantes");
    expect(c.querySelectorAll("main")).toHaveLength(1);
    const input = correo(c);
    expect(c.querySelector(`label[for="${input.id}"]`)!.textContent).toContain("Correo");
    expect(c.querySelector("aside")!.getAttribute("aria-label")).toBe("Atiende · Restaurantes");
  });

  it("sin Google configurado no hay botón, ni separador, ni texto que lo mencione", async () => {
    verificarGoogle.mockResolvedValue(false);
    const c = await montar();
    expect(c.textContent).not.toMatch(/Google/);
    expect(c.querySelector(".acc-o")).toBeNull();
    expect(c.querySelector('input[type="email"]')).not.toBeNull();
  });

  it("Google habilitado redirige al inicio de sesion de la vertical", async () => {
    const asignar = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, set href(v: string) { asignar(v); } } });
    const c = await montar();
    const google = [...c.querySelectorAll("button")].find((b) => b.textContent?.includes("Continuar con Google"))!;
    expect(google.disabled).toBe(false);
    click(google);
    expect(asignar).toHaveBeenCalledWith("https://api.test/auth/google/iniciar?vertical=restaurantes");
    Object.defineProperty(window, "location", { configurable: true, value: original });
  });

  it("un correo invalido muestra el error inline accesible y NO llama a la API", async () => {
    const c = await montar();
    changeValue(correo(c), "no-es-correo");
    await submitForm(c.querySelector("form")!);
    expect(iniciarMagicLink).not.toHaveBeenCalled();
    const alerta = c.querySelector('p[role="alert"]')!;
    expect(alerta.textContent).toContain("correo válido");
    expect(correo(c).getAttribute("aria-invalid")).toBe("true");
    expect(correo(c).getAttribute("aria-describedby")).toBe(alerta.id);
  });

  it("magic link exitoso: el aviso va en la ranura de altura fija DEBAJO del boton (sin empujar el formulario) y el formulario sigue disponible", async () => {
    iniciarMagicLink.mockResolvedValue({ ok: true });
    const c = await montar();
    changeValue(correo(c), " dueno@negocio.com ");
    await submitForm(c.querySelector("form")!);
    expect(iniciarMagicLink).toHaveBeenCalledWith("https://api.test", "dueno@negocio.com", "restaurantes", false);
    expect(c.querySelector('[role="status"]')!.textContent).toContain("dueno@negocio.com");
    expect(c.querySelector('[role="status"]')!.textContent).toContain("Te mandamos un enlace a");
    // Un dedazo en el correo no deja sin salida: el campo sigue ahi para volver a escribirlo.
    expect(c.querySelector("form")).not.toBeNull();
    expect(correo(c)).not.toBeNull();
    // Sin saltos de layout: el aviso vive DENTRO de la ranura `.acc-estado` (altura fija), que sigue al formulario.
    const aviso = c.querySelector('[role="status"]')!;
    const ranura = c.querySelector(".acc-estado")!;
    expect(ranura.contains(aviso)).toBe(true);
    expect(ranura.getAttribute("data-estado")).toBe("enviado");
    expect(c.querySelector("form")!.compareDocumentPosition(ranura) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("idle, error de correo, error del servidor y enviado reusan LA MISMA ranura: nunca hay mas de un mensaje ni nodos fuera de ella", async () => {
    iniciarMagicLink.mockResolvedValueOnce({ ok: false, error: "Demasiados intentos" }).mockResolvedValueOnce({ ok: true });
    const c = await montar();
    const ranura = c.querySelector(".acc-estado")!;
    expect(ranura.getAttribute("data-estado")).toBe("reposo");
    await submitForm(c.querySelector("form")!);
    expect(ranura.getAttribute("data-estado")).toBe("error");
    expect(ranura.querySelector('[role="alert"]')).not.toBeNull();
    changeValue(correo(c), "a@b.com");
    await submitForm(c.querySelector("form")!);
    expect(ranura.querySelector('[role="alert"]')!.textContent).toBe("Demasiados intentos");
    await submitForm(c.querySelector("form")!);
    expect(ranura.getAttribute("data-estado")).toBe("enviado");
    expect(ranura.querySelector('[role="alert"]')).toBeNull();
    // Todo mensaje (status/alert) vive en la ranura: el resto de la pantalla no inserta bloques.
    expect(c.querySelectorAll('[role="status"], [role="alert"]').length).toBe(1);
  });

  it("la etiqueta del boton no cambia de caja al enviar: 'Enviando…' ya existe apilada y solo cambia cual es invisible", async () => {
    let terminar: (v: { ok: boolean }) => void = () => undefined;
    iniciarMagicLink.mockReturnValue(new Promise((r) => (terminar = r)));
    const c = await montar();
    const boton = [...c.querySelectorAll("button")].find((b) => b.getAttribute("type") === "submit")!;
    const textos = () => [...boton.querySelectorAll(".acc-pila > span")].map((n) => [n.textContent, n.classList.contains("invisible")]);
    expect(textos()).toEqual([["Continuar con correo", false], ["Reintentar en 60 s", true], ["Enviando…", true]]);
    changeValue(correo(c), "a@b.com");
    await submitForm(c.querySelector("form")!);
    expect(boton.getAttribute("aria-busy")).toBe("true");
    expect(textos()).toEqual([["Continuar con correo", true], ["Reintentar en 60 s", true], ["Enviando…", false]]);
    terminar({ ok: true });
    await act(async () => {
      await flushMicrotasks();
    });
  });

  it("magic link rechazado por el servidor muestra el mensaje inline (role=alert) y deja el formulario", async () => {
    iniciarMagicLink.mockResolvedValue({ ok: false, error: "Demasiados intentos" });
    const c = await montar();
    changeValue(correo(c), "a@b.com");
    await submitForm(c.querySelector("form")!);
    expect(c.querySelector('p[role="alert"]')!.textContent).toBe("Demasiados intentos");
    expect(c.querySelector('[role="status"]')).toBeNull();
    expect(c.querySelector("form")).not.toBeNull();
  });

  it("muestra el mensaje humano de ?google_error= y de ?magic_link_error= (nunca el codigo crudo)", async () => {
    let c = await montar({}, "/restaurantes/login?google_error=state_expirado");
    expect(c.querySelector('[role="alert"]')!.textContent).toContain("venció");
    expect(c.textContent).not.toContain("state_expirado");
    rendered!.unmount();
    c = await montar({}, "/restaurantes/login?magic_link_error=cualquiera");
    expect(c.querySelector('p[role="alert"]')).not.toBeNull();
  });

  it("?sesion=vencida explica por qué se volvió al acceso", async () => {
    await montar({}, "/restaurantes/login?sesion=vencida");
    expect(rendered!.container.querySelector('[role="alert"]')?.textContent).toContain("Tu sesión venció");
  });

  it("con la sesión abierta el formulario sigue a la vista y ofrece continuar con esa cuenta, salvo que se vuelva con un motivo", async () => {
    window.localStorage.setItem("atiende.restaurantes.session", JSON.stringify({ token: "t", refreshToken: "r", email: "a@b.mx", organizations: [{ id: "o", slug: "uno", nombre: "Uno", vertical: "restaurantes", rol: "owner" }] }));
    try {
      await montar();
      expect(rendered!.container.querySelector("form")).not.toBeNull();
      const abierta = rendered!.container.querySelector('[aria-label="Sesión abierta"]')!;
      expect(abierta.textContent).toContain("a@b.mx");
      expect(abierta.querySelector("a")!.getAttribute("href")).toBe("/restaurantes/uno");
      rendered!.unmount();
      await montar({}, "/restaurantes/login?magic_link_error=invalido");
      expect(rendered!.container.querySelector("form")).not.toBeNull();
      expect(rendered!.container.querySelector('[aria-label="Sesión abierta"]')).toBeNull();
    } finally {
      window.localStorage.removeItem("atiende.restaurantes.session");
    }
  });

  it("los metodos son props: sin Google ni su aviso, sin separador y sin consultar al servidor", async () => {
    const c = await montar({ metodos: { google: false } });
    expect(c.textContent).not.toContain("Continuar con Google");
    expect(verificarGoogle).not.toHaveBeenCalled();
    expect(c.querySelector("form")).not.toBeNull();
  });

  it("sin magic link solo queda Google", async () => {
    const c = await montar({ metodos: { magicLink: false } });
    expect(c.querySelector("form")).toBeNull();
    expect(c.textContent).toContain("Continuar con Google");
  });
});

describe("VerticalLogin: reenvío", () => {
  it("tras enviar hay que esperar 60 s para pedir otro enlace", async () => {
    iniciarMagicLink.mockResolvedValue({ ok: true });
    const c = await montar();
    changeValue(correo(c), "a@b.com");
    await submitForm(c.querySelector("form")!);
    const boton = c.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(boton.disabled).toBe(true);
    expect(boton.querySelector(".acc-pila > span:not(.invisible)")!.textContent).toMatch(/^Reintentar en (60|59) s$/);
    await submitForm(c.querySelector("form")!);
    expect(iniciarMagicLink).toHaveBeenCalledTimes(1);
  });

  it("?lang=en pone la pantalla en inglés sin tocar la vertical", async () => {
    const c = await montar({}, "/restaurantes/login?lang=en");
    expect(c.querySelector("h1")!.textContent).toContain("Welcome to atiende restaurants");
    expect(c.textContent).toContain("Continue with email");
  });
});

describe("entrar con contraseña", () => {
  const SESION = { token: "t", refreshToken: "r", email: "ana@negocio.mx", fullName: "Ana", organizations: [{ organizationId: "o1", slug: "demo", name: "Demo", vertical: "restaurantes", verticalRole: "admin", platformRole: "admin", propertyIds: null }] };
  const fetchReal = globalThis.fetch;
  const pedir = vi.fn<typeof fetch>();
  const respuesta = (cuerpo: unknown, status = 200) => {
    pedir.mockReset().mockImplementation(async () => new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json" } }));
    globalThis.fetch = pedir;
  };
  const clave = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[type="password"]');
  const metodo = (c: HTMLElement) => c.querySelector<HTMLButtonElement>(".acc-metodo");
  const asentar = (listo: () => boolean) => act(async () => {
    for (let i = 0; i < 30 && !listo(); i++) await new Promise((ok) => setTimeout(ok, 10));
  });
  async function intentar(c: HTMLElement) {
    changeValue(correo(c), "Ana@negocio.mx");
    changeValue(clave(c)!, "clave-inventada");
    await submitForm(c.querySelector("form")!);
  }
  afterEach(() => {
    globalThis.fetch = fetchReal;
    window.localStorage.clear();
  });

  it("el enlace por correo es lo normal; el cambio de método conserva el correo y regresa", async () => {
    const c = await montar({ onLoggedIn: vi.fn() });
    expect(clave(c)).toBeNull();
    changeValue(correo(c), "ana@negocio.mx");
    click(metodo(c)!);
    expect(clave(c)).not.toBeNull();
    expect(correo(c).value).toBe("ana@negocio.mx");
    click(metodo(c)!);
    expect(clave(c)).toBeNull();
    expect(c.textContent).toContain("Continuar con correo");
  });

  it("entra con POST /auth/login, guarda la sesión y no manda ningún enlace", async () => {
    respuesta(SESION);
    const onLoggedIn = vi.fn();
    const c = await montar({ onLoggedIn }, "/restaurantes/login?metodo=contrasena");
    await intentar(c);
    await asentar(() => onLoggedIn.mock.calls.length > 0);
    expect(onLoggedIn).toHaveBeenCalledOnce();
    const [url, init] = pedir.mock.calls[0]!;
    expect(String(url)).toBe("https://api.test/auth/login");
    expect(JSON.parse(String(init!.body))).toEqual({ email: "ana@negocio.mx", password: "clave-inventada" });
    expect(iniciarMagicLink).not.toHaveBeenCalled();
  });

  it("si falla lo dice en la misma ranura y no deja la contraseña escrita", async () => {
    respuesta({ message: "x" }, 401);
    const onLoggedIn = vi.fn();
    const c = await montar({ onLoggedIn }, "/restaurantes/login?metodo=contrasena");
    await intentar(c);
    await asentar(() => c.querySelector(".acc-estado [role=alert]") !== null);
    expect(c.querySelector(".acc-estado")!.textContent).toContain("Correo o contraseña incorrectos.");
    expect(clave(c)!.value).toBe("");
    expect(onLoggedIn).not.toHaveBeenCalled();
  });

  it("con verificación en dos pasos no entra hasta dar el código", async () => {
    respuesta({ code: "second_factor_required", reto: "reto-1" }, 403);
    const onLoggedIn = vi.fn();
    const c = await montar({ onLoggedIn }, "/restaurantes/login?metodo=contrasena");
    await intentar(c);
    await asentar(() => clave(c) === null);
    expect(clave(c)).toBeNull();
    expect(onLoggedIn).not.toHaveBeenCalled();
  });

  it("sin onLoggedIn no se ofrece contraseña", async () => {
    const c = await montar({}, "/restaurantes/login?metodo=contrasena");
    expect(metodo(c)).toBeNull();
    expect(clave(c)).toBeNull();
  });
});
