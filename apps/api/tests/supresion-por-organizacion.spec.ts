// Lista de supresion POR ORGANIZACION (migracion 0112): el guard consulta la lista de plataforma y, con organizacion, tambien la de esa
// organizacion; es FAIL-CLOSED salvo "migracion pendiente"; el registro y la reactivacion por organizacion nunca tocan la lista de plataforma.
// El estado de transaccion abortada de Postgres se reproduce con AbortAwareFakeSession.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeWhatsAppGraphClient, WhatsAppOutboundDispatcher } from "@atiende/whatsapp-gateway";
import type { MessagingOutboxItem, MessagingOutboxPort } from "@atiende/whatsapp-gateway";
import { AbortAwareFakeSession } from "../../../packages/db/tests/support/aborting-fake-session.ts";
import { crearGuardTelefono, procesarBajaOAlta, reactivarSupresionDeOrganizacion, registrarSupresionDeOrganizacion, reiniciarSupresionOrganizacionParaPruebas } from "../src/supresion/index.ts";

const ORG = "00000000-0000-4000-8000-00000000a001";
const TELEFONO = "+52 55 1234 5678";
/** Vector compartido con scripts/verify-plataforma-supresion-organizacion/assertions.sql. */
const HASH = "a896f05198562634b8aaab833a835eeaf440ba8c1bb3009cb6da337746ef4120";
const GLOBAL = /core\.esta_suprimido\(/;
const DE_ORG = /core\.esta_suprimido_en_organizacion\(/;

function pgError(code: string): Error & { code: string } {
  return Object.assign(new Error("error de postgres"), { code });
}

beforeEach(() => reiniciarSupresionOrganizacionParaPruebas());

describe("guard con organizacion", () => {
  it("no suprimido en la global pero si en la de la organizacion: no se contacta (y la consulta va con el hash y la organizacion)", async () => {
    const session = new AbortAwareFakeSession([
      { match: GLOBAL, respond: () => [{ suprimido: false }] },
      { match: DE_ORG, respond: () => [{ suprimido: true }] },
    ]);
    const spy = vi.spyOn(session, "query");
    await expect(crearGuardTelefono(session)(TELEFONO, ORG)).resolves.toBe(true);
    const deOrg = spy.mock.calls.find(([sql]) => DE_ORG.test(String(sql)));
    expect(deOrg?.[1]).toEqual([ORG, "telefono", HASH]);
    expect(JSON.stringify(spy.mock.calls)).not.toContain("5512345678");
  });

  it("suprimido en la global: ni siquiera consulta la de la organizacion", async () => {
    const session = new AbortAwareFakeSession([{ match: GLOBAL, respond: () => [{ suprimido: true }] }]);
    const spy = vi.spyOn(session, "query");
    await expect(crearGuardTelefono(session)(TELEFONO, ORG)).resolves.toBe(true);
    expect(spy.mock.calls.some(([sql]) => DE_ORG.test(String(sql)))).toBe(false);
  });

  it("sin organizacion solo consulta la global (comportamiento de siempre)", async () => {
    const session = new AbortAwareFakeSession([{ match: GLOBAL, respond: () => [{ suprimido: false }] }]);
    const spy = vi.spyOn(session, "query");
    await expect(crearGuardTelefono(session)(TELEFONO)).resolves.toBe(false);
    await expect(crearGuardTelefono(session)(TELEFONO, null)).resolves.toBe(false);
    expect(spy.mock.calls.some(([sql]) => DE_ORG.test(String(sql)))).toBe(false);
  });

  it.each(["42883", "42P01", "42703"])("base sin la 0112 (SQLSTATE %s): permite el envio, la transaccion sigue utilizable y deja de consultar por un rato", async (code) => {
    const session = new AbortAwareFakeSession([
      { match: GLOBAL, respond: () => [{ suprimido: false }] },
      { match: DE_ORG, respond: () => pgError(code) },
      { match: /select 1 as vivo/, respond: () => [{ vivo: 1 }] },
    ]);
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const guard = crearGuardTelefono(session);
    await expect(guard(TELEFONO, ORG)).resolves.toBe(false);
    await expect(session.query("select 1 as vivo;")).resolves.toMatchObject({ rows: [{ vivo: 1 }] });
    const spy = vi.spyOn(session, "query");
    await expect(guard(TELEFONO, ORG)).resolves.toBe(false);
    expect(spy.mock.calls.some(([sql]) => DE_ORG.test(String(sql)))).toBe(false);
    expect(aviso).toHaveBeenCalledTimes(1);
    aviso.mockRestore();
  });

  it("FAIL-CLOSED: cualquier otro error al leer la lista de la organizacion se propaga (el despachador no contacta)", async () => {
    const session = new AbortAwareFakeSession([
      { match: GLOBAL, respond: () => [{ suprimido: false }] },
      { match: DE_ORG, respond: () => pgError("57014") },
    ]);
    await expect(crearGuardTelefono(session)(TELEFONO, ORG)).rejects.toMatchObject({ code: "57014" });
  });
});

describe("registro y reactivacion por organizacion", () => {
  it("registrar: llama a la funcion de la organizacion con el hash; nueva -> registrada, repetida -> ya_existia, sin 0112 -> no_migrada", async () => {
    const nueva = new AbortAwareFakeSession([{ match: /core\.registrar_supresion_organizacion\(/, respond: () => [{ nueva: true }] }]);
    const spy = vi.spyOn(nueva, "query");
    await expect(registrarSupresionDeOrganizacion(nueva, { organizationId: ORG, tipo: "telefono", valor: TELEFONO, origen: "whatsapp.restaurantes" })).resolves.toBe("registrada");
    expect(spy.mock.calls.find(([sql]) => /registrar_supresion_organizacion/.test(String(sql)))?.[1]).toEqual([ORG, "telefono", HASH, "whatsapp.restaurantes"]);
    const repetida = new AbortAwareFakeSession([{ match: /core\.registrar_supresion_organizacion\(/, respond: () => [{ nueva: false }] }]);
    await expect(registrarSupresionDeOrganizacion(repetida, { organizationId: ORG, tipo: "telefono", valor: TELEFONO, origen: "whatsapp.restaurantes" })).resolves.toBe("ya_existia");
    const sinMigrar = new AbortAwareFakeSession([{ match: /core\.registrar_supresion_organizacion\(/, respond: () => pgError("42883") }]);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(registrarSupresionDeOrganizacion(sinMigrar, { organizationId: ORG, tipo: "telefono", valor: TELEFONO, origen: "whatsapp.restaurantes" })).resolves.toBe("no_migrada");
    await expect(registrarSupresionDeOrganizacion(sinMigrar, { organizationId: ORG, tipo: "telefono", valor: "xx", origen: "whatsapp.restaurantes" })).resolves.toBe("valor_invalido");
    vi.restoreAllMocks();
  });

  it("reactivar: quitada -> reactivada, sin baja -> sin_baja; un error que no es migracion pendiente se propaga", async () => {
    const quitada = new AbortAwareFakeSession([{ match: /core\.reactivar_supresion_organizacion\(/, respond: () => [{ quitada: true }] }]);
    await expect(reactivarSupresionDeOrganizacion(quitada, { organizationId: ORG, tipo: "telefono", valor: TELEFONO })).resolves.toBe("reactivada");
    const sinBaja = new AbortAwareFakeSession([{ match: /core\.reactivar_supresion_organizacion\(/, respond: () => [{ quitada: false }] }]);
    await expect(reactivarSupresionDeOrganizacion(sinBaja, { organizationId: ORG, tipo: "telefono", valor: TELEFONO })).resolves.toBe("sin_baja");
    const rota = new AbortAwareFakeSession([{ match: /core\.reactivar_supresion_organizacion\(/, respond: () => pgError("40001") }]);
    await expect(reactivarSupresionDeOrganizacion(rota, { organizationId: ORG, tipo: "telefono", valor: TELEFONO })).rejects.toMatchObject({ code: "40001" });
  });
});

describe("procesarBajaOAlta con alcance de organizacion", () => {
  const sesion = (extra: ConstructorParameters<typeof AbortAwareFakeSession>[0] = []) =>
    new AbortAwareFakeSession([
      ...extra,
      { match: /core\.registrar_supresion_organizacion\(/, respond: () => [{ nueva: true }] },
      { match: /core\.reactivar_supresion_organizacion\(/, respond: () => [{ quitada: true }] },
      { match: DE_ORG, respond: () => [{ suprimido: false }] },
      { match: GLOBAL, respond: () => [{ suprimido: false }] },
    ]);
  const entrada = (texto: string, organizationId: string | null = ORG) => ({ telefono: TELEFONO, texto, origen: "whatsapp.restaurantes", organizationId, alcance: "organizacion" as const, confirmarBaja: vi.fn(async () => undefined), confirmarAlta: vi.fn(async () => undefined) });
  const tocoGlobal = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.some(([sql]) => /core\.(registrar_supresion|reactivar_supresion_baja)\(/.test(String(sql)));

  it("BAJA y ALTA se atienden en la lista de la organizacion y nunca escriben en la de plataforma", async () => {
    const s = sesion();
    const spy = vi.spyOn(s, "query");
    const baja = entrada("BAJA");
    expect(await procesarBajaOAlta(s, baja)).toBe(true);
    expect(baja.confirmarBaja).toHaveBeenCalledTimes(1);
    const alta = entrada("ALTA");
    expect(await procesarBajaOAlta(s, alta)).toBe(true);
    expect(alta.confirmarAlta).toHaveBeenCalledTimes(1);
    expect(tocoGlobal(spy)).toBe(false);
  });

  it("sin organizacion resuelta no se atiende ni cae a la lista de plataforma", async () => {
    const s = sesion();
    const spy = vi.spyOn(s, "query");
    expect(await procesarBajaOAlta(s, entrada("BAJA", null))).toBe(false);
    expect(await procesarBajaOAlta(s, entrada("ALTA", null))).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it("ALTA: si el contacto sigue suprimido en la lista de plataforma no se confirma (seria mentir)", async () => {
    const s = sesion([{ match: GLOBAL, respond: () => [{ suprimido: true }] }]);
    const alta = entrada("ALTA");
    expect(await procesarBajaOAlta(s, alta)).toBe(false);
    expect(alta.confirmarAlta).not.toHaveBeenCalled();
  });
});

describe("despachador: el guard recibe la organizacion del mensaje", () => {
  it("un aviso proactivo consulta con el destino y la organizacion de la fila; suprimido en esa organizacion no sale", async () => {
    const payload = { to: "+529991112233", phone_number_id: "1234567890", body: "Tu pedido de la semana" };
    const estados = new Map<string, string>();
    const port: MessagingOutboxPort = {
      label: "restaurantes",
      claimBatch: async () => [
        { id: "con-org", attempts: 0, payload, organizationId: ORG } as MessagingOutboxItem,
        { id: "sin-org", attempts: 0, payload } as MessagingOutboxItem,
      ],
      markSent: async (id) => void estados.set(id, "sent"),
      markRetry: async (id) => void estados.set(id, "pending"),
      markDead: async (id, _intentos, clase) => void estados.set(id, `dead:${clase}`),
    };
    const vistos: Array<[string, string | null | undefined]> = [];
    const client = new FakeWhatsAppGraphClient();
    const resumen = await new WhatsAppOutboundDispatcher({ graphClient: client }).dispatchPending(port, {
      suppression: async (telefono, organizationId) => {
        vistos.push([telefono, organizationId]);
        return organizationId === ORG;
      },
    });
    expect(vistos).toEqual([["+529991112233", ORG], ["+529991112233", null]]);
    expect(resumen.suppressed).toBe(1);
    expect(estados.get("con-org")).toBe("dead:suprimido");
    expect(estados.get("sin-org")).toBe("sent");
    expect(client.sent).toHaveLength(1);
  });
});
