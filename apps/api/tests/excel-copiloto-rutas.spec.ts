// Excel del Copiloto por HTTP real (app.request) sobre la ruta de chat de restaurantes (`/v1/restaurantes/:propertyId/admin/chat-datos`).
// Misma cadena que el reporte PDF (conTablasDelMensaje): el repositorio de conversaciones es un doble en memoria con el mismo alcance que
// la base (autor + organizacion + vertical); el aislamiento a nivel RLS lo prueba scripts/verify-copiloto-conversaciones/ contra Postgres real.
import { randomUUID } from "node:crypto";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import type { DataChatAuditEntry, ReporteTabla } from "@atiende/agent-core/data-chat";
import type { DataChatWindow, RestaurantesDataChatReader } from "@atiende/domain-restaurantes";
import { buildApp } from "../src/app.ts";
import type { DataChatDeps } from "../src/data-chat/deps.ts";
import type { ConversacionDetalleDto, ConversacionScope, ConversacionesRepository, FuenteReporte, ResultadoGuardado, TurnoAGuardar } from "../src/data-chat/conversaciones.ts";
import { construirLibroCopiloto, XLSX_CONTENT_TYPE } from "../src/data-chat/reporte-xlsx.ts";
import { buildRestaurantesKpiTestContext } from "./restaurantes-admin-kpis-fixtures.ts";

class Reader implements RestaurantesDataChatReader {
  windows: DataChatWindow[] = [];
  async listVisibleBranches(_org: string, ids: readonly string[] | null) {
    return (ids ?? []).map((id) => ({ propertyId: id, name: "Centro", slug: "centro" }));
  }
  async salesByPeriod(w: DataChatWindow) {
    this.windows.push(w);
    return [{ bucket: "2026-09-29", revenue: 14000, orders: 40 }];
  }
  async salesByBranch() { return []; }
  async topProducts() { return []; }
  async orderStats() { return { orders: 0, revenue: 0, cancelled: 0 }; }
  async ordersByChannel() { return []; }
  async peakHours() { return []; }
  async recurringCustomers() { return { customers: 0, recurring: 0, newCustomers: 0 }; }
  async promotions() { return []; }
}

interface Stored {
  id: string;
  scope: ConversacionScope;
  mensajes: { seq: number; role: "user" | "assistant"; text: string; toolCalls: FuenteReporte["toolCalls"] }[];
}

/** Doble en memoria: solo lo que usa el reporte (cargarFuenteReporte) con el mismo alcance que la base. */
class MemoryRepo implements ConversacionesRepository {
  constructor(readonly store: Stored[]) {}
  async list() { return { disponible: true, items: [] }; }
  async get(): Promise<ConversacionDetalleDto | null> { return null; }
  async loadHistory() { return null; }
  async rename() { return false; }
  async remove() { return false; }
  async append(_s: ConversacionScope, _t: TurnoAGuardar): Promise<ResultadoGuardado> { return { guardado: false, motivo: "no_disponible" }; }
  async cargarFuenteReporte(scope: ConversacionScope, id: string, seq: number): Promise<FuenteReporte | null> {
    const c = this.store.find((x) => x.id === id && x.scope.userId === scope.userId && x.scope.organizationId === scope.organizationId && x.scope.vertical === scope.vertical);
    const m = c?.mensajes.find((x) => x.seq === seq && x.role === "assistant");
    return m ? { seq, toolCalls: m.toolCalls } : null;
  }
}

async function harness(over: { allow?: boolean; toolCalls?: FuenteReporte["toolCalls"]; sinDataChat?: boolean } = {}) {
  const ctx = await buildRestaurantesKpiTestContext(buildApp);
  const conversationId = randomUUID();
  const store: Stored[] = [
    {
      id: conversationId,
      scope: { organizationId: ctx.organizationId, userId: ctx.staff.owner.id, vertical: "restaurantes" },
      mensajes: [
        { seq: 1, role: "user", text: "ventas", toolCalls: [] },
        // El texto guardado trae una cifra que YA NO es real: el Excel jamas la reutiliza (re-consulta los datos).
        { seq: 2, role: "assistant", text: "Vendiste $99,999.00 MXN.", toolCalls: over.toolCalls ?? [{ tool: "ventas_por_dia", args: { periodo: "ultimos_30_dias" } }] },
        { seq: 3, role: "user", text: "gracias", toolCalls: [] },
        { seq: 4, role: "assistant", text: "De nada.", toolCalls: [] },
      ],
    },
  ];
  const reader = new Reader();
  let llm = 0;
  const audit: DataChatAuditEntry[] = [];
  const dataChat: DataChatDeps = {
    restaurantesReader: () => reader,
    audit: () => ({ record: async (e) => void audit.push(e) }),
    rateLimiter: { allow: async () => over.allow ?? true },
    completion: () => {
      llm += 1;
      throw new Error("el Excel no debe llamar a ningun modelo");
    },
    conversaciones: () => new MemoryRepo(store),
  };
  const app = buildApp({ ...ctx.deps, ...(over.sinDataChat ? {} : { dataChat }) });
  return { app, conversationId, reader, audit, llm: () => llm, otraOrgToken: ctx.staff.otroOrgOwner.token, otherProperty: ctx.otherPropertyId, propertyId: ctx.propertyIdA, ownerToken: ctx.staff.owner.token, adminToken: ctx.staff.admin.token, repartidorToken: ctx.staff.repartidor.token };
}

type H = Awaited<ReturnType<typeof harness>>;
const post = (h: H, token: string, id: string = h.conversationId, seq: string | number = 2, property = h.propertyId) =>
  h.app.request(`/v1/restaurantes/${property}/admin/chat-datos/conversaciones/${id}/excel?seq=${seq}`, { method: "POST", headers: { authorization: `Bearer ${token}` } });

async function hojas(bytes: Uint8Array): Promise<{ nombres: string[]; xml: string[] }> {
  const zip = await JSZip.loadAsync(bytes);
  const workbook = await zip.file("xl/workbook.xml")!.async("string");
  const nombres = [...workbook.matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1]!);
  const xml = await Promise.all(nombres.map((_, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`)!.async("string")));
  return { nombres, xml };
}

describe("POST .../conversaciones/:id/excel", () => {
  it("devuelve un .xlsx real con las cifras RE-CONSULTADAS (no las del texto del chat), sin IA, con bitacora sin resultados", async () => {
    const h = await harness();
    const res = await post(h, h.ownerToken);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(XLSX_CONTENT_TYPE);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="copiloto-restaurantes-\d{4}-\d{2}-\d{2}\.xlsx"$/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const { nombres, xml } = await hojas(new Uint8Array(await res.arrayBuffer()));
    expect(nombres[0]).toBe("Resumen");
    expect(nombres).toHaveLength(2);
    const datos = xml[1]!;
    expect(datos).toContain("<v>14000</v>"); // de la consulta, como numero
    expect(datos).not.toContain("99999");
    expect(h.reader.windows).toHaveLength(1);
    expect(h.llm()).toBe(0);
    expect(h.audit).toHaveLength(1);
    expect(h.audit[0]).toMatchObject({ tool: "ventas_por_dia", vertical: "restaurantes", outcome: "ok", rowCount: 1, params: { periodo: "ultimos_30_dias" } });
    expect(JSON.stringify(h.audit)).not.toMatch(/14,?000/);
  });

  it("cross-tenant: el owner de OTRA organizacion recibe 404 y nada se consulta; conversacion de otro usuario: 404", async () => {
    const h = await harness();
    expect((await post(h, h.otraOrgToken, h.conversationId, 2, h.otherProperty)).status).toBe(404);
    expect((await post(h, h.adminToken)).status).toBe(404);
    expect(h.reader.windows).toHaveLength(0);
  });

  it("rol sin acceso (repartidor): 403; sin token: 401", async () => {
    const h = await harness();
    expect((await post(h, h.repartidorToken)).status).toBe(403);
    const sinToken = await h.app.request(`/v1/restaurantes/${h.propertyId}/admin/chat-datos/conversaciones/${h.conversationId}/excel?seq=2`, { method: "POST" });
    expect(sinToken.status).toBe(401);
    expect(h.reader.windows).toHaveLength(0);
  });

  it("validacion: seq invalido 400, mensaje del usuario o inexistente 404, id mal formado 404, sin cifras 422", async () => {
    const h = await harness();
    for (const seq of ["abc", "0", "101", "", "-1", "1.5"]) expect((await post(h, h.ownerToken, h.conversationId, seq)).status, `seq=${seq}`).toBe(400);
    expect((await post(h, h.ownerToken, h.conversationId, 1)).status).toBe(404);
    expect((await post(h, h.ownerToken, h.conversationId, 9)).status).toBe(404);
    expect((await post(h, h.ownerToken, "no-es-uuid", 2)).status).toBe(404);
    const sinCifras = await post(h, h.ownerToken, h.conversationId, 4);
    expect(sinCifras.status).toBe(422);
    expect(((await sinCifras.json()) as { code: string }).code).toBe("report_no_data");
  });

  it("limite de uso fail-closed: 429 y no se consulta; sin Copiloto cableado: 503 honesto", async () => {
    const h = await harness({ allow: false });
    expect((await post(h, h.ownerToken)).status).toBe(429);
    expect(h.reader.windows).toHaveLength(0);
    const sin = await harness({ sinDataChat: true });
    expect((await post(sin, sin.ownerToken)).status).toBe(503);
  });

  it("una herramienta guardada que ya no existe: 422 honesto (nunca un libro vacio ni ceros)", async () => {
    const h = await harness({ toolCalls: [{ tool: "ya_no_existe", args: {} }] });
    expect((await post(h, h.ownerToken)).status).toBe(422);
  });

  it("se monta bajo la misma base que el chat de datos", async () => {
    const h = await harness();
    const rutas = new Set(h.app.routes.filter((r) => r.method === "POST").map((r) => r.path));
    expect(rutas.has("/v1/restaurantes/:propertyId/admin/chat-datos/conversaciones/:conversationId/excel")).toBe(true);
  });
});

describe("construirLibroCopiloto", () => {
  const tabla: ReporteTabla = {
    tool: "productos_mas_vendidos",
    title: "Productos: más vendidos",
    source: "Pedidos entregados",
    periodLabel: "este mes",
    scopeLabel: "todas tus sucursales",
    columns: [
      { key: "producto", label: "Producto", kind: "text" },
      { key: "ventas", label: "Ventas", kind: "mxn" },
      { key: "pct", label: "% del total", kind: "percent" },
      { key: "piezas", label: "Piezas", kind: "integer" },
    ],
    rows: [
      { producto: "=HYPERLINK(\"x\")", ventas: 1250.5, pct: 12.5, piezas: 30 },
      { producto: "Taco <de> pastor & más", ventas: null, pct: null, piezas: 0 },
    ],
    truncated: true,
    summary: "Resumen de la tabla.",
  };
  const entrada = { tablas: [tabla], omitidas: [{ tool: "horas_pico", title: "Horas pico", motivo: "Sin datos en el periodo." }], organizacion: "Taquería", generadoEn: new Date("2026-12-14T18:00:00Z"), zonaHoraria: "America/Merida" };

  it("numeros como numero con su formato, sin dato como «—» (nunca 0), texto neutralizado contra formulas y XML escapado", async () => {
    const { nombres, xml } = await hojas(construirLibroCopiloto(entrada));
    // El nombre de hoja pasa por nombreHojaSeguro (sin `:`), igual que el libro del CFO.
    expect(nombres).toEqual(["Resumen", "Productos  más vendidos".replace(/\s+/g, " ")]);
    const hoja = xml[1]!;
    expect(hoja).toContain('<v>1250.5</v>');
    expect(hoja).toContain('<v>12.5</v>'); // el porcentaje ya viene en puntos: no se divide
    expect(hoja).toContain('<v>0</v>'); // un 0 real sigue siendo 0
    expect(hoja).toContain("—"); // null
    expect(hoja).not.toContain("<f>");
    expect(hoja).toContain("&apos;=HYPERLINK(&quot;x&quot;)");
    expect(hoja).toContain("Taco &lt;de&gt; pastor &amp; más");
    const portada = xml[0]!;
    expect(portada).toContain("Solo las primeras 2 filas.");
    expect(portada).toContain("Sin datos en el periodo.");
    expect(portada).toContain("Taquería");
  });

  it("es determinista: mismas tablas y misma fecha = mismos bytes", () => {
    expect(Buffer.from(construirLibroCopiloto(entrada)).equals(Buffer.from(construirLibroCopiloto(entrada)))).toBe(true);
  });
});
