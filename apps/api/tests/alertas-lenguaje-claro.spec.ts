// La alerta de plataforma dice en el correo que paso, con los MISMOS nombres de tarea que la consola; lo tecnico queda como dato secundario.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { superadminOperacion } from "../../../packages/ui/src/i18n/mensajes/superadmin/operacion.ts";
import { TAREAS, enLenguajeClaro } from "../src/alertas/lenguaje-claro.ts";
import { calcularAlertas } from "../src/salud/motor.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const alerta = (titulo: string, detalle = "detalle técnico", contexto?: Record<string, unknown>) => enLenguajeClaro({ tipo: "t", severidad: "critica", titulo, detalle, contexto });

describe("alertas en lenguaje claro", () => {
  it("los nombres coinciden uno a uno con los de la consola (nombres-plataforma.ts)", () => {
    const fuente = readFileSync(path.join(REPO, "apps/web/src/superadmin/lib/nombres-plataforma.ts"), "utf8");
    const consola = Object.fromEntries([...fuente.matchAll(/"(\/internal\/[^"]+)": "(superadmin\.operacion\.tarea\.[^"]+)"/g)].map((m) => [m[1], (superadminOperacion as unknown as Record<string, string>)[m[2]!]]));
    expect(Object.keys(consola).length).toBeGreaterThan(10);
    expect(Object.fromEntries(Object.entries(TAREAS).map(([k, v]) => [k, v.nombre]))).toEqual(consola);
  });

  it("cada cron de vercel.json tiene nombre", () => {
    const crons = (JSON.parse(readFileSync(path.join(REPO, "vercel.json"), "utf8")) as { crons: { path: string }[] }).crons;
    for (const c of crons) expect(TAREAS, c.path).toHaveProperty([c.path.split("?")[0]!]);
  });

  it("tarea con error y con fallos seguidos", () => {
    const una = alerta("Cron con error: /internal/whatsapp/dispatch", "timeout", { cron: "/internal/whatsapp/dispatch" });
    expect(una.titulo).toBe("Falló el envío de mensajes de WhatsApp");
    expect(una.datos).toEqual([{ etiqueta: "Tarea", valor: "Envío de WhatsApp" }]);
    expect(una.tecnicos).toEqual([{ etiqueta: "Ruta", valor: "/internal/whatsapp/dispatch" }, { etiqueta: "Error", valor: "timeout" }]);
    expect(alerta("Cron con 3 fallos consecutivos: /internal/restaurantes/cierres-dia").datos).toContainEqual({ etiqueta: "Intentos", valor: "3 seguidos con falla" });
  });

  it("todas las alertas del motor de salud salen sin jerga ni rutas en el titulo y el texto", () => {
    const hb = { cronName: "/internal/whatsapp/dispatch", consecutiveFailures: 4, lastError: "x" };
    const todas = calcularAlertas({
      crons: [{ cronName: hb.cronName, estado: "error", heartbeat: hb }, { cronName: "/internal/nueva-tarea", estado: "vencido", heartbeat: null }] as never,
      colas: [{ queueName: "whatsapp", deadCount: 1, oldestPendingSeconds: 90_000 }, { queueName: "email", deadCount: 3, oldestPendingSeconds: null }] as never,
      llmPlatformBudget: { monthlyCapMicroUsd: 1_000_000, spendThisMonthMicroUsd: 990_000, alertThresholdPct: 80 } as never,
    });
    expect(todas.length).toBeGreaterThanOrEqual(6);
    for (const a of todas) {
      const c = enLenguajeClaro({ tipo: "t", ...a });
      expect(`${c.titulo} ${c.detalle}`, a.titulo).not.toMatch(/\bcron|\/internal|\bLLM\b|dead|muerto|latido|cadencia/i);
    }
  });

  it("una alerta desconocida pasa tal cual, sin perder su contexto", () => {
    expect(alerta("Margen bajo: 2", "Taco (5 %)", { mes: "2026-12", raro: { a: 1 } })).toEqual({ titulo: "Margen bajo: 2", detalle: "Taco (5 %)", datos: [{ etiqueta: "Mes", valor: "2026-12" }], tecnicos: [{ etiqueta: "raro", valor: '{"a":1}' }] });
  });
});
