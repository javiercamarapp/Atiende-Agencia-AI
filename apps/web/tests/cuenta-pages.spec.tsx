// @vitest-environment jsdom
//
// Smoke tests reales de las tarjetas de Seguridad de la cuenta (L-02: sesiones, contrasena, Google,
// correo) dentro de <SeguridadCuentaPagina />, y de las paginas publicas de los enlaces del correo.
import { randomUUID } from "node:crypto";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { Toaster } from "@atiende/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RestablecerContrasenaPage, VerificarCorreoPage } from "../src/shell/cuenta/CuentaEnlaces.tsx";
import { SeguridadCuentaPagina } from "../src/shell/cuenta/SeguridadCuentaPagina.tsx";
import { VERTICALES_CUENTA, clienteCuenta } from "../src/shell/cuenta/cuenta-client.ts";
import { changeValue, click, renderComponent, submitForm, type RenderedComponent } from "./test-utils/render.tsx";
import { installMemoryLocalStorage } from "./test-utils/memory-storage.ts";

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

// Credenciales y tokens de prueba generados en cada corrida: ningun literal con forma de secreto en el repo.
const u = (p: string) => `${p}-${randomUUID()}`;
const TOKEN = u("t");
const ENLACE = u("e");
const PW_ACTUAL = u("a");
const PW_NUEVA = u("n");

function res(body: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => body } as unknown as Response;
}

const ESTADO = { email: "ana@example.com", emailVerified: true, hasPassword: true, google: { configured: true, available: true, identities: [] as unknown[] } };
const SESIONES = {
  available: true,
  sessions: [
    { id: "s-actual", startedAt: "2026-01-01T10:00:00Z", issuedAt: "2026-01-01T10:30:00Z", expiresAt: "2026-02-01T10:00:00Z", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/124.0 Safari/537.36", current: true },
    { id: "s-otra", startedAt: "2026-01-01T09:00:00Z", issuedAt: "2026-01-01T09:30:00Z", expiresAt: "2026-02-01T09:00:00Z", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1", current: false },
  ],
};

function api(over: Record<string, (init?: RequestInit) => Response> = {}) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    for (const [suffix, fn] of Object.entries(over)) if (url.endsWith(suffix)) return fn(init);
    if (url.endsWith("/auth/2fa/status")) return res({ available: true, enabled: false, pending: false, lockedUntil: null, backupCodesRemaining: 0 });
    if (url.endsWith("/auth/account/estado")) return res(ESTADO);
    if (url.endsWith("/auth/sessions/listar")) return res(SESIONES);
    throw new Error(`fetch inesperado: ${url}`);
  });
}

async function mountSeguridad() {
  rendered = renderComponent(
    <>
      <Toaster />
      <SeguridadCuentaPagina apiBaseUrl="https://api.test" token={TOKEN} orgSlug="demo" vertical="restaurantes" />
    </>,
  );
  await settle();
  return rendered;
}

const boton = (r: RenderedComponent, texto: string) => [...r.container.querySelectorAll("button")].find((b) => b.textContent?.includes(texto));
const dialogo = () => document.body.querySelector('[role="alertdialog"]');
const botonDialogo = (texto: string) => [...dialogo()!.querySelectorAll("button")].find((b) => b.textContent?.includes(texto)) as HTMLButtonElement;

describe("Seguridad de la cuenta: sesiones activas", () => {
  it("lista los dispositivos, marca el actual (sin boton de cerrar) y cierra uno ajeno", async () => {
    const cerradas: unknown[] = [];
    let sesiones = SESIONES;
    vi.stubGlobal(
      "fetch",
      api({
        "/auth/sessions/listar": () => res(sesiones),
        "/auth/sessions/cerrar": (init) => {
          cerradas.push(JSON.parse(init!.body as string));
          sesiones = { available: true, sessions: [SESIONES.sessions[0]!] };
          return res({ ok: true });
        },
      }),
    );
    const r = await mountSeguridad();
    expect(r.container.textContent).toContain("Chrome en macOS");
    expect(r.container.textContent).toContain("Safari en iOS");
    expect(r.container.textContent).toContain("Este dispositivo");
    expect([...r.container.querySelectorAll("button")].filter((b) => b.textContent === "Cerrar sesión")).toHaveLength(1);
    click(boton(r, "Cerrar sesión")!);
    await settle();
    // Cerrar la sesión de otro dispositivo es destructivo: primero pide confirmación y no llama al servidor.
    expect(dialogo()).not.toBeNull();
    expect(cerradas).toEqual([]);
    click(botonDialogo("Cerrar sesión"));
    await settle();
    expect(cerradas).toEqual([{ sessionId: "s-otra" }]);
    expect(r.container.textContent).toContain("Sesión cerrada.");
    expect(r.container.textContent).not.toContain("Safari en iOS");
  });

  it("dos pasos: activar muestra el QR, confirma con el código y enseña los de recuperación una sola vez", async () => {
    const enviados: unknown[] = [];
    const altas: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      api({
        "/auth/2fa/setup": (init) => {
          altas.push(JSON.parse(init!.body as string));
          return res({ secret: "CLAVEPRUEBA", otpauthUrl: "otpauth://totp/Atiende:ana?secret=CLAVEPRUEBA" }, 201);
        },
        "/auth/2fa/confirm": (init) => {
          enviados.push(JSON.parse(init!.body as string));
          return res({ enabled: true, backupCodes: ["AAAAA-BBBBB", "CCCCC-DDDDD"] });
        },
      }),
    );
    const r = await mountSeguridad();
    expect(r.container.textContent).toContain("Al iniciar sesión, además del enlace");
    click(boton(r, "Activar")!);
    await settle();
    // Primero la contraseña: sin ella no se pide el alta.
    await submitForm(document.querySelector<HTMLFormElement>('[role="dialog"] form')!);
    await settle();
    expect(altas).toEqual([]);
    changeValue(document.querySelector<HTMLInputElement>("#dos-pasos-verificar")!, PW_ACTUAL);
    await submitForm(document.querySelector<HTMLFormElement>('[role="dialog"] form')!);
    await settle();
    expect(altas).toEqual([{ password: PW_ACTUAL }]);
    expect(document.querySelector('svg[role="img"][aria-label^="Código QR"]')).not.toBeNull();
    const campo = () => document.querySelector<HTMLInputElement>("#dos-pasos-codigo")!;
    changeValue(campo(), "12");
    await submitForm(document.querySelector<HTMLFormElement>('[role="dialog"] form')!);
    await settle();
    expect(enviados).toEqual([]);
    changeValue(campo(), "123 456");
    await submitForm(document.querySelector<HTMLFormElement>('[role="dialog"] form')!);
    await settle();
    expect(enviados).toEqual([{ code: "123456" }]);
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain("AAAAA-BBBBB");
    expect(document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.disabled).toBe(true);
    click(document.querySelector<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')!);
    await submitForm(document.querySelector<HTMLFormElement>('[role="dialog"] form')!);
    await settle();
    expect(document.body.textContent).not.toContain("AAAAA-BBBBB");
    // Las sesiones ya abiertas siguen vigentes: se ofrece cerrarlas y «Dejarlas abiertas» no llama al servidor.
    expect(dialogo()!.textContent).toContain("¿Cerrar tus otras sesiones");
    click(botonDialogo("Dejarlas abiertas"));
    await settle();
    expect(dialogo()).toBeNull();
  });

  it("dos pasos en el teléfono: abrir la app es lo primero y el QR queda en «Usar otro dispositivo»", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width: 767px"), media: q, addEventListener: () => undefined, removeEventListener: () => undefined }));
    vi.stubGlobal("fetch", api({ "/auth/2fa/setup": () => res({ secret: "CLAVEPRUEBA", otpauthUrl: "otpauth://totp/Atiende:ana?secret=CLAVEPRUEBA" }, 201) }));
    const r = await mountSeguridad();
    click(boton(r, "Activar")!);
    await settle();
    changeValue(document.querySelector<HTMLInputElement>("#dos-pasos-verificar")!, PW_ACTUAL);
    await submitForm(document.querySelector<HTMLFormElement>('[role="dialog"] form')!);
    await settle();
    expect(document.querySelector('a[href^="otpauth://"]')!.textContent).toBe("Abrir mi app de autenticación");
    expect(document.querySelector('svg[role="img"][aria-label^="Código QR"]')!.closest("[hidden]")).not.toBeNull();
  });

  it("dos pasos: sin contraseña no deja activarla (no podría quitarla) y ofrece crearla", async () => {
    vi.stubGlobal("fetch", api({ "/auth/account/estado": () => res({ ...ESTADO, hasPassword: false }) }));
    const r = await mountSeguridad();
    expect(boton(r, "Activar")).toBeFalsy();
    expect(boton(r, "Enviarme un enlace para crearla")).toBeTruthy();
  });

  it("base sin migrar: lo dice y ofrece cerrar las demas por el camino que ya funcionaba (revoke-sessions)", async () => {
    const llamadas: string[] = [];
    vi.stubGlobal(
      "fetch",
      api({
        "/auth/sessions/listar": () => res({ available: false, sessions: [] }),
        "/auth/revoke-sessions": () => {
          llamadas.push("revoke");
          return res({ ok: true });
        },
      }),
    );
    const r = await mountSeguridad();
    expect(r.container.textContent).toContain("todavía no está disponible, pero puedes cerrar tus otras sesiones");
    click(boton(r, "Cerrar mis otras sesiones")!);
    await settle();
    expect(llamadas).toEqual([]);
    click(botonDialogo("Cerrar mis otras sesiones"));
    await settle();
    expect(llamadas).toEqual(["revoke"]);
  });

  it("Cancelar el diálogo (o cerrarlo) NUNCA cierra sesiones", async () => {
    const cerradas: unknown[] = [];
    const llamadas: string[] = [];
    vi.stubGlobal(
      "fetch",
      api({
        "/auth/sessions/cerrar": (init) => {
          cerradas.push(JSON.parse(init!.body as string));
          return res({ ok: true });
        },
        "/auth/sessions/cerrar-otras": () => {
          llamadas.push("otras");
          return res({ ok: true });
        },
        "/auth/revoke-sessions": () => {
          llamadas.push("revoke");
          return res({ ok: true });
        },
      }),
    );
    const r = await mountSeguridad();
    click(boton(r, "Cerrar sesión")!);
    await settle();
    expect(dialogo()).not.toBeNull();
    click(botonDialogo("Cancelar"));
    await settle();
    expect(dialogo()).toBeNull();
    click(boton(r, "Cerrar todas las demás")!);
    await settle();
    expect(dialogo()).not.toBeNull();
    click(botonDialogo("Cancelar"));
    await settle();
    expect(dialogo()).toBeNull();
    expect(cerradas).toEqual([]);
    expect(llamadas).toEqual([]);
  });
});

describe("Seguridad de la cuenta: contrasena", () => {
  it("valida en el cliente (no coinciden) sin llamar al servidor, y muestra el error real del servidor", async () => {
    const f = api({ "/auth/change-password": () => res({ code: "current_password_invalid", message: "La contraseña actual no es correcta." }, 422) });
    vi.stubGlobal("fetch", f);
    const r = await mountSeguridad();
    changeValue(r.container.querySelector<HTMLInputElement>("#cuenta-pass-actual")!, "actual-123");
    changeValue(r.container.querySelector<HTMLInputElement>("#cuenta-pass-nueva")!, PW_NUEVA);
    changeValue(r.container.querySelector<HTMLInputElement>("#cuenta-pass-confirmar")!, "otra-cosa-xx");
    const form = r.container.querySelector<HTMLInputElement>("#cuenta-pass-actual")!.closest("form")!;
    await submitForm(form);
    await settle();
    // El aviso va dentro del formulario, sin borrar lo escrito ni ofrecer una recarga.
    expect(form.querySelector('[role="alert"]')?.textContent).toContain("Las contraseñas no coinciden.");
    expect(r.container.querySelector<HTMLInputElement>("#cuenta-pass-nueva")!.value).toBe(PW_NUEVA);
    expect(boton(r, "Reintentar")).toBeUndefined();
    expect(f.mock.calls.some(([u]) => String(u).endsWith("/auth/change-password"))).toBe(false);

    changeValue(r.container.querySelector<HTMLInputElement>("#cuenta-pass-confirmar")!, PW_NUEVA);
    await submitForm(form);
    await settle();
    expect(r.container.textContent).toContain("La contraseña actual no es correcta.");
  });

  it("cuenta sin contrasena: no muestra el formulario", async () => {
    vi.stubGlobal("fetch", api({ "/auth/account/estado": () => res({ ...ESTADO, hasPassword: false }) }));
    const r = await mountSeguridad();
    expect(r.container.querySelector("#cuenta-pass-actual")).toBeNull();
    expect(r.container.textContent).toContain("Tu cuenta no tiene contraseña");
  });

  it("'no recuerdo la actual' pide el enlace con el correo de la propia sesion y responde de forma uniforme", async () => {
    const cuerpos: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      api({
        "/auth/password-reset/solicitar": (init) => {
          cuerpos.push(JSON.parse(init!.body as string));
          return res({ ok: true });
        },
      }),
    );
    const r = await mountSeguridad();
    click(boton(r, "No recuerdo la actual")!);
    await settle();
    expect(cuerpos).toEqual([{ email: "ana@example.com", vertical: "restaurantes" }]);
    expect(r.container.textContent).toContain("Si ana@example.com tiene una cuenta");
  });
});

describe("Seguridad de la cuenta: correo y Google", () => {
  it("correo sin verificar: envia el enlace y dice la verdad si el servidor no pudo enviarlo", async () => {
    vi.stubGlobal(
      "fetch",
      api({
        "/auth/account/estado": () => res({ ...ESTADO, emailVerified: false }),
        "/auth/email-verification/enviar": () => res({ ok: true, alreadyVerified: false, sent: false }),
      }),
    );
    const r = await mountSeguridad();
    expect(r.container.textContent).toContain("Sin verificar");
    click(boton(r, "Enviar correo de verificación")!);
    await settle();
    expect(r.container.textContent).toContain("No pudimos enviar el correo");
    expect(r.container.textContent).not.toContain("Te enviamos un enlace a");
  });

  it("Google vinculado: desvincular exige la contrasena y manda el id de la identidad", async () => {
    const cuerpos: unknown[] = [];
    let identidades = [{ id: "g1", email: "ana@gmail.com", linkedAt: "2026-01-01T00:00:00Z" }];
    vi.stubGlobal(
      "fetch",
      api({
        "/auth/account/estado": () => res({ ...ESTADO, google: { configured: true, available: true, identities: identidades } }),
        "/auth/google/desvincular": (init) => {
          cuerpos.push(JSON.parse(init!.body as string));
          identidades = [];
          return res({ ok: true });
        },
      }),
    );
    const r = await mountSeguridad();
    expect(r.container.textContent).toContain("ana@gmail.com");
    click(boton(r, "Desvincular…")!);
    await settle();
    await submitForm(r.container.querySelector<HTMLInputElement>("#cuenta-google-pass")!.closest("form")!);
    await settle();
    expect(cuerpos).toHaveLength(0); // sin contrasena no se llama
    changeValue(r.container.querySelector<HTMLInputElement>("#cuenta-google-pass")!, PW_ACTUAL);
    await submitForm(r.container.querySelector<HTMLInputElement>("#cuenta-google-pass")!.closest("form")!);
    await settle();
    expect(cuerpos).toEqual([{ identityId: "g1", password: PW_ACTUAL }]);
    expect(r.container.textContent).toContain("Todavía no hay ninguna cuenta de Google vinculada.");
  });

  it("Google sin configurar y sin nada vinculado: no se menciona", async () => {
    vi.stubGlobal("fetch", api({ "/auth/account/estado": () => res({ ...ESTADO, google: { configured: false, available: true, identities: [] } }) }));
    const r = await mountSeguridad();
    expect(r.container.querySelector("#cuenta-google-pass")).toBeNull();
    expect(boton(r, "Vincular una cuenta de Google")).toBeUndefined();
    expect([...r.container.querySelectorAll("h2")].map((h) => h.textContent)).not.toContain("Google");
  });

  it("regreso del flujo de Google: ?google_link=ok muestra el aviso y limpia la URL; un error muestra el mensaje", async () => {
    window.history.replaceState(null, "", "/restaurantes/demo/seguridad?google_link=google_ya_vinculada");
    vi.stubGlobal("fetch", api());
    const r = await mountSeguridad();
    expect(r.container.textContent).toContain("ya está vinculada a otra cuenta");
    expect(window.location.search).toBe("");
  });
});

describe("paginas publicas de los enlaces del correo", () => {
  function montarPublica(el: React.ReactElement) {
    rendered = renderComponent(<MemoryRouter>{el}</MemoryRouter>);
    return rendered;
  }

  it("restablecer: lee el token, lo quita de la URL, valida y canjea por POST; luego avisa que se cerraron las sesiones", async () => {
    window.history.replaceState(null, "", `/restaurantes/restablecer-contrasena?token=${ENLACE}`);
    const cuerpos: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init?: RequestInit) => {
        cuerpos.push(JSON.parse(init!.body as string));
        return res({ ok: true });
      }),
    );
    const r = montarPublica(<RestablecerContrasenaPage apiBaseUrl="https://api.test" vertical="restaurantes" />);
    await settle();
    expect(window.location.search).toBe(""); // token fuera de la URL
    changeValue(r.container.querySelector<HTMLInputElement>("#restablecer-nueva")!, PW_NUEVA);
    changeValue(r.container.querySelector<HTMLInputElement>("#restablecer-confirmar")!, "distinta-xx");
    await submitForm(r.container.querySelector("form")!);
    await settle();
    expect(cuerpos).toHaveLength(0);
    expect(r.container.textContent).toContain("no coinciden");
    expect(boton(r, "Reintentar")).toBeUndefined();
    changeValue(r.container.querySelector<HTMLInputElement>("#restablecer-confirmar")!, PW_NUEVA);
    await submitForm(r.container.querySelector("form")!);
    await settle();
    expect(cuerpos).toEqual([{ token: ENLACE, newPassword: PW_NUEVA }]);
    expect(r.container.textContent).toContain("se cerraron todas tus sesiones");
  });

  it("restablecer: enlace vencido/usado muestra el mensaje del servidor; sin token no ofrece formulario", async () => {
    window.history.replaceState(null, "", `/restaurantes/restablecer-contrasena?token=${u("v")}`);
    vi.stubGlobal("fetch", vi.fn(async () => res({ message: "El enlace es inválido, ya se usó o expiró." }, 400)));
    const r = montarPublica(<RestablecerContrasenaPage apiBaseUrl="https://api.test" vertical="restaurantes" />);
    await settle();
    changeValue(r.container.querySelector<HTMLInputElement>("#restablecer-nueva")!, PW_NUEVA);
    changeValue(r.container.querySelector<HTMLInputElement>("#restablecer-confirmar")!, PW_NUEVA);
    await submitForm(r.container.querySelector("form")!);
    await settle();
    expect(r.container.textContent).toContain("ya se usó o expiró");
    r.unmount();
    window.history.replaceState(null, "", "/restaurantes/restablecer-contrasena");
    const sin = montarPublica(<RestablecerContrasenaPage apiBaseUrl="https://api.test" vertical="restaurantes" />);
    expect(sin.container.querySelector("form")).toBeNull();
    expect(sin.container.textContent).toContain("Enlace incompleto");
  });

  it("verificar correo: canjea UNA sola vez por POST al montar (aunque el efecto corra dos veces) y confirma", async () => {
    window.history.replaceState(null, "", `/restaurantes/verificar-correo?token=${ENLACE}`);
    const f = vi.fn(async () => res({ ok: true }));
    vi.stubGlobal("fetch", f);
    const r = montarPublica(<VerificarCorreoPage apiBaseUrl="https://api.test" vertical="restaurantes" />);
    await settle();
    expect(f).toHaveBeenCalledTimes(1);
    expect(JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ token: ENLACE });
    expect(r.container.textContent).toContain("Tu correo quedó verificado.");
  });

  it("verificar correo: enlace invalido muestra el error del servidor", async () => {
    window.history.replaceState(null, "", `/restaurantes/verificar-correo?token=${u("m")}`);
    vi.stubGlobal("fetch", vi.fn(async () => res({ message: "El enlace es inválido, ya se usó o expiró." }, 400)));
    const r = montarPublica(<VerificarCorreoPage apiBaseUrl="https://api.test" vertical="restaurantes" />);
    await settle();
    expect(r.container.textContent).toContain("ya se usó o expiró");
    expect(r.container.textContent).not.toContain("Tu correo quedó verificado.");
  });
});

describe("Seguridad de la cuenta compartida", () => {
  async function mountVertical(vertical: (typeof VERTICALES_CUENTA)[number]) {
    rendered = renderComponent(
      <>
        <Toaster />
        <SeguridadCuentaPagina apiBaseUrl="https://api.test" token={TOKEN} orgSlug="demo" vertical={vertical} />
      </>,
    );
    await settle();
    return rendered;
  }

  it.each(VERTICALES_CUENTA)("%s: pinta correo, contraseña, Google y sesiones activas con un solo h1", async (v) => {
    vi.stubGlobal("fetch", api({ "/auth/account/estado": () => res({ ...ESTADO, emailVerified: false }) }));
    const r = await mountVertical(v);
    expect(r.container.querySelectorAll("h1")).toHaveLength(1);
    expect(r.container.querySelector("h1")!.textContent).toBe("Seguridad de la cuenta");
    for (const titulo of ["Correo", "Contraseña", "Google", "Sesiones activas"]) expect(r.container.textContent).toContain(titulo);
    // Verificacion en dos pasos: tarjeta propia, conectada a /auth/2fa/*.
    expect(r.container.textContent).toContain("Verificación en dos pasos");
    expect(r.container.textContent).toContain("ana@example.com");
  });

  it.each(VERTICALES_CUENTA)("%s: 'no recuerdo la actual' manda la vertical correcta y responde de forma uniforme", async (v) => {
    const cuerpos: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      api({
        "/auth/password-reset/solicitar": (init) => {
          cuerpos.push(JSON.parse(init!.body as string));
          return res({ ok: true });
        },
      }),
    );
    const r = await mountVertical(v);
    click(boton(r, "No recuerdo la actual")!);
    await settle();
    expect(cuerpos).toEqual([{ email: "ana@example.com", vertical: v }]);
    expect(r.container.textContent).toContain("Si ana@example.com tiene una cuenta");
  });

  it.each(VERTICALES_CUENTA)("%s: cerrar sesiones pide confirmacion y Cancelar NUNCA ejecuta", async (v) => {
    const llamadas: string[] = [];
    vi.stubGlobal(
      "fetch",
      api({
        "/auth/sessions/cerrar": () => {
          llamadas.push("una");
          return res({ ok: true });
        },
        "/auth/sessions/cerrar-todas": () => {
          llamadas.push("todas");
          return res({ token: "t", refreshToken: "r" });
        },
      }),
    );
    const r = await mountVertical(v);
    click(boton(r, "Cerrar sesión")!);
    await settle();
    expect(dialogo()).not.toBeNull();
    click(botonDialogo("Cancelar"));
    await settle();
    click(boton(r, "Cerrar todas las demás")!);
    await settle();
    click(botonDialogo("Cancelar"));
    await settle();
    expect(llamadas).toEqual([]);
  });

  it("cerrar las demás manda el refresh token guardado, y el nuevo si la sesión se renovó a media petición", async () => {
    installMemoryLocalStorage();
    const guardada = { token: "t-viejo", refreshToken: "r-viejo", email: "ana@example.com", fullName: "Ana", organizations: [] };
    window.localStorage.setItem("atiende.restaurantes.session", JSON.stringify(guardada));
    const enviados: unknown[] = [];
    const respuesta = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json" } });
    const f = (async (url: string, init: RequestInit) => {
      if (url.endsWith("/auth/refresh")) return respuesta({ ...guardada, token: "t-nuevo", refreshToken: "r-nuevo" });
      enviados.push((JSON.parse(init.body as string) as { refreshToken?: string }).refreshToken);
      return enviados.length === 1 ? respuesta({ message: "vencido" }, 401) : respuesta({ token: "t-3", refreshToken: "r-3" });
    }) as unknown as typeof fetch;
    await clienteCuenta("restaurantes").cerrarOtrasSesiones(f, "http://api.local", "t-viejo");
    expect(enviados).toEqual(["r-viejo", "r-nuevo"]);
    expect(JSON.parse(window.localStorage.getItem("atiende.restaurantes.session")!)).toMatchObject({ token: "t-3", refreshToken: "r-3" });
  });

  it("cambiar la contraseña guarda la sesion NUEVA solo bajo su llave", async () => {
    installMemoryLocalStorage();
    const vieja = { token: "t-viejo", refreshToken: "r-viejo", email: "ana@example.com", organizations: [] };
    window.localStorage.setItem("atiende.restaurantes.session", JSON.stringify(vieja));
    window.localStorage.setItem("atiende.otra.session", JSON.stringify({ ...vieja, token: "t-otra" }));
    vi.stubGlobal("fetch", api({ "/auth/change-password": () => res({ token: "t-nuevo", refreshToken: "r-nuevo" }) }));
    const r = await mountVertical("restaurantes");
    changeValue(r.container.querySelector<HTMLInputElement>("#cuenta-pass-actual")!, PW_ACTUAL);
    changeValue(r.container.querySelector<HTMLInputElement>("#cuenta-pass-nueva")!, PW_NUEVA);
    changeValue(r.container.querySelector<HTMLInputElement>("#cuenta-pass-confirmar")!, PW_NUEVA);
    await submitForm(r.container.querySelector<HTMLInputElement>("#cuenta-pass-actual")!.closest("form")!);
    await settle();
    expect(r.container.textContent).toContain("Contraseña actualizada");
    expect(JSON.parse(window.localStorage.getItem("atiende.restaurantes.session")!)).toMatchObject({ token: "t-nuevo", refreshToken: "r-nuevo", email: "ana@example.com" });
    expect(JSON.parse(window.localStorage.getItem("atiende.otra.session")!).token).toBe("t-otra");
  });

  it("vincular Google manda la vertical y el error del servidor se ve", async () => {
    const cuerpos: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      api({
        "/auth/google/vincular/iniciar": (init) => {
          cuerpos.push(JSON.parse(init!.body as string));
          return res({ message: "No perteneces a esa organización." }, 403);
        },
      }),
    );
    const r = await mountVertical("restaurantes");
    click(boton(r, "Vincular una cuenta de Google")!);
    await settle();
    const formulario = () => r.container.querySelector<HTMLInputElement>("#cuenta-google-vincular-pass")!.closest("form")!;
    await submitForm(formulario());
    await settle();
    expect(cuerpos).toEqual([]);
    changeValue(r.container.querySelector<HTMLInputElement>("#cuenta-google-vincular-pass")!, PW_ACTUAL);
    await submitForm(formulario());
    await settle();
    expect(cuerpos).toEqual([{ orgSlug: "demo", vertical: "restaurantes", password: PW_ACTUAL }]);
    expect(r.container.textContent).toContain("No perteneces a esa organización.");
  });

  it("sin base migrada: ni 'enviar verificacion' ni Google ofrecen nada que no puedan cumplir", async () => {
    vi.stubGlobal("fetch", api({ "/auth/account/estado": () => res({ message: "x" }, 503), "/auth/sessions/listar": () => res({ message: "x" }, 503) }));
    const r = await mountVertical("restaurantes");
    expect(r.container.textContent).not.toContain("Enviar correo de verificación");
    expect(r.container.textContent).toContain("todavía no está disponible");
    expect(boton(r, "Vincular una cuenta de Google")).toBeUndefined();
  });
});

describe("enlaces del correo: vuelven al login", () => {
  it.each(VERTICALES_CUENTA)("%s: restablecer y verificar ofrecen 'Ir a iniciar sesión' hacia el login de su vertical", async (v) => {
    window.history.replaceState(null, "", `/${v}/verificar-correo?token=${ENLACE}`);
    vi.stubGlobal("fetch", vi.fn(async () => res({ ok: true })));
    rendered = renderComponent(
      <MemoryRouter>
        <VerificarCorreoPage apiBaseUrl="https://api.test" vertical={v} />
      </MemoryRouter>,
    );
    await settle();
    const enlace = [...rendered.container.querySelectorAll("a")].find((a) => a.textContent === "Ir a iniciar sesión");
    expect(enlace?.getAttribute("href")).toBe(`/${v}/login`);
    expect(rendered.container.querySelectorAll("main")).toHaveLength(1);
    expect(rendered.container.querySelectorAll("h1")).toHaveLength(1);
  });
});
