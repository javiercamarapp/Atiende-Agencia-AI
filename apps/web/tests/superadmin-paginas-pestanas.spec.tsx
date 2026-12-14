// @vitest-environment jsdom
//
// Las paginas del superadmin que juntan pantallas en pestanas: cada pestana se abre por `?tab=`, monta su pantalla sin h1 propio
// (un solo h1, el de la pagina) y un `?tab=` desconocido cae en la primera. La API responde 500 a todo: aqui solo importa la
// composicion; los datos de cada pantalla se prueban en su propio spec.
import { act } from "react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { SuperAdminAgentesPestanasPage } from "../src/superadmin/pages/AgentesPestanas.tsx";
import { SuperAdminOperacionPage } from "../src/superadmin/pages/OperacionPestanas.tsx";
import { SuperAdminPrivacidadPestanasPage } from "../src/superadmin/pages/PrivacidadPestanas.tsx";
import { SuperAdminSeguridadPestanasPage } from "../src/superadmin/pages/SeguridadPestanas.tsx";
import { flushMicrotasks, renderComponent, type RenderedComponent } from "./test-utils/render.tsx";

let rendered: RenderedComponent | undefined;
afterEach(() => {
  rendered?.unmount();
  rendered = undefined;
  vi.unstubAllGlobals();
});

interface Caso {
  readonly ruta: string;
  readonly titulo: string;
  readonly pestanas: readonly (readonly [string, string])[];
  readonly pagina: () => ReactElement;
}

const props = { apiBaseUrl: "https://api.test", token: "tok" } as const;
const CASOS: readonly Caso[] = [
  {
    ruta: "/superadmin/agentes",
    titulo: "Agentes",
    pestanas: [
      ["panel", "Panel"],
      ["whatsapp", "WhatsApp y voz"],
      ["modelos", "Modelos"],
    ],
    pagina: () => <SuperAdminAgentesPestanasPage {...props} />,
  },
  {
    ruta: "/superadmin/operacion",
    titulo: "Operación",
    pestanas: [
      ["salud", "Salud"],
      ["interruptores", "Interruptores"],
      ["integraciones", "Integraciones"],
    ],
    pagina: () => <SuperAdminOperacionPage {...props} />,
  },
  {
    ruta: "/superadmin/seguridad",
    titulo: "Seguridad",
    pestanas: [
      ["mfa", "MFA y bitácora de acciones"],
      ["denegaciones", "Accesos denegados"],
    ],
    pagina: () => <SuperAdminSeguridadPestanasPage {...props} />,
  },
  {
    ruta: "/superadmin/privacidad",
    titulo: "Privacidad",
    pestanas: [
      ["arco", "Solicitudes ARCO"],
      ["supresion", "Supresión de contactos"],
    ],
    pagina: () => <SuperAdminPrivacidadPestanasPage {...props} />,
  },
];

async function montar(caso: Caso, tab: string | null): Promise<void> {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ message: "boom" }), text: async () => "boom" }) as unknown as Response));
  rendered = renderComponent(
    <MemoryRouter initialEntries={[tab === null ? caso.ruta : `${caso.ruta}?tab=${tab}`]}>
      <Routes>
        <Route path={caso.ruta} element={caso.pagina()} />
      </Routes>
    </MemoryRouter>,
  );
  await act(async () => {
    for (let i = 0; i < 8; i++) await flushMicrotasks();
  });
}

const h1s = () => [...rendered!.container.querySelectorAll("h1")].map((h) => h.textContent?.trim());
const activa = () => rendered!.container.querySelector('[role="tab"][data-state="active"]')?.textContent;

describe.each(CASOS)("$titulo", (caso) => {
  it("pinta sus pestanas en orden", async () => {
    await montar(caso, null);
    expect([...rendered!.container.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual(caso.pestanas.map(([, e]) => e));
    expect(activa()).toBe(caso.pestanas[0]![1]);
  });

  it.each(caso.pestanas.map(([valor, etiqueta]) => ({ valor, etiqueta })))("?tab=$valor abre «$etiqueta» con un solo h1", async ({ valor, etiqueta }) => {
    await montar(caso, valor);
    expect(activa()).toBe(etiqueta);
    expect(h1s()).toEqual([caso.titulo]);
  });

  it("un ?tab= desconocido cae en la primera pestana", async () => {
    await montar(caso, "no-existe");
    expect(activa()).toBe(caso.pestanas[0]![1]);
  });
});

describe("Operación", () => {
  it("dice que la salud de los webhooks de Meta no está disponible aún, sin inventar cifras", async () => {
    await montar(CASOS.find((c) => c.ruta === "/superadmin/operacion")!, null);
    expect(rendered!.container.textContent).toContain("Salud de los webhooks de Meta: no disponible aún");
  });
});
