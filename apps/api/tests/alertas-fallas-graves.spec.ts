// Fallas graves que antes solo se veian con el panel abierto y ahora salen tambien por los canales de alertas: 500 agrupados, OpenRouter sin saldo (402) y
// pantallas que fallan en el navegador.
import { describe, expect, it, vi } from "vitest";
import { CircuitBreaker, InMemoryBudgetLedgerStore, InMemoryCircuitBreakerStore, LlmGateway, OpenRouterError, type LlmProvider } from "@atiende/agent-core";
import { crearAgrupadorErrores, rutaSinIds, type AlertaSaliente, type DespachadorAlertas } from "../src/alertas/index.ts";
import { buildApp } from "../src/app.ts";
import { crearAvisoSinSaldo } from "../src/production/llm-gateway.ts";
import { depurarMensaje, RUTA_ERRORES_NAVEGADOR } from "../src/routes/errores-navegador.ts";
import { buildTestDeps } from "./fixtures.ts";
import { conEmisiones } from "./support/emisiones.ts";

function buzon(): { alertas: AlertaSaliente[]; despachador: DespachadorAlertas } {
  const alertas: AlertaSaliente[] = [];
  return { alertas, despachador: { notificar: async (a) => (alertas.push(a), { resultados: [] }) } };
}
const vaciar = () => new Promise((r) => setTimeout(r, 0));

describe("rutaSinIds", () => {
  it("quita ids, tokens y consulta; conserva la forma de la ruta", () => {
    expect(rutaSinIds("/v1/restaurantes/3f2a1b4c-0000-4000-8000-000000000001/admin/orders/12?tel=9991112222#x")).toBe("/v1/restaurantes/:id/admin/orders/:id");
    expect(rutaSinIds("/invitacion/aB3dE5fG7hJ9kL1mN3pQ")).toBe("/invitacion/:id");
    // Un código de seguimiento son 32 caracteres y puede no traer ni un número: tampoco queda en los registros.
    expect(rutaSinIds("/seguir/abcdefghijklmnopqrstuvwxyzABCDEF")).toBe("/seguir/:id");
    expect(rutaSinIds("/restaurantes/los-taquitos/pedidos")).toBe("/restaurantes/los-taquitos/pedidos");
    expect(rutaSinIds("/buscar/ana@example.com")).toBe("/buscar/:id");
  });
});

describe("errores agrupados", () => {
  it("avisa a la 1a, 10a y 100a repeticion y a lo mas de 5 errores distintos por hora; la hora siguiente empieza de cero", async () => {
    const { alertas, despachador } = buzon();
    let ms = 0;
    const g = crearAgrupadorErrores(despachador, () => ms);
    for (let i = 0; i < 12; i += 1) await g.registrar({ origen: "api", ruta: "GET /v1/a", clase: "Error" });
    expect(alertas).toHaveLength(2);
    expect(alertas[1]!.detalle).toContain("10 veces");
    for (let i = 0; i < 20; i += 1) await g.registrar({ origen: "api", ruta: `GET /v1/r${i}x`, clase: "Error" });
    expect(alertas).toHaveLength(2 + 4);
    // El navegador tiene su propio cupo: un reporte publico no puede tapar los 500.
    await g.registrar({ origen: "navegador", ruta: "/x", clase: "Error" });
    expect(alertas.at(-1)).toMatchObject({ severidad: "media" });
    ms = 60 * 60_000;
    await g.registrar({ origen: "api", ruta: "GET /v1/a", clase: "Error" });
    expect(alertas).toHaveLength(8);
  });

  it("un 500 real de la API avisa con ruta sin ids y clase + SQLSTATE, nunca el mensaje", async () => {
    const base = await buildTestDeps();
    const { alertas, despachador } = buzon();
    const consola = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const coreRepo = Object.create(base.deps.coreRepo) as typeof base.deps.coreRepo;
    coreRepo.findStaffByEmail = async () => {
      throw Object.assign(new Error("fallo con ana@example.com"), { code: "57014" });
    };
    try {
      const res = await buildApp({ ...base.deps, coreRepo, alertas: despachador }).request("/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "ana@example.com", password: "x".repeat(12) }) });
      expect(res.status).toBe(500);
      await vaciar();
      expect(alertas).toHaveLength(1);
      expect(alertas[0]).toMatchObject({ severidad: "alta", titulo: "Error interno en la API: POST /auth/login" });
      expect(alertas[0]!.detalle).toContain("code=57014");
      expect(JSON.stringify(alertas)).not.toContain("ana@");
    } finally {
      consola.mockRestore();
    }
  });
});

describe("OpenRouter sin saldo (402)", () => {
  const proveedor = (status: number): LlmProvider => ({
    id: "openrouter:x/y",
    countryOfResidence: "US",
    complete: async () => {
      throw new OpenRouterError(`OpenRouter ${status}`, status, { transient: false, ladderRetryable: true });
    },
  }) as unknown as LlmProvider;
  const pasarela = (status: number, onSinSaldo: (id: string) => void) => {
    const g = new LlmGateway({ breaker: new CircuitBreaker(new InMemoryCircuitBreakerStore()), budgetStore: new InMemoryBudgetLedgerStore(), budgetLimits: { maxRunUsd: 5, maxTenantDailyUsd: 5 }, onSinSaldo });
    g.registerLadder("rol", [proveedor(status)]);
    return g.complete({ tenantId: "t", runId: "r", lane: "interactive", role: "rol", request: { system: "", messages: [{ role: "user", content: "hola" }], maxOutputTokens: 10 } } as never).catch(() => undefined);
  };

  it("el gateway avisa con el 402 y no con otros fallos; un aviso que lanza no cambia el resultado", async () => {
    const aviso = vi.fn(() => {
      throw new Error("aviso roto");
    });
    await pasarela(402, aviso);
    expect(aviso).toHaveBeenCalledTimes(1);
    await pasarela(503, aviso);
    expect(aviso).toHaveBeenCalledTimes(1);
  });

  it("primer 402: campana critica y alerta con instrucciones; una por hora, y otra a la hora siguiente", async () => {
    const base = await buildTestDeps();
    const { alertas, despachador } = buzon();
    const { deps, emisiones } = conEmisiones(base.deps);
    let ahora = new Date("2026-12-24T10:05:00Z");
    const avisar = crearAvisoSinSaldo(deps.engine, despachador, () => ahora);
    avisar("a");
    avisar("b");
    await vaciar();
    expect(emisiones).toHaveLength(1);
    expect(emisiones[0]).toMatchObject({ evento: "superadmin.llm.sin_saldo", severidad: "critica", organizationId: null, dedupeKey: "superadmin.llm.sin_saldo:2026-12-24T10" });
    expect(alertas).toHaveLength(1);
    expect(alertas[0]).toMatchObject({ tipo: "openrouter_sin_saldo", severidad: "critica" });
    expect(alertas[0]!.detalle).toMatch(/sección Credits/);
    ahora = new Date("2026-12-24T11:01:00Z");
    avisar("a");
    await vaciar();
    expect(alertas).toHaveLength(2);
  });

  it("si otra instancia ya aviso en esta hora no repite; sin base, el aviso saliente sale igual", async () => {
    const base = await buildTestDeps();
    const otra = buzon();
    crearAvisoSinSaldo(conEmisiones(base.deps, { alEmitir: () => 0 }).deps.engine, otra.despachador)("a");
    const sinBase = buzon();
    crearAvisoSinSaldo({ withAppSession: async () => Promise.reject(new Error("sin base")) }, sinBase.despachador)("a");
    await vaciar();
    expect(otra.alertas).toHaveLength(0);
    expect(sinBase.alertas).toHaveLength(1);
  });
});

describe(`POST ${RUTA_ERRORES_NAVEGADOR}`, () => {
  const enviar = (app: ReturnType<typeof buildApp>, cuerpo: unknown, headers: Record<string, string> = {}) =>
    app.request(RUTA_ERRORES_NAVEGADOR, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.${Math.floor(Math.random() * 250)}`, ...headers }, body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo) });

  it("acepta un reporte, lo registra y lo alerta sin datos personales ni consulta de la direccion", async () => {
    const base = await buildTestDeps();
    const { alertas, despachador } = buzon();
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const res = await enviar(buildApp({ ...base.deps, alertas: despachador }), { tipo: "pantalla", nombre: "TypeError", mensaje: 'No carga https://app.test/x?tel=9991112222 "Ana Lopez" ana@example.com', ruta: "/restaurantes/x/pedidos/12?cliente=Ana" });
      expect(res.status).toBe(204);
      await vaciar();
      expect(alertas).toHaveLength(1);
      expect(alertas[0]!.titulo).toBe("Un navegador reportó una falla (sin verificar): /restaurantes/:cuenta/pedidos/:id");
      const todo = JSON.stringify(alertas) + aviso.mock.calls.join(" ");
      for (const dato of ["9991112222", "Ana", "ana@", "cliente="]) expect(todo).not.toContain(dato);
      // El texto libre del reporte solo queda en el log.
      expect(JSON.stringify(alertas)).not.toContain("No carga");
    } finally {
      aviso.mockRestore();
    }
  });

  it("rechaza cuerpo grande (413), forma invalida (400), otro origen (403) y el exceso por IP (429)", async () => {
    const app = buildApp((await buildTestDeps()).deps);
    expect((await enviar(app, { tipo: "pantalla", ruta: "/x", mensaje: "a".repeat(3000) })).status).toBe(413);
    expect((await enviar(app, { tipo: "otro", ruta: "/x" })).status).toBe(400);
    expect((await enviar(app, "null")).status).toBe(400);
    expect((await enviar(app, { tipo: "carga", ruta: "/x" }, { origin: "https://malo.example" })).status).toBe(403);
    const estados: number[] = [];
    for (let i = 0; i < 12; i += 1) estados.push((await enviar(app, { tipo: "carga", ruta: "/x" }, { "x-forwarded-for": "10.9.9.9" })).status);
    expect(estados.filter((s) => s === 204)).toHaveLength(10);
    expect(estados.at(-1)).toBe(429);
  });

  it("depurarMensaje conserva el identificador util y quita lo citado", () => {
    expect(depurarMensaje("Cannot read properties of undefined (reading 'nombre')")).toBe("Cannot read properties of undefined (reading 'nombre')");
    expect(depurarMensaje(`Unexpected token 'H', "Hola Ana" is not valid JSON`)).toBe(`Unexpected token 'H', "…" is not valid JSON`);
  });
});
