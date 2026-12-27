// Alta y seguimiento de las plantillas de WhatsApp en Meta (migracion 0118): al conectar un numero se mandan a revision las del catalogo que falten y, cuando
// Meta responde (webhook o tarea programada), se activan o se apagan solas en `core.whatsapp_plantilla`, que es lo que lee el despachador.
//
// Aqui no se envia nada a clientes: solo se dan de alta textos y se lee su estado. Todo corre en sesion de SISTEMA y en SAVEPOINT; con la base sin la 0118 cada
// funcion devuelve «no disponible» y nada cambia. Los permisos del dueno o del superadmin los comprueba la ruta ANTES de llamar.
import { emitirNotificacion, isMigrationPendingError, runWithSavepointFallback } from "@atiende/db";
import type { TenantDbSession } from "@atiende/core-tenancy";
import { MetaGraphReadError, MetaTemplateError, extractMetaDisconnectedWabas, extractMetaTemplateUpdates, motivoPlantillaMeta } from "@atiende/whatsapp-gateway";
import type { AltaPlantilla, MetaPlantilla } from "@atiende/whatsapp-gateway";
import type { AppDeps } from "../deps.ts";
import type { AutorizacionWebhookMeta } from "../whatsapp-credenciales/index.ts";
import { plantillasAprobadas } from "./aprobadas.ts";
import { PLANTILLAS_META, cuerpoCreacionMeta } from "./plantillas-meta.ts";

/** Lo unico que se le pide a Meta. En produccion lo construye `production/deps.ts`; las pruebas inyectan un doble. */
export interface PuertoPlantillasMeta {
  crear(accessToken: string, wabaId: string, cuerpo: object): Promise<AltaPlantilla>;
  listar(accessToken: string, wabaId: string): Promise<readonly MetaPlantilla[]>;
  /** Identificadores (`phone_number_id`) de los numeros de la cuenta: comprueba que un numero escrito a mano es de quien lo escribe. */
  numeros?(accessToken: string, wabaId: string): Promise<readonly string[]>;
}

export type DepsPlantillas = Pick<AppDeps, "engine" | "env" | "whatsappMeta" | "plantillasMeta">;
export type OrigenWaba = "registro_integrado" | "credencial";

const IDIOMA = "es_MX";
/** Estados de Meta que se guardan tal cual; uno desconocido se ignora hasta la siguiente consulta. */
const ESTADOS_META: ReadonlySet<string> = new Set(["PENDING", "IN_APPEAL", "APPROVED", "REJECTED", "PAUSED", "DISABLED", "ARCHIVED", "DELETED", "PENDING_DELETION", "LIMIT_EXCEEDED"]);
const EN_ESPERA: ReadonlySet<string> = new Set(["POR_ENVIAR", "PENDING", "IN_APPEAL"]);
const ALTAS_EN_PARALELO = 4;
/** Tope de una pasada de altas: la funcion vive 60 s y lo que no alcance lo retoma la tarea programada. */
const TOPE_ALTAS_MS = 40_000;

const catalogoJson = JSON.stringify(PLANTILLAS_META.map((p) => ({ nombre: p.nombre, evento: p.evento, variables: p.variables.map((v) => v.nombre) })));

export interface EstadoPlantillaWaba {
  readonly estado: string;
  readonly motivo: string | null;
}
export interface CuentaWaba {
  readonly wabaId: string;
  readonly credencialId: string | null;
  /** `null` = no hay con que llamar a Meta por esta cuenta. */
  readonly token: string | null;
  readonly coexistencia: boolean;
  readonly plantillas: ReadonlyMap<string, EstadoPlantillaWaba>;
}
interface Cambio {
  readonly nombre: string;
  readonly estado: string;
  readonly motivo: string | null;
}
interface CambioAplicado {
  readonly organization_id: string;
  readonly nombre: string;
  readonly nuevo: string;
}

/** Una consulta de sistema en su propia transaccion; `null` = base sin la 0118. */
async function enSistema<T>(deps: Pick<DepsPlantillas, "engine">, fn: (db: TenantDbSession) => Promise<T>): Promise<T | null> {
  return deps.engine.withAppSession({ userId: null }, (db) => runWithSavepointFallback<T | null>({ session: db, primary: () => fn(db), isRecoverable: (e) => isMigrationPendingError(e), fallback: async () => null }));
}

/** Log de proceso sin datos del cliente ni el mensaje de Meta: solo el codigo del fallo. */
function registrarFallo(nombre: string, organizationId: string, err: unknown): void {
  const codigo = err instanceof MetaGraphReadError ? (err.graphCode ?? err.httpStatus ?? "red") : ((err as { code?: unknown } | null)?.code ?? "interno");
  console.error(JSON.stringify({ ts: new Date().toISOString(), level: "error", evento: nombre, organizationId, codigo }));
}

const hoyMerida = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Merida" }).format(new Date());

/** Un aviso al dueno por cuenta y dia (no uno por mensaje) y uno al superadmin por mensaje. Best-effort: `emitirNotificacion` nunca lanza. */
async function avisarDetenidas(db: TenantDbSession, wabaId: string, cambios: readonly CambioAplicado[]): Promise<void> {
  const detenidas = cambios.filter((c) => c.nuevo !== "APPROVED" && !EN_ESPERA.has(c.nuevo));
  if (detenidas.length === 0) return;
  const organizationId = detenidas[0]!.organization_id;
  const dia = hoyMerida();
  await emitirNotificacion(db, { evento: "restaurantes.whatsapp.plantilla_detenida", organizationId, clave: `${wabaId}:${dia}` });
  for (const c of detenidas) {
    await emitirNotificacion(db, { evento: "superadmin.whatsapp.plantilla_detenida", organizationId: null, clave: `${wabaId}:${c.nombre}:${dia}`, parametros: { plantilla: c.nombre }, entidadTipo: "organizacion", entidadId: organizationId });
  }
}

async function aplicarCambios(deps: DepsPlantillas, wabaId: string, cambios: readonly Cambio[]): Promise<readonly CambioAplicado[]> {
  if (cambios.length === 0) return [];
  const aplicados = await enSistema(deps, async (db) => {
    const { rows } = await db.query<CambioAplicado>("select organization_id, nombre, nuevo from core.whatsapp_plantillas_aplicar($1, $2::jsonb);", [wabaId, JSON.stringify(cambios)]);
    await avisarDetenidas(db, wabaId, rows);
    return rows;
  });
  return aplicados ?? [];
}

export async function registrarWaba(deps: DepsPlantillas, a: { readonly organizationId: string; readonly wabaId: string; readonly origen: OrigenWaba; readonly coexistencia: boolean }): Promise<"registrada" | "no_migrada"> {
  const r = await enSistema(deps, async (db) => {
    await db.query("select core.whatsapp_waba_registrar($1, $2, $3, $4, $5::jsonb);", [a.organizationId, a.wabaId, a.origen, a.coexistencia, catalogoJson]);
    return true;
  });
  return r ? "registrada" : "no_migrada";
}

interface FilaEstado {
  readonly waba_id: string | null;
  readonly origen: OrigenWaba;
  readonly coexistencia: boolean;
  readonly desconectada: boolean;
  readonly nombre: string | null;
  readonly estado: string | null;
  readonly motivo: string | null;
}

/** Las cuentas conectadas de una organizacion (registro integrado y apps propias) con lo ultimo que se supo de cada plantilla. Lanza si no se pudieron leer las credenciales. */
export async function cuentasDeOrganizacion(deps: DepsPlantillas, organizationId: string): Promise<{ readonly disponible: boolean; readonly cuentas: readonly CuentaWaba[] }> {
  const filas = await enSistema(deps, async (db) => (await db.query<FilaEstado>("select waba_id, origen, coexistencia, desconectada, nombre, estado, motivo from core.whatsapp_plantillas_estado($1);", [organizationId])).rows);
  const credenciales = deps.whatsappMeta ? (await deps.whatsappMeta.resolutor.todas()).filter((c) => c.organizationId === organizationId) : [];
  const cuentas = new Map<string, Omit<CuentaWaba, "plantillas"> & { plantillas: Map<string, EstadoPlantillaWaba> }>();
  for (const c of credenciales) cuentas.set(c.wabaId, { wabaId: c.wabaId, credencialId: c.id, token: c.accessToken, coexistencia: false, plantillas: new Map() });
  for (const f of filas ?? []) {
    if (!f.waba_id) continue;
    if (!cuentas.has(f.waba_id)) {
      // Una app propia revocada deja de contar: su cuenta ya no se opera desde aqui.
      if (f.desconectada || f.origen === "credencial") continue;
      cuentas.set(f.waba_id, { wabaId: f.waba_id, credencialId: null, token: deps.env.whatsappAccessToken || null, coexistencia: f.coexistencia, plantillas: new Map() });
    }
    if (f.nombre && f.estado) cuentas.get(f.waba_id)!.plantillas.set(f.nombre, { estado: f.estado, motivo: f.motivo });
  }
  return { disponible: filas !== null, cuentas: [...cuentas.values()] };
}

export interface ResumenAlta {
  /** Altas que Meta acepto en esta pasada (o que ya existian). */
  readonly enviadas: number;
  /** Las que Meta no acepto; su motivo queda guardado. */
  readonly noAceptadas: number;
  /** Las que quedaron para despues (limite de Meta, red, permisos o tiempo). */
  readonly pendientes: number;
}

/**
 * Lee las plantillas de una cuenta, manda a revision las que falten y guarda el estado de todas. `crear`: que nombres se pueden dar de alta. Idempotente: lo que ya
 * existe en Meta no se vuelve a crear. Lanza solo si no se pudo LEER la cuenta (token, permisos o red).
 */
export async function ponerAlDia(deps: DepsPlantillas, a: { readonly wabaId: string; readonly token: string; readonly crear: (nombre: string) => boolean }): Promise<ResumenAlta> {
  const puerto = deps.plantillasMeta;
  if (!puerto) return { enviadas: 0, noAceptadas: 0, pendientes: 0 };
  const inicio = Date.now();
  const remotas = new Map((await puerto.listar(a.token, a.wabaId)).filter((r) => r.language === IDIOMA && r.name).map((r) => [r.name!, r]));
  const cambios: Cambio[] = [];
  for (const p of PLANTILLAS_META) {
    const r = remotas.get(p.nombre);
    if (r?.status && ESTADOS_META.has(r.status)) cambios.push({ nombre: p.nombre, estado: r.status, motivo: motivoPlantillaMeta(r.rejected_reason) });
  }
  const faltan = PLANTILLAS_META.filter((p) => !remotas.has(p.nombre) && a.crear(p.nombre));
  let enviadas = 0;
  let noAceptadas = 0;
  let seguir = true;
  for (let i = 0; i < faltan.length && seguir && Date.now() - inicio < TOPE_ALTAS_MS; i += ALTAS_EN_PARALELO) {
    const resultados = await Promise.all(
      faltan.slice(i, i + ALTAS_EN_PARALELO).map(async (p): Promise<Cambio> => {
        try {
          const alta = await puerto.crear(a.token, a.wabaId, cuerpoCreacionMeta(p));
          enviadas += 1;
          return { nombre: p.nombre, estado: alta.estado && ESTADOS_META.has(alta.estado) ? alta.estado : "PENDING", motivo: null };
        } catch (err) {
          if (!(err instanceof MetaTemplateError)) throw err;
          const motivo = `META_${err.graphSubcode ?? err.graphCode ?? err.httpStatus ?? "RED"}`;
          if (err.tipo === "rechazada") {
            noAceptadas += 1;
            return { nombre: p.nombre, estado: "ERROR", motivo };
          }
          // Un limite o un token sin permiso fallaria igual con las demas: se deja de insistir en esta pasada.
          if (err.tipo !== "transitorio") seguir = false;
          return { nombre: p.nombre, estado: "POR_ENVIAR", motivo };
        }
      }),
    );
    cambios.push(...resultados);
  }
  await aplicarCambios(deps, a.wabaId, cambios);
  return { enviadas, noAceptadas, pendientes: faltan.length - enviadas - noAceptadas };
}

/** Tras conectar un numero: guarda su cuenta y manda a revision lo que falte. NUNCA lanza: la conexion ya quedo hecha y lo pendiente lo retoma la tarea programada. */
export async function altaTrasConectar(deps: DepsPlantillas, a: { readonly organizationId: string; readonly wabaId: string; readonly coexistencia: boolean }, enSegundoPlano: (p: Promise<unknown>) => Promise<void>): Promise<"en_revision" | "no_disponible"> {
  const contener = (paso: string) => (err: unknown) => {
    registrarFallo(`whatsapp_plantillas_${paso}_fallo`, a.organizationId, err);
    return null;
  };
  const registro = await registrarWaba(deps, { ...a, origen: "registro_integrado" }).catch(contener("registrar"));
  if (registro !== "registrada") return "no_disponible";
  const token = deps.env.whatsappAccessToken;
  if (deps.plantillasMeta && token) await enSegundoPlano(ponerAlDia(deps, { wabaId: a.wabaId, token, crear: () => true }).catch(contener("mandar")));
  return "en_revision";
}

export interface ResumenSincronizacion {
  readonly disponible: boolean;
  readonly consultadas: number;
  readonly fallidas: number;
}

/** Tarea programada: solo las cuentas con algo pendiente, cada una por separado (una que falla no detiene a las demas). */
export async function sincronizarPendientes(deps: DepsPlantillas, limite = 10): Promise<ResumenSincronizacion> {
  if (!deps.plantillasMeta) return { disponible: false, consultadas: 0, fallidas: 0 };
  const tomadas = await enSistema(deps, async (db) => (await db.query<{ waba_id: string; organization_id: string }>("select waba_id, organization_id from core.whatsapp_plantillas_tomar_pendientes($1);", [limite])).rows);
  if (tomadas === null) return { disponible: false, consultadas: 0, fallidas: 0 };
  const inicio = Date.now();
  let consultadas = 0;
  let fallidas = 0;
  for (const t of tomadas) {
    if (Date.now() - inicio > TOPE_ALTAS_MS) break;
    try {
      const cuenta = (await cuentasDeOrganizacion(deps, t.organization_id)).cuentas.find((c) => c.wabaId === t.waba_id);
      if (!cuenta && deps.whatsappMeta) {
        // App propia revocada: ya no hay con que consultarla ni por que contarla.
        await enSistema(deps, (db) => db.query("select core.whatsapp_waba_desconectar($1);", [t.waba_id]));
        continue;
      }
      if (!cuenta?.token) throw new Error("sin token");
      await ponerAlDia(deps, { wabaId: t.waba_id, token: cuenta.token, crear: (n) => cuenta.plantillas.get(n)?.estado === "POR_ENVIAR" });
      consultadas += 1;
    } catch (err) {
      fallidas += 1;
      registrarFallo("whatsapp_plantillas_sincronizar_fallo", t.organization_id, err);
    }
  }
  return { disponible: true, consultadas, fallidas };
}

/**
 * Webhooks de la cuenta (`message_template_status_update`, `account_update`), con la firma YA verificada. No traen numero: la cuenta es `entry.id`. La app de la
 * plataforma habla por las cuentas sin app propia y cada app propia solo por la suya; lo ajeno se acusa en silencio. Lanza ante un error real para que Meta reintente.
 */
export async function procesarWebhookDeCuenta(deps: DepsPlantillas, payload: unknown, quien: AutorizacionWebhookMeta): Promise<void> {
  const conocidas = new Set(PLANTILLAS_META.map((p) => p.nombre));
  const cambios = extractMetaTemplateUpdates(payload).filter((c) => c.idioma === IDIOMA && conocidas.has(c.nombre));
  const desconectadas = extractMetaDisconnectedWabas(payload);
  if (cambios.length === 0 && desconectadas.length === 0) return;
  const propias = deps.whatsappMeta ? await deps.whatsappMeta.resolutor.todas() : [];
  const autorizada = (wabaId: string): boolean => {
    const duena = propias.find((c) => c.wabaId === wabaId);
    return quien.tipo === "plataforma" ? !duena : duena?.id === quien.credencialId;
  };
  const porCuenta = new Map<string, Cambio[]>();
  for (const c of cambios) if (autorizada(c.wabaId)) porCuenta.set(c.wabaId, [...(porCuenta.get(c.wabaId) ?? []), { nombre: c.nombre, estado: c.estado, motivo: c.motivo }]);
  for (const [wabaId, lista] of porCuenta) await aplicarCambios(deps, wabaId, lista);
  for (const wabaId of desconectadas.filter(autorizada)) {
    await enSistema(deps, async (db) => {
      const { rows } = await db.query<{ organization_id: string | null }>("select core.whatsapp_waba_desconectar($1) as organization_id;", [wabaId]);
      const organizationId = rows[0]?.organization_id;
      if (organizationId) await emitirNotificacion(db, { evento: "restaurantes.whatsapp.cuenta_desconectada", organizationId, clave: `${wabaId}:${hoyMerida()}` });
    });
  }
}

export interface AvancePlantillas {
  /** Hay una cuenta de WhatsApp conectada cuyos mensajes sigue Atiende. */
  readonly conectada: boolean;
  readonly total: number;
  readonly aprobados: number;
  readonly enRevision: number;
  /** Rechazados o detenidos por Meta. */
  readonly conProblema: number;
}

/** Avance para el dueno. `aprobados` es lo que el despachador puede usar HOY, no lo que Meta dijo alguna vez. */
export async function avancePlantillas(deps: DepsPlantillas, organizationId: string): Promise<AvancePlantillas> {
  const nombres = PLANTILLAS_META.map((p) => p.nombre);
  const [aprobadas, { cuentas }] = await Promise.all([plantillasAprobadas(deps, organizationId, nombres), cuentasDeOrganizacion(deps, organizationId).catch(() => ({ cuentas: [] as readonly CuentaWaba[] }))]);
  const seguidas = cuentas.filter((c) => c.plantillas.size > 0);
  const faltan = nombres.filter((n) => !aprobadas.has(n));
  const conProblema = faltan.filter((n) => seguidas.some((c) => { const e = c.plantillas.get(n)?.estado; return e !== undefined && e !== "APPROVED" && !EN_ESPERA.has(e); })).length;
  return { conectada: seguidas.length > 0, total: nombres.length, aprobados: aprobadas.size, enRevision: seguidas.length > 0 ? faltan.length - conProblema : 0, conProblema };
}
