// Doble en memoria de las funciones de la migracion 0118 (el SQL real lo prueba scripts/verify-whatsapp-plantillas-automaticas) y de Meta: sin red. Todo lo que
// no conoce lo pasa al motor de la prueba.
import type { TenancyEngine, TenantDbSession } from "@atiende/core-tenancy";
import type { MetaPlantilla } from "@atiende/whatsapp-gateway";
import type { PuertoPlantillasMeta } from "../../src/mensajeria/alta-plantillas.ts";

interface Fila {
  estado: string;
  motivo: string | null;
}
interface Waba {
  organizationId: string;
  origen: string;
  coexistencia: boolean;
  desconectada: boolean;
  plantillas: Map<string, Fila>;
}

export class BasePlantillasFalsa {
  readonly wabas = new Map<string, Waba>();
  readonly avisos: Array<{ evento: string; organizationId: string | null; titulo: string; enlace: string }> = [];
  readonly acciones: unknown[][] = [];
  /** SQLSTATE que lanza cualquier funcion de la 0118 (`42883` = base sin migrar). */
  falla: string | null = null;

  estados(wabaId: string): Record<string, string> {
    return Object.fromEntries([...(this.wabas.get(wabaId)?.plantillas ?? [])].map(([n, f]) => [n, f.estado]));
  }

  private responder(sql: string, p: unknown[]): unknown[] | null {
    if (sql.includes("core.emit_notification")) {
      this.avisos.push({ evento: String(p[2]), organizationId: p[0] as string | null, titulo: String(p[5]), enlace: String(p[7]) });
      return [{ emit_notification: 1 }];
    }
    if (sql.includes("core.whatsapp_plantilla_aprobada")) {
      const suyas = [...this.wabas.values()].filter((w) => w.organizationId === p[0] && !w.desconectada);
      return [{ aprobada: suyas.length > 0 && suyas.every((w) => w.plantillas.get(String(p[1]))?.estado === "APPROVED") }];
    }
    if (!/core\.whatsapp_(plantillas_|waba_)/.test(sql)) return null;
    if (this.falla) throw Object.assign(new Error(this.falla === "42883" ? "function core.whatsapp_plantillas_estado(uuid) does not exist" : "fallo de prueba"), { code: this.falla });
    if (sql.includes("whatsapp_waba_registrar")) {
      const [org, waba, origen, coexistencia, json] = p as [string, string, string, boolean, string];
      const w = this.wabas.get(waba) ?? { organizationId: org, origen, coexistencia, desconectada: false, plantillas: new Map<string, Fila>() };
      if (w.organizationId !== org) throw Object.assign(new Error("de otra organizacion"), { code: "23505" });
      Object.assign(w, { origen, coexistencia, desconectada: false });
      for (const x of JSON.parse(json) as Array<{ nombre: string }>) if (!w.plantillas.has(x.nombre) || w.plantillas.get(x.nombre)!.estado === "ERROR") w.plantillas.set(x.nombre, { estado: "POR_ENVIAR", motivo: null });
      this.wabas.set(waba, w);
      return [];
    }
    if (sql.includes("whatsapp_plantillas_aplicar")) {
      const w = this.wabas.get(String(p[0]));
      if (!w) return [];
      const cambiadas: unknown[] = [];
      for (const c of JSON.parse(String(p[1])) as Array<{ nombre: string } & Fila>) {
        const f = w.plantillas.get(c.nombre);
        if (!f) continue;
        if (f.estado !== c.estado) cambiadas.push({ organization_id: w.organizationId, nombre: c.nombre, nuevo: c.estado });
        w.plantillas.set(c.nombre, { estado: c.estado, motivo: c.motivo });
      }
      return cambiadas;
    }
    if (sql.includes("whatsapp_plantillas_tomar_pendientes")) {
      return [...this.wabas].filter(([, w]) => !w.desconectada && [...w.plantillas.values()].some((f) => ["POR_ENVIAR", "PENDING", "IN_APPEAL", "PAUSED"].includes(f.estado))).map(([waba_id, w]) => ({ waba_id, organization_id: w.organizationId }));
    }
    if (sql.includes("whatsapp_plantillas_estado")) {
      return [...this.wabas].filter(([, w]) => w.organizationId === p[0]).flatMap(([waba_id, w]) => [...w.plantillas].map(([nombre, f]) => ({ waba_id, origen: w.origen, coexistencia: w.coexistencia, desconectada: w.desconectada, nombre, ...f })));
    }
    if (sql.includes("whatsapp_waba_desconectar")) {
      const w = this.wabas.get(String(p[0]));
      if (!w || w.desconectada) return [{ organization_id: null }];
      w.desconectada = true;
      return [{ organization_id: w.organizationId }];
    }
    if (sql.includes("whatsapp_plantillas_registrar_accion")) {
      this.acciones.push(p);
      return [];
    }
    return null;
  }

  /** Envuelve un motor (o ninguno) para que conteste estas funciones. */
  motor(base?: TenancyEngine): TenancyEngine {
    const envolver = (s?: TenantDbSession): TenantDbSession =>
      ({
        query: async (sql: string, params: unknown[] = []) => {
          const rows = this.responder(sql, params);
          if (rows) return { rows };
          if (s) return s.query(sql, params);
          throw new Error(`consulta no esperada: ${sql}`);
        },
        exec: async (sql: string) => (s ? s.exec(sql) : undefined),
      }) as TenantDbSession;
    return { withAppSession: (claims, fn) => (base ? base.withAppSession(claims, (s) => fn(envolver(s))) : fn(envolver())) } as TenancyEngine;
  }
}

/** Meta de mentira: guarda lo que se da de alta y cuenta las llamadas. */
export class MetaFalsa implements PuertoPlantillasMeta {
  readonly plantillas = new Map<string, MetaPlantilla>();
  readonly altas: Array<{ token: string; wabaId: string; cuerpo: { name: string } }> = [];
  lecturas = 0;
  alCrear: ((nombre: string) => void) | null = null;
  alListar: ((wabaId: string) => void) | null = null;

  async crear(token: string, wabaId: string, cuerpo: object) {
    const c = cuerpo as { name: string };
    this.altas.push({ token, wabaId, cuerpo: c });
    this.alCrear?.(c.name);
    this.plantillas.set(`${wabaId}:${c.name}`, { name: c.name, language: "es_MX", status: "PENDING" });
    return { yaExistia: false, estado: "PENDING" };
  }
  async listar(_token: string, wabaId: string) {
    this.lecturas += 1;
    this.alListar?.(wabaId);
    return [...this.plantillas].filter(([k]) => k.startsWith(`${wabaId}:`)).map(([, v]) => v);
  }
  poner(wabaId: string, nombre: string, status: string, rejected_reason?: string) {
    this.plantillas.set(`${wabaId}:${nombre}`, { name: nombre, language: "es_MX", status, ...(rejected_reason ? { rejected_reason } : {}) });
  }
}
