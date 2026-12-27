// Webhook de WhatsApp de restaurantes contra Postgres REAL (motor, repositorio, manejador del agente y RLS de produccion) con un modelo simulado.
// Lo usa `restaurantes-whatsapp-turno-por-tramos-pg-real.spec.ts`; se corre con `scripts/verify-restaurantes-whatsapp-turno-por-tramos/run.sh`.
import { createHash, createHmac, randomUUID } from "node:crypto";
import pg from "pg";
import type { LlmGateway } from "@atiende/agent-core";
import { openManagedPostgres } from "@atiende/db";
import type { ManagedPostgresEngine } from "@atiende/db";
import { PostgresHandoffAgentGate, PostgresPrivacidadRepository, PostgresRestaurantesRepository } from "@atiende/domain-restaurantes";
import { buildApp } from "../../src/app.ts";
import type { AppDeps } from "../../src/deps.ts";
import { buildRealRestaurantesTurnHandler } from "../../src/production/deps.ts";
import { buildTestDeps, TEST_ENV } from "../fixtures.ts";

type Peticion = Parameters<LlmGateway["complete"]>[0];
export interface RespuestaModelo {
  readonly text?: string;
  readonly toolCalls?: readonly { readonly id: string; readonly name: string; readonly argumentsJson: string }[];
}
export type Modelo = (peticion: Peticion) => Promise<RespuestaModelo>;

export const dormir = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
export const huella = (telefono: string): string => createHash("sha256").update(telefono).digest("hex");

/** Gateway simulado: solo `complete`, que es lo unico que usa el agente. */
export const gatewayDe = (modelo: Modelo): LlmGateway =>
  ({ complete: async (p: Peticion) => ({ text: "", toolCalls: [], model: "simulado", providerId: "simulado", costUsd: 0, usage: {}, ...(await modelo(p)) }) }) as unknown as LlmGateway;

export interface Negocio {
  readonly organizationId: string;
  readonly propertyId: string;
  readonly phoneNumberId: string;
  readonly slugSucursal: string;
  readonly productoId: string;
}

export async function sembrarNegocio(admin: pg.Client, nombre: string): Promise<Negocio> {
  const n: Negocio = { organizationId: randomUUID(), propertyId: randomUUID(), phoneNumberId: `pn-${randomUUID()}`, slugSucursal: `suc-${randomUUID().slice(0, 8)}`, productoId: randomUUID() };
  await admin.query("insert into core.organization (id, vertical, name, slug) values ($1,'restaurantes',$2,$3)", [n.organizationId, nombre, `org-${randomUUID().slice(0, 12)}`]);
  await admin.query("insert into core.property (id, organization_id, vertical, name) values ($1,$2,'restaurantes',$3)", [n.propertyId, n.organizationId, `${nombre} Centro`]);
  await admin.query("insert into restaurantes.branch_detail (property_id, organization_id, slug, phone, address, lat, lng) values ($1,$2,$3,'9990000000','Calle 1',21.01,-89.61)", [n.propertyId, n.organizationId, n.slugSucursal]);
  await admin.query("insert into restaurantes.whatsapp_branch_channel (phone_number_id, organization_id, property_id) values ($1,$2,$3)", [n.phoneNumberId, n.organizationId, n.propertyId]);
  await admin.query("insert into restaurantes.products (id, organization_id, name, price) values ($1,$2,'Hamburguesa',100)", [n.productoId, n.organizationId]);
  await admin.query("insert into restaurantes.branch_products (property_id, product_id, price) values ($1,$2,100)", [n.propertyId, n.productoId]);
  return n;
}

export interface Banco {
  readonly admin: pg.Client;
  readonly engine: ManagedPostgresEngine;
  readonly deps: AppDeps;
  readonly app: ReturnType<typeof buildApp>;
  mandar(negocio: Negocio, telefono: string, texto: string | { readonly audio: string }, id?: string, destino?: Banco["app"]): Promise<Response>;
  mensajes(negocio: Negocio, telefono: string): Promise<readonly { role: string; content: string }[]>;
  salidas(negocio: Negocio): Promise<readonly { dedupe_key: string; to: string; body: string }[]>;
  cerrar(): Promise<void>;
}

export async function abrirBanco(url: string, modelo: Modelo, opts: { readonly poolMax?: number; readonly admissionTimeoutMs?: number; readonly deps?: Partial<AppDeps> } = {}): Promise<Banco> {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const engine = openManagedPostgres({ connectionString: url, ssl: false, poolMax: opts.poolMax ?? 5, ...(opts.admissionTimeoutMs ? { admissionTimeoutMs: opts.admissionTimeoutMs } : {}) });
  const base = await buildTestDeps();
  const deps: AppDeps = {
    ...base.deps,
    engine,
    restaurantesRepo: (db) => new PostgresRestaurantesRepository(db),
    privacidadRepo: (db) => new PostgresPrivacidadRepository(db),
    handoffGate: (db) => new PostgresHandoffAgentGate(db),
    turnHandler: buildRealRestaurantesTurnHandler(engine, gatewayDe(modelo)),
    ...opts.deps,
  };
  const app = buildApp(deps);
  return {
    admin,
    engine,
    deps,
    app,
    mandar: async (negocio, telefono, texto, id = `wamid.${randomUUID()}`, destino = app) => {
      const contenido = typeof texto === "string" ? { type: "text", text: { body: texto } } : { type: "audio", audio: { id: texto.audio, mime_type: "audio/ogg; codecs=opus", voice: true } };
      const raw = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: negocio.phoneNumberId }, messages: [{ id, from: telefono, ...contenido }] } }] }] });
      const firma = createHmac("sha256", TEST_ENV.whatsappAppSecret).update(raw).digest("hex");
      return destino.request("/v1/restaurantes/whatsapp/webhook", { method: "POST", body: raw, headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(raw)), "x-hub-signature-256": `sha256=${firma}` } });
    },
    mensajes: async (negocio, telefono) => (await admin.query("select messages from restaurantes.whatsapp_conversations where organization_id = $1 and phone = $2", [negocio.organizationId, `+${telefono}`])).rows[0]?.messages ?? [],
    salidas: async (negocio) =>
      (await admin.query("select dedupe_key, payload->>'to' as \"to\", payload->>'body' as body from restaurantes.messaging_outbox where organization_id = $1 and event_type = 'whatsapp.inbound_reply' order by created_at", [negocio.organizationId])).rows,
    cerrar: async () => {
      await engine.stop();
      await admin.end();
    },
  };
}

export interface Retencion {
  /** Conexiones que llevaban mas de `umbralMs` abiertas sin consultar, en la peor muestra. */
  readonly peor: number;
  /** Milisegundos que estuvo parada la que mas espero. */
  readonly masLarga: number;
  readonly muestras: number;
}

/** Cuenta, desde fuera del motor, las transacciones abiertas sin consultar (`idle in transaction`) mientras corre `fn`. */
export async function medirRetencion<T>(url: string, umbralMs: number, fn: () => Promise<T>): Promise<{ readonly resultado: T; readonly retencion: Retencion }> {
  const vigia = new pg.Client({ connectionString: url, application_name: "vigia" });
  await vigia.connect();
  let peor = 0;
  let masLarga = 0;
  let muestras = 0;
  let seguir = true;
  const ronda = (async () => {
    while (seguir) {
      const { rows } = await vigia.query(
        "select extract(epoch from clock_timestamp() - state_change) * 1000 as ms from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and state = 'idle in transaction'",
      );
      const paradas = rows.map((r) => Number(r.ms));
      peor = Math.max(peor, paradas.filter((ms) => ms > umbralMs).length);
      masLarga = Math.max(masLarga, ...paradas, 0);
      muestras += 1;
      await dormir(25);
    }
  })();
  try {
    const resultado = await fn();
    return { resultado, retencion: { peor, masLarga: Math.round(masLarga), muestras } };
  } finally {
    seguir = false;
    await ronda;
    await vigia.end();
  }
}

/** Ultimo mensaje del cliente que ve el modelo. */
export const ultimo = (p: Parameters<Modelo>[0]): string => String([...p.request.messages].reverse().find((m) => m.role === "user")?.content ?? "");

/** Cotiza en el primer mensaje; en el segundo confirma y crea, y al final contesta. */
export function guionDePedido(n: Negocio, pago: "efectivo" | "transferencia" = "efectivo"): { readonly modelo: Modelo } {
  const items = [{ product_id: n.productoId, product_name: "Hamburguesa", requested_quantity: 2 }];
  const datos = { branch_slug: n.slugSucursal, items, canal: "recoger", payment_method: pago, customer_name: "Ana" };
  let llamada = 0;
  const herramienta = (name: string, input: Record<string, unknown>) => ({ toolCalls: [{ id: `t${(llamada += 1)}`, name, argumentsJson: JSON.stringify(input) }] });
  return {
    modelo: async (p) => {
      await dormir(350);
      const conf = ultimo(p).startsWith("Sí");
      const hechas = p.request.messages.flatMap((m) => ((m as { toolCalls?: { name: string }[] }).toolCalls ?? []).map((t) => t.name));
      if (!conf) return hechas.includes("cotizar_pedido") ? { text: `Son 2 hamburguesas para recoger, total $200, pago ${pago}. ¿Confirma?` } : herramienta("cotizar_pedido", datos);
      if (!hechas.includes("confirmar_resumen")) return herramienta("confirmar_resumen", {});
      if (!hechas.includes("crear_pedido")) return herramienta("crear_pedido", datos);
      return { text: "Listo, su pedido quedó registrado." };
    },
  };
}
