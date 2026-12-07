// Persistencia de OrderHub (migracion 108): configuracion por sucursal, mapeo de catalogo y bitacora de envios.
// Dos implementaciones: Postgres y memoria (pruebas). El token viaja y se guarda SIEMPRE como sobre cifrado: este modulo
// nunca ve el texto claro (lo cifra y descifra la API con su llave).
//
// Compatibilidad con la base SIN migrar: cada operacion corre dentro de `runWithSavepointFallback`; un 42883/42P01/42703
// devuelve `disponible: false` o vacio (nunca un 500 ni una transaccion abortada).
import type { TenantDbSession } from "@atiende/core-tenancy";
import { runWithSavepointFallback } from "@atiende/db";
import type { EstadoEnvioOrderHub, EventoEnvioOrderHub } from "./proveedor.ts";

/** Lo que el staff puede ver de la configuracion: nunca el sobre del token ni la llave completa. */
export interface ConfigOrderHubVista {
  readonly propertyId: string;
  readonly branchCode: string | null;
  readonly tieneKeyXpedidos: boolean;
  readonly keyXpedidosTerminacion: string | null;
  readonly tieneToken: boolean;
  readonly tokenRotadoEn: string | null;
  readonly payformEfectivo: number | null;
  readonly payformTarjeta: number | null;
  readonly activa: boolean;
  readonly actualizadoEn: string | null;
}

export interface GuardarConfigOrderHub {
  readonly branchCode: string | null;
  /** null = conservar la guardada. */
  readonly keyXpedidos: string | null;
  /** Sobre cifrado; null = conservar el guardado. */
  readonly tokenCifrado: string | null;
  readonly payformEfectivo: number | null;
  readonly payformTarjeta: number | null;
  readonly activa: boolean;
}

/** Fila de sistema: incluye el sobre cifrado (no el token). */
export interface ConfigOrderHubSistema {
  readonly propertyId: string;
  readonly organizationId: string;
  readonly branchCode: string | null;
  readonly keyXpedidos: string | null;
  readonly tokenCifrado: string | null;
  readonly payformEfectivo: number | null;
  readonly payformTarjeta: number | null;
  readonly activa: boolean;
}

export interface FilaMapaOrderHub {
  readonly productId: string;
  readonly variante: string;
  readonly posItemId: number | null;
  readonly posNombre: string | null;
  readonly estado: "emparejado" | "por_revisar";
  readonly origen: "importado" | "manual";
  readonly actualizadoEn: string | null;
}

export interface EntradaMapaOrderHub {
  readonly productId: string;
  readonly variante?: string;
  readonly posItemId: number | null;
  readonly posNombre?: string | null;
}

export interface EnvioOrderHubRegistrado {
  readonly id: string;
  readonly orderId: string;
  readonly estado: EstadoEnvioOrderHub;
  readonly httpStatus: number | null;
  readonly logId: string | null;
  readonly posId: string | null;
  readonly detalle: string | null;
  readonly creadoEn: string;
}

export type Disponible<T> = ({ readonly disponible: true } & T) | { readonly disponible: false };

export interface PosOrderHubStore {
  /** Staff owner/admin (lo exige la base, 42501 si no). `config: null` = la sucursal no tiene configuracion. */
  leerSucursal(organizationId: string, propertyId: string): Promise<Disponible<{ readonly config: ConfigOrderHubVista | null }>>;
  guardarSucursal(organizationId: string, propertyId: string, datos: GuardarConfigOrderHub): Promise<Disponible<{ readonly config: ConfigOrderHubVista }>>;
  /** Solo sistema. null = sin fila o base sin migrar. */
  leerSucursalParaSistema(propertyId: string): Promise<ConfigOrderHubSistema | null>;

  listarMapa(organizationId: string, propertyId: string): Promise<Disponible<{ readonly filas: readonly FilaMapaOrderHub[] }>>;
  /** Staff owner/admin. Una importacion nunca pisa una fila manual. */
  guardarMapa(organizationId: string, propertyId: string, filas: readonly EntradaMapaOrderHub[], origen: "importado" | "manual"): Promise<Disponible<{ readonly escritas: number }>>;
  /** Solo sistema. Solo lo emparejado. Vacio si la base no esta migrada. */
  leerMapaParaSistema(propertyId: string): Promise<readonly { readonly productId: string; readonly variante: string; readonly posItemId: number }[]>;

  /** Solo sistema. `false` = base sin migrar (no se registro). */
  registrarEnvio(evento: EventoEnvioOrderHub): Promise<boolean>;
  listarEnvios(organizationId: string, propertyId: string, filtro: { readonly orderId?: string; readonly limite: number }): Promise<Disponible<{ readonly filas: readonly EnvioOrderHubRegistrado[] }>>;
}

function esBaseSinMigrar(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "42883" || code === "42P01" || code === "42703";
}

let advertido = false;
function advertir(): void {
  if (advertido) return;
  advertido = true;
  console.warn(
    "PostgresPosOrderHubStore: la base no tiene la migracion 108 (SQLSTATE 42883/42P01/42703) -- OrderHub queda APAGADO. " +
      "Aplica packages/domain-restaurantes/migrations/108_pos_orderhub_xpedidos.sql (o su espejo en supabase/migrations/).",
  );
}

function isoONull(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function numONull(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}

export function vistaDesdeJson(crudo: unknown): ConfigOrderHubVista | null {
  const j = (typeof crudo === "string" ? JSON.parse(crudo) : crudo) as Record<string, unknown> | null;
  if (!j || typeof j !== "object") return null;
  return {
    propertyId: String(j.property_id),
    branchCode: typeof j.branch_code === "string" ? j.branch_code : null,
    tieneKeyXpedidos: j.tiene_key_xpedidos === true,
    keyXpedidosTerminacion: typeof j.key_xpedidos_terminacion === "string" ? j.key_xpedidos_terminacion : null,
    tieneToken: j.tiene_token === true,
    tokenRotadoEn: isoONull(j.token_rotado_en),
    payformEfectivo: numONull(j.payform_efectivo),
    payformTarjeta: numONull(j.payform_tarjeta),
    activa: j.activa === true,
    actualizadoEn: isoONull(j.updated_at),
  };
}

export class PostgresPosOrderHubStore implements PosOrderHubStore {
  constructor(private readonly db: TenantDbSession) {}

  private conFallback<T>(primary: () => Promise<T>, vacio: T): Promise<T> {
    return runWithSavepointFallback<T>({
      session: this.db,
      primary,
      isRecoverable: esBaseSinMigrar,
      fallback: () => {
        advertir();
        return Promise.resolve(vacio);
      },
    });
  }

  leerSucursal(organizationId: string, propertyId: string): Promise<Disponible<{ readonly config: ConfigOrderHubVista | null }>> {
    return this.conFallback<Disponible<{ readonly config: ConfigOrderHubVista | null }>>(async () => {
      const r = await this.db.query<{ c: unknown }>("select restaurantes.pos_orderhub_sucursal_leer($1, $2) as c", [organizationId, propertyId]);
      return { disponible: true, config: vistaDesdeJson(r.rows[0]?.c ?? null) };
    }, { disponible: false });
  }

  guardarSucursal(organizationId: string, propertyId: string, d: GuardarConfigOrderHub): Promise<Disponible<{ readonly config: ConfigOrderHubVista }>> {
    return this.conFallback<Disponible<{ readonly config: ConfigOrderHubVista }>>(async () => {
      const r = await this.db.query<{ c: unknown }>("select restaurantes.pos_orderhub_sucursal_guardar($1, $2, $3, $4, $5, $6, $7, $8) as c", [
        organizationId,
        propertyId,
        d.branchCode,
        d.keyXpedidos,
        d.tokenCifrado,
        d.payformEfectivo,
        d.payformTarjeta,
        d.activa,
      ]);
      const config = vistaDesdeJson(r.rows[0]?.c ?? null);
      if (!config) throw new Error("pos_orderhub_sucursal_guardar no devolvio la configuracion");
      return { disponible: true, config };
    }, { disponible: false });
  }

  leerSucursalParaSistema(propertyId: string): Promise<ConfigOrderHubSistema | null> {
    return this.conFallback<ConfigOrderHubSistema | null>(async () => {
      const r = await this.db.query<{
        property_id: string; organization_id: string; branch_code: string | null; key_xpedidos: string | null; token_cifrado: string | null;
        payform_efectivo: number | string | null; payform_tarjeta: number | string | null; activa: boolean;
      }>("select * from restaurantes.pos_orderhub_sucursal_para_sistema($1)", [propertyId]);
      const f = r.rows[0];
      if (!f) return null;
      return {
        propertyId: f.property_id,
        organizationId: f.organization_id,
        branchCode: f.branch_code,
        keyXpedidos: f.key_xpedidos,
        tokenCifrado: f.token_cifrado,
        payformEfectivo: numONull(f.payform_efectivo),
        payformTarjeta: numONull(f.payform_tarjeta),
        activa: f.activa === true,
      };
    }, null);
  }

  listarMapa(organizationId: string, propertyId: string): Promise<Disponible<{ readonly filas: readonly FilaMapaOrderHub[] }>> {
    return this.conFallback<Disponible<{ readonly filas: readonly FilaMapaOrderHub[] }>>(async () => {
      const r = await this.db.query<{ product_id: string; variante: string; pos_item_id: number | string | null; pos_nombre: string | null; estado: string; origen: string; updated_at: unknown }>(
        "select product_id, variante, pos_item_id, pos_nombre, estado, origen, updated_at from restaurantes.pos_orderhub_mapa where organization_id = $1 and property_id = $2 order by estado desc, pos_nombre nulls last, product_id limit 5000",
        [organizationId, propertyId],
      );
      return {
        disponible: true,
        filas: r.rows.map((f) => ({
          productId: f.product_id,
          variante: f.variante,
          posItemId: numONull(f.pos_item_id),
          posNombre: f.pos_nombre,
          estado: f.estado === "emparejado" ? "emparejado" : "por_revisar",
          origen: f.origen === "manual" ? "manual" : "importado",
          actualizadoEn: isoONull(f.updated_at),
        })),
      };
    }, { disponible: false });
  }

  guardarMapa(organizationId: string, propertyId: string, filas: readonly EntradaMapaOrderHub[], origen: "importado" | "manual"): Promise<Disponible<{ readonly escritas: number }>> {
    return this.conFallback<Disponible<{ readonly escritas: number }>>(async () => {
      const cuerpo = filas.map((f) => ({ product_id: f.productId, variante: f.variante ?? "", pos_item_id: f.posItemId, pos_nombre: f.posNombre ?? null }));
      const r = await this.db.query<{ n: number | string }>("select restaurantes.pos_orderhub_mapa_guardar($1, $2, $3::jsonb, $4) as n", [organizationId, propertyId, JSON.stringify(cuerpo), origen]);
      return { disponible: true, escritas: Number(r.rows[0]?.n ?? 0) };
    }, { disponible: false });
  }

  leerMapaParaSistema(propertyId: string): Promise<readonly { readonly productId: string; readonly variante: string; readonly posItemId: number }[]> {
    return this.conFallback<readonly { readonly productId: string; readonly variante: string; readonly posItemId: number }[]>(async () => {
      const r = await this.db.query<{ product_id: string; variante: string; pos_item_id: number | string }>("select * from restaurantes.pos_orderhub_mapa_para_sistema($1)", [propertyId]);
      return r.rows.map((f) => ({ productId: f.product_id, variante: f.variante, posItemId: Number(f.pos_item_id) }));
    }, []);
  }

  registrarEnvio(e: EventoEnvioOrderHub): Promise<boolean> {
    return this.conFallback<boolean>(async () => {
      await this.db.query("select restaurantes.pos_orderhub_envio_registrar($1, $2, $3, $4, $5, $6, $7, $8)", [e.organizationId, e.propertyId, e.orderId, e.estado, e.httpStatus, e.logId, e.posId, e.detalle]);
      return true;
    }, false);
  }

  listarEnvios(organizationId: string, propertyId: string, filtro: { readonly orderId?: string; readonly limite: number }): Promise<Disponible<{ readonly filas: readonly EnvioOrderHubRegistrado[] }>> {
    return this.conFallback<Disponible<{ readonly filas: readonly EnvioOrderHubRegistrado[] }>>(async () => {
      const r = await this.db.query<{ id: string; order_id: string; estado: string; http_status: number | string | null; log_id: string | null; pos_id: string | null; detalle: string | null; creado_en: unknown }>(
        "select id, order_id, estado, http_status, log_id, pos_id, detalle, creado_en from restaurantes.pos_orderhub_envio where organization_id = $1 and property_id = $2 and ($3::uuid is null or order_id = $3::uuid) order by creado_en desc limit $4",
        [organizationId, propertyId, filtro.orderId ?? null, filtro.limite],
      );
      return {
        disponible: true,
        filas: r.rows.map((f) => ({
          id: f.id,
          orderId: f.order_id,
          estado: f.estado as EstadoEnvioOrderHub,
          httpStatus: numONull(f.http_status),
          logId: f.log_id,
          posId: f.pos_id,
          detalle: f.detalle,
          creadoEn: isoONull(f.creado_en) ?? "",
        })),
      };
    }, { disponible: false });
  }
}

/** Store en memoria para pruebas y rutas de prueba. No aplica roles (eso lo cubre el verify contra Postgres real). */
export class InMemoryPosOrderHubStore implements PosOrderHubStore {
  private readonly sucursales = new Map<string, ConfigOrderHubSistema & { tokenRotadoEn: string | null; actualizadoEn: string }>();
  private readonly mapa = new Map<string, FilaMapaOrderHub & { propertyId: string }>();
  readonly envios: (EnvioOrderHubRegistrado & { organizationId: string; propertyId: string })[] = [];

  constructor(private readonly opciones: { readonly disponible?: boolean; readonly ahora?: () => Date } = {}) {}

  private get disponible(): boolean {
    return this.opciones.disponible !== false;
  }
  private ahora(): string {
    return (this.opciones.ahora ?? (() => new Date()))().toISOString();
  }
  private vista(f: ConfigOrderHubSistema & { tokenRotadoEn: string | null; actualizadoEn: string }): ConfigOrderHubVista {
    return {
      propertyId: f.propertyId,
      branchCode: f.branchCode,
      tieneKeyXpedidos: f.keyXpedidos !== null,
      keyXpedidosTerminacion: f.keyXpedidos ? f.keyXpedidos.slice(-4) : null,
      tieneToken: f.tokenCifrado !== null,
      tokenRotadoEn: f.tokenRotadoEn,
      payformEfectivo: f.payformEfectivo,
      payformTarjeta: f.payformTarjeta,
      activa: f.activa,
      actualizadoEn: f.actualizadoEn,
    };
  }

  async leerSucursal(_organizationId: string, propertyId: string): Promise<Disponible<{ readonly config: ConfigOrderHubVista | null }>> {
    if (!this.disponible) return { disponible: false };
    const f = this.sucursales.get(propertyId);
    return { disponible: true, config: f ? this.vista(f) : null };
  }

  async guardarSucursal(organizationId: string, propertyId: string, d: GuardarConfigOrderHub): Promise<Disponible<{ readonly config: ConfigOrderHubVista }>> {
    if (!this.disponible) return { disponible: false };
    const previa = this.sucursales.get(propertyId);
    const nueva = {
      propertyId,
      organizationId,
      branchCode: d.branchCode,
      keyXpedidos: d.keyXpedidos ?? previa?.keyXpedidos ?? null,
      tokenCifrado: d.tokenCifrado ?? previa?.tokenCifrado ?? null,
      payformEfectivo: d.payformEfectivo,
      payformTarjeta: d.payformTarjeta,
      activa: d.activa,
      tokenRotadoEn: d.tokenCifrado ? this.ahora() : (previa?.tokenRotadoEn ?? null),
      actualizadoEn: this.ahora(),
    };
    if (nueva.activa && (!nueva.tokenCifrado || !nueva.branchCode || !nueva.keyXpedidos || nueva.payformEfectivo === null || nueva.payformTarjeta === null)) {
      throw Object.assign(new Error("pos_orderhub_sucursal: no se puede activar sin configuracion completa"), { code: "23514" });
    }
    this.sucursales.set(propertyId, nueva);
    return { disponible: true, config: this.vista(nueva) };
  }

  async leerSucursalParaSistema(propertyId: string): Promise<ConfigOrderHubSistema | null> {
    if (!this.disponible) return null;
    const f = this.sucursales.get(propertyId);
    if (!f) return null;
    const { tokenRotadoEn: _t, actualizadoEn: _a, ...resto } = f;
    return resto;
  }

  async listarMapa(_organizationId: string, propertyId: string): Promise<Disponible<{ readonly filas: readonly FilaMapaOrderHub[] }>> {
    if (!this.disponible) return { disponible: false };
    return { disponible: true, filas: [...this.mapa.values()].filter((f) => f.propertyId === propertyId).map(({ propertyId: _p, ...f }) => f) };
  }

  async guardarMapa(_organizationId: string, propertyId: string, filas: readonly EntradaMapaOrderHub[], origen: "importado" | "manual"): Promise<Disponible<{ readonly escritas: number }>> {
    if (!this.disponible) return { disponible: false };
    let escritas = 0;
    for (const f of filas) {
      const k = `${propertyId}|${f.productId}|${f.variante ?? ""}`;
      const previa = this.mapa.get(k);
      if (previa && previa.origen === "manual" && origen !== "manual") continue;
      this.mapa.set(k, {
        propertyId,
        productId: f.productId,
        variante: f.variante ?? "",
        posItemId: f.posItemId,
        posNombre: f.posNombre ?? null,
        estado: f.posItemId === null ? "por_revisar" : "emparejado",
        origen,
        actualizadoEn: this.ahora(),
      });
      escritas += 1;
    }
    return { disponible: true, escritas };
  }

  async leerMapaParaSistema(propertyId: string): Promise<readonly { readonly productId: string; readonly variante: string; readonly posItemId: number }[]> {
    if (!this.disponible) return [];
    return [...this.mapa.values()].filter((f) => f.propertyId === propertyId && f.posItemId !== null).map((f) => ({ productId: f.productId, variante: f.variante, posItemId: f.posItemId! }));
  }

  async registrarEnvio(e: EventoEnvioOrderHub): Promise<boolean> {
    if (!this.disponible) return false;
    this.envios.push({ id: `envio-${this.envios.length + 1}`, organizationId: e.organizationId, propertyId: e.propertyId, orderId: e.orderId, estado: e.estado, httpStatus: e.httpStatus, logId: e.logId, posId: e.posId, detalle: e.detalle, creadoEn: this.ahora() });
    return true;
  }

  async listarEnvios(_organizationId: string, propertyId: string, filtro: { readonly orderId?: string; readonly limite: number }): Promise<Disponible<{ readonly filas: readonly EnvioOrderHubRegistrado[] }>> {
    if (!this.disponible) return { disponible: false };
    const filas = this.envios
      .filter((e) => e.propertyId === propertyId && (!filtro.orderId || e.orderId === filtro.orderId))
      .slice(-filtro.limite)
      .reverse()
      .map(({ organizationId: _o, propertyId: _p, ...f }) => f);
    return { disponible: true, filas };
  }
}
