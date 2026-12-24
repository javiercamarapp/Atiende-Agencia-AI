// Adaptador Postgres del panel del operador. Corre en la transaccion unica del request (RLS del usuario) salvo `registrarCaptura`, que exige la sesion de
// sistema. Cada llamada que puede topar con una base sin migrar va en SAVEPOINT (42883/42P01/42703): las lecturas caen a las columnas de siempre y las
// acciones devuelven `null` para que el servicio use el camino anterior.
import { isMigrationPendingError, runWithSavepointFallback } from "@atiende/db";
import type { TenantDbSession } from "@atiende/core-tenancy";
import type { CanalCaptura } from "../clientes-procedencia.ts";
import type { PersistedOrderItem } from "../types.ts";
import { OperacionNoDisponibleError, OperacionRechazadaError } from "./tipos.ts";
import type {
  CapturaPrevia, CapturaRegistrada, CodigoRechazoOperacion, FilaOperacion, FiltroOperacion, LecturaOperacion, OperacionPanelRepository, RegistroCaptura, ResultadoDeshacer, ResultadoDespacho,
  ResultadoEntrega, ResultadoListo,
} from "./tipos.ts";

type Cruda = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const RECHAZOS: Readonly<Record<string, CodigoRechazoOperacion>> = {
  "42501": "sin_permiso",
  P0404: "no_encontrado",
  P0409: "estado_cambio",
  P0410: "fuera_de_ventana",
  P0422: "no_despachable",
  "22023": "invalido",
};

function sqlstate(err: unknown): string | undefined {
  return err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code) : undefined;
}

function iso(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const txt = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);

// Un pedido viejo sin la columna `canal` lleva el canal en las notas; sin ninguna marca es a domicilio (comportamiento historico).
const CANAL = `coalesce(o.canal, case when o.notes like '%Canal: recoger en sucursal.%' then 'recoger' else 'domicilio' end)`;
const INICIO = `coalesce(o.promovido_at, o.created_at)`;
const COMUNES = `o.id, o.property_id, o.order_number, o.status, ${CANAL} as canal, o.source, o.customer_name, o.customer_address, o.notes, o.items, o.total,
  ${INICIO} as inicio, o.delivered_at, o.estimated_delivery_at, o.assigned_repartidor_id, o.payment_method`;
const COMPLETAS = `${COMUNES}, o.canal_captura, o.indicaciones_entrega, o.listo_at, o.salio_at, o.paga_con, o.cobrado_monto, o.aviso_whatsapp, o.aviso_en_camino,
  (select min(e.at) from restaurantes.order_status_events e where e.order_id = o.id and e.to_status = 'preparando') as aceptado_en,
  (select e.motivo from restaurantes.order_status_events e where e.order_id = o.id and e.to_status = 'cancelado' order by e.at desc limit 1) as motivo_cancelacion,
  (select a.colonia from restaurantes.customer_addresses a where a.customer_id = o.customer_id and a.address = o.customer_address limit 1) as colonia`;

/** «Indicaciones de acceso: …» que el agente deja en las notas (los pedidos sin la columna `indicaciones_entrega`). */
function indicacionesDeNotas(notas: string | null): string | null {
  const linea = notas?.split("\n").find((l) => l.startsWith("Indicaciones de acceso: "));
  return linea ? txt(linea.slice("Indicaciones de acceso: ".length).replace(/\.$/, "").slice(0, 240)) : null;
}

function fila(r: Cruda): FilaOperacion {
  const captura = r["canal_captura"];
  return {
    id: String(r["id"]),
    propertyId: String(r["property_id"]),
    numero: num(r["order_number"]) ?? 0,
    estado: String(r["status"]),
    canal: r["canal"] === "recoger" ? "recoger" : "domicilio",
    source: String(r["source"]),
    canalCaptura: captura === "llamada" || captura === "mostrador" || captura === "whatsapp_manual" ? (captura as CanalCaptura) : null,
    clienteNombre: txt(r["customer_name"]) ?? "",
    direccion: txt(r["customer_address"]),
    colonia: txt(r["colonia"]),
    indicaciones: txt(r["indicaciones_entrega"]) ?? indicacionesDeNotas(txt(r["notes"])),
    items: Array.isArray(r["items"]) ? (r["items"] as PersistedOrderItem[]) : [],
    total: num(r["total"]) ?? 0,
    creadoEn: iso(r["inicio"]) ?? new Date(0).toISOString(),
    aceptadoEn: iso(r["aceptado_en"]),
    listoAt: iso(r["listo_at"]),
    salioAt: iso(r["salio_at"]),
    entregadoEn: iso(r["delivered_at"]),
    etaAt: iso(r["estimated_delivery_at"]),
    repartidorId: txt(r["assigned_repartidor_id"]),
    formaPago: r["payment_method"] === "efectivo" || r["payment_method"] === "tarjeta" || r["payment_method"] === "transferencia" ? r["payment_method"] : null,
    pagaCon: num(r["paga_con"]),
    cobradoMonto: num(r["cobrado_monto"]),
    avisoWhatsapp: typeof r["aviso_whatsapp"] === "boolean" ? r["aviso_whatsapp"] : null,
    avisoEnCamino: txt(r["aviso_en_camino"]),
    motivoCancelacion: txt(r["motivo_cancelacion"]),
  };
}

export class PostgresOperacionPanelRepository implements OperacionPanelRepository {
  constructor(private readonly db: TenantDbSession) {}

  /** Lee con todas las columnas y, si la base no las tiene, con las de siempre. */
  private async leer(resto: string, params: unknown[]): Promise<LecturaOperacion> {
    const con = async (columnas: string) => (await this.db.query<Cruda>(`select ${columnas} from restaurantes.orders o ${resto};`, params)).rows.map(fila);
    return runWithSavepointFallback<LecturaOperacion>({
      session: this.db,
      savepointName: "sp_operacion_leer",
      primary: async () => ({ filas: await con(COMPLETAS), completa: true }),
      isRecoverable: isMigrationPendingError,
      fallback: async () => ({ filas: await con(COMUNES), completa: false }),
    });
  }

  /** Accion en una funcion SQL: `null` si la base no la tiene; un rechazo de negocio se traduce. */
  private async accion(nombre: string, sql: string, params: unknown[]): Promise<Cruda | null> {
    try {
      return await runWithSavepointFallback<Cruda | null>({
        session: this.db,
        savepointName: `sp_operacion_${nombre}`,
        primary: async () => (await this.db.query<{ r: Cruda }>(`select ${sql} as r;`, params)).rows[0]?.r ?? {},
        isRecoverable: isMigrationPendingError,
        fallback: async () => null,
      });
    } catch (err) {
      const rechazo = RECHAZOS[sqlstate(err) ?? ""];
      if (rechazo) throw new OperacionRechazadaError(rechazo);
      throw err;
    }
  }

  async listar(f: FiltroOperacion): Promise<LecturaOperacion> {
    const params: unknown[] = [f.organizationId, f.propertyId, f.desde.toISOString()];
    let donde = `where o.organization_id = $1::uuid and o.property_id = $2::uuid and ${INICIO} >= $3::timestamptz`;
    if (f.hasta) {
      params.push(f.hasta.toISOString());
      donde += ` and ${INICIO} < $${params.length}::timestamptz`;
    }
    if (f.estados) {
      params.push([...f.estados]);
      donde += ` and o.status = any($${params.length}::text[])`;
    }
    params.push(f.limite);
    return this.leer(`${donde} order by ${INICIO}, o.id limit $${params.length}::int`, params);
  }

  async listarDelRepartidor(organizationId: string, repartidorId: string, entregadosDesde: Date): Promise<LecturaOperacion> {
    return this.leer(
      `where o.organization_id = $1::uuid and o.assigned_repartidor_id = $2::uuid
         and (o.status in ('preparando', 'en_camino') or (o.status in ('entregado', 'completado') and o.delivered_at >= $3::timestamptz))
       order by ${INICIO}, o.id limit 200`,
      [organizationId, repartidorId, entregadosDesde.toISOString()],
    );
  }

  async obtener(organizationId: string, orderId: string): Promise<FilaOperacion | null> {
    if (!UUID.test(orderId)) return null;
    return (await this.leer("where o.organization_id = $1::uuid and o.id = $2::uuid", [organizationId, orderId])).filas[0] ?? null;
  }

  async capturaDisponible(): Promise<boolean> {
    const { rows } = await this.db.query<{ ok: boolean }>(
      `select to_regprocedure('restaurantes.pedido_captura_registrar(uuid, uuid, uuid, text, text, text, numeric, text, boolean, text)') is not null as ok;`,
    );
    return rows[0]?.ok === true;
  }

  async buscarCaptura(organizationId: string, llave: string): Promise<CapturaPrevia | null> {
    const { rows } = await this.db.query<Cruda>(
      `select id, captura_huella, aviso_whatsapp, canal_captura, capturado_por from restaurantes.orders where organization_id = $1::uuid and idempotency_key = $2;`,
      [organizationId, llave],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      orderId: String(r["id"]),
      huella: txt(r["captura_huella"]),
      avisoWhatsapp: typeof r["aviso_whatsapp"] === "boolean" ? r["aviso_whatsapp"] : null,
      canalCaptura: txt(r["canal_captura"]) as CanalCaptura | null,
      capturadoPor: txt(r["capturado_por"]),
    };
  }

  async renglonesRecientes(organizationId: string, propertyId: string, telefono10: string, desde: Date): Promise<readonly (readonly PersistedOrderItem[])[]> {
    const { rows } = await this.db.query<{ items: PersistedOrderItem[] }>(
      `select items from restaurantes.orders
        where organization_id = $1::uuid and property_id = $2::uuid and created_at >= $4::timestamptz
          and right(regexp_replace(customer_phone, '[^0-9]', '', 'g'), 10) = $3
          and status not in ('cancelado', 'no_recogido')
        order by created_at desc limit 20;`,
      [organizationId, propertyId, telefono10, desde.toISOString()],
    );
    return rows.map((r) => r.items);
  }

  async registrarCaptura(i: RegistroCaptura): Promise<CapturaRegistrada> {
    const r = await this.accion(
      "captura",
      "restaurantes.pedido_captura_registrar($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7::numeric, $8, $9::boolean, $10)",
      [i.organizationId, i.orderId, i.actorUserId, i.canalCaptura, i.huella, i.indicaciones, i.pagaCon, i.telefono, i.consentimiento, i.via],
    );
    if (!r) throw new OperacionNoDisponibleError("198");
    return { avisoWhatsapp: r["aviso_whatsapp"] === true, bloqueadoPorBaja: r["bloqueado_por_baja"] === true, yaRegistrada: r["ya_registrado"] === true };
  }

  async despachar(organizationId: string, orderId: string, repartidorId: string, etaMin: number): Promise<ResultadoDespacho | null> {
    const r = await this.accion("despachar", "restaurantes.despachar_pedido($1::uuid, $2::uuid, $3::uuid, $4::int)", [organizationId, orderId, repartidorId, etaMin]);
    return r && { resultado: r["resultado"] as ResultadoDespacho["resultado"], salioAt: iso(r["salio_at"]) };
  }

  async marcarListo(organizationId: string, orderId: string): Promise<ResultadoListo | null> {
    const r = await this.accion("listo", "restaurantes.marcar_listo($1::uuid, $2::uuid)", [organizationId, orderId]);
    return r && { yaAplicado: r["resultado"] === "ya_aplicado", listoAt: iso(r["listo_at"]) };
  }

  async marcarEntrega(organizationId: string, orderId: string, _repartidorId: string, cobrado: number | null): Promise<ResultadoEntrega | null> {
    const r = await this.accion("entrega", "restaurantes.marcar_entrega($1::uuid, $2::uuid, $3::numeric)", [organizationId, orderId, cobrado]);
    if (!r) return null;
    const entregadoAt = iso(r["entregado_at"]) ?? new Date().toISOString();
    return { resultado: r["resultado"] === "ya_aplicado" ? "ya_aplicado" : "entregado", entregadoAt, puedeDeshacerHasta: iso(r["puede_deshacer_hasta"]) ?? entregadoAt };
  }

  async deshacerEntrega(organizationId: string, orderId: string, _repartidorId: string): Promise<ResultadoDeshacer | null> {
    const r = await this.accion("deshacer", "restaurantes.deshacer_entrega($1::uuid, $2::uuid, false)", [organizationId, orderId]);
    return r && { resultado: r["resultado"] === "ya_aplicado" ? "ya_aplicado" : "deshecho", avisoYaEnviado: r["aviso_ya_enviado"] === true };
  }

  async encolarConEspera(organizationId: string, dedupeKey: string, payload: Readonly<Record<string, unknown>>, enviarDespues: Date): Promise<boolean> {
    return runWithSavepointFallback<boolean>({
      session: this.db,
      savepointName: "sp_operacion_encolar_con_espera",
      primary: async () => {
        await this.db.query(`select restaurantes.enqueue_messaging_outbox_diferido($1::uuid, 'whatsapp', 'pedido_entregado', $2, $3::jsonb, $4::timestamptz);`, [organizationId, dedupeKey, JSON.stringify(payload), enviarDespues.toISOString()]);
        return true;
      },
      isRecoverable: isMigrationPendingError,
      fallback: async () => false,
    });
  }

  async disponibilidadRepartidores(organizationId: string): Promise<ReadonlyMap<string, string>> {
    return runWithSavepointFallback<ReadonlyMap<string, string>>({
      session: this.db,
      savepointName: "sp_operacion_disponibilidad",
      primary: async () => {
        const { rows } = await this.db.query<{ user_id: string; disponibilidad: string }>(`select user_id, disponibilidad from restaurantes.repartidor_perfil where organization_id = $1::uuid;`, [organizationId]);
        return new Map(rows.map((r) => [r.user_id, r.disponibilidad]));
      },
      isRecoverable: isMigrationPendingError,
      fallback: async () => new Map(),
    });
  }

  async cobrados(organizationId: string, orderIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    if (orderIds.length === 0) return new Map();
    return runWithSavepointFallback<ReadonlyMap<string, number>>({
      session: this.db,
      savepointName: "sp_operacion_cobrados",
      primary: async () => {
        const { rows } = await this.db.query<{ id: string; cobrado_monto: string }>(
          `select id, cobrado_monto from restaurantes.orders where organization_id = $1::uuid and id = any($2::uuid[]) and cobrado_monto is not null;`,
          [organizationId, [...orderIds]],
        );
        return new Map(rows.map((r) => [r.id, Number(r.cobrado_monto)]));
      },
      isRecoverable: isMigrationPendingError,
      fallback: async () => new Map(),
    });
  }
}
