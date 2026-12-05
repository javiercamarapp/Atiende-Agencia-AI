// Acceso a core.supresion_contacto (SA-L-46) desde el API. Ver docs/SUPRESION.md.
//
// FAIL-CLOSED: `crearGuardSupresion` devuelve una funcion que LANZA ante cualquier error de lectura que no
// sea "migracion pendiente"; el despachador interpreta el error como "no se puede verificar -> no se
// contacta". UNICA excepcion documentada: SQLSTATE 42P01/42883/42703 (la tabla o las funciones aun no
// existen porque falta el `db push`): se loguea `supresion_no_migrada` y se permite el envio, para no
// detener los avisos entre el deploy y la migracion.
//
// TRANSACCIONES: la sesion del despachador es UNA transaccion; un error de Postgres la deja abortada. Todo
// acceso corre dentro de `runWithSavepointFallback` (SAVEPOINT / ROLLBACK TO SAVEPOINT).
import { runWithSavepointFallback } from "@atiende/db";
import type { TenantDbSession } from "@atiende/core-tenancy";
import { hashearContacto } from "./normalizar.ts";
import type { TipoContacto } from "./normalizar.ts";

export type MotivoSupresion = "baja" | "queja" | "rebote" | "solicitud_arco" | "no_contactar";

const SQLSTATE_NO_MIGRADO = new Set(["42P01", "42883", "42703"]);

/** `true` si el error es "tabla/funcion/columna inexistente" (migracion 0043 pendiente). */
export function esSupresionNoMigrada(err: unknown): boolean {
  const code = err && typeof err === "object" && "code" in err ? (err as { code?: unknown }).code : undefined;
  return typeof code === "string" && SQLSTATE_NO_MIGRADO.has(code);
}

/** Aviso estructurado SIN valores del contacto. */
export function avisarSupresionNoMigrada(contexto: string): void {
  console.warn(JSON.stringify({ ts: new Date().toISOString(), level: "warn", evento: "supresion_no_migrada", contexto }));
}

/**
 * Funcion que decide si un destino esta suprimido: `true` = NO contactar. Lanza si no puede verificarlo. Con `organizationId` consulta, ademas de la
 * lista de plataforma (global), la lista de ESA organizacion (migracion 0112): suprimido = esta en cualquiera de las dos.
 */
export type GuardSupresion = (tipo: TipoContacto, valor: string, organizationId?: string | null) => Promise<boolean>;

/**
 * Mientras la base no tenga la migracion 0112, cada consulta a la lista por organizacion fallaria (y ensuciaria el log) en cada aviso. Tras la
 * primera respuesta "no existe" se deja de consultar durante esta ventana; pasada, se vuelve a intentar (la migracion pudo haberse aplicado).
 */
const REINTENTO_LISTA_ORGANIZACION_MS = 60_000;
let listaOrganizacionAusenteHasta = 0;

/** Solo para pruebas: olvida que la lista por organizacion no existia. */
export function reiniciarSupresionOrganizacionParaPruebas(): void {
  listaOrganizacionAusenteHasta = 0;
}

async function estaSuprimidoEnOrganizacion(db: TenantDbSession, organizationId: string, tipo: TipoContacto, hash: string): Promise<boolean> {
  if (Date.now() < listaOrganizacionAusenteHasta) return false;
  return runWithSavepointFallback<boolean>({
    session: db,
    primary: async () => {
      const { rows } = await db.query<{ suprimido: boolean }>("select core.esta_suprimido_en_organizacion($1::uuid, $2, $3) as suprimido;", [organizationId, tipo, hash]);
      return rows[0]?.suprimido === true;
    },
    isRecoverable: esSupresionNoMigrada,
    fallback: async () => {
      // Sin la migracion 0112 no hay lista por organizacion: nadie esta suprimido en ella (la global ya se consulto).
      listaOrganizacionAusenteHasta = Date.now() + REINTENTO_LISTA_ORGANIZACION_MS;
      avisarSupresionNoMigrada("esta_suprimido_en_organizacion");
      return false;
    },
  });
}

export function crearGuardSupresion(db: TenantDbSession): GuardSupresion {
  return async (tipo, valor, organizationId) => {
    const hash = hashearContacto(tipo, valor);
    // Un destino que no se puede interpretar como telefono/correo no se puede comparar contra la lista:
    // sigue el camino anterior (el proveedor lo rechazara como invalido). No es un fallo de lectura.
    if (hash === null) return false;
    const global = await runWithSavepointFallback<boolean>({
      session: db,
      primary: async () => {
        const { rows } = await db.query<{ suprimido: boolean }>("select core.esta_suprimido($1, $2) as suprimido;", [tipo, hash]);
        return rows[0]?.suprimido === true;
      },
      isRecoverable: esSupresionNoMigrada,
      fallback: async () => {
        avisarSupresionNoMigrada("esta_suprimido");
        return false;
      },
    });
    if (global || !organizationId) return global;
    return estaSuprimidoEnOrganizacion(db, organizationId, tipo, hash);
  };
}

export type ResultadoRegistro = "registrada" | "ya_existia" | "no_migrada" | "valor_invalido";

/** Registra una supresion (idempotente). `no_migrada` = la base aun no tiene la migracion 0043. */
export async function registrarSupresion(
  db: TenantDbSession,
  input: { readonly tipo: TipoContacto; readonly valor: string; readonly motivo: MotivoSupresion; readonly origen: string; readonly organizationId?: string | null },
): Promise<ResultadoRegistro> {
  const hash = hashearContacto(input.tipo, input.valor);
  if (hash === null) return "valor_invalido";
  return runWithSavepointFallback<ResultadoRegistro>({
    session: db,
    primary: async () => {
      const { rows } = await db.query<{ nueva: boolean }>("select core.registrar_supresion($1, $2, $3, $4, $5) as nueva;", [input.tipo, hash, input.motivo, input.origen, input.organizationId ?? null]);
      return rows[0]?.nueva === true ? "registrada" : "ya_existia";
    },
    isRecoverable: esSupresionNoMigrada,
    fallback: async () => {
      avisarSupresionNoMigrada("registrar_supresion");
      return "no_migrada";
    },
  });
}

/**
 * Registra una baja voluntaria en la lista de UNA organizacion (migracion 0112), sin tocar la lista de plataforma. La usa el webhook cuando el
 * evento viene firmado por la app propia de esa organizacion. `no_migrada` = la base aun no tiene la 0112 (no se escribe en ninguna lista).
 */
export async function registrarSupresionDeOrganizacion(
  db: TenantDbSession,
  input: { readonly organizationId: string; readonly tipo: TipoContacto; readonly valor: string; readonly origen: string },
): Promise<ResultadoRegistro> {
  const hash = hashearContacto(input.tipo, input.valor);
  if (hash === null) return "valor_invalido";
  return runWithSavepointFallback<ResultadoRegistro>({
    session: db,
    primary: async () => {
      const { rows } = await db.query<{ nueva: boolean }>("select core.registrar_supresion_organizacion($1::uuid, $2, $3, $4) as nueva;", [input.organizationId, input.tipo, hash, input.origen]);
      return rows[0]?.nueva === true ? "registrada" : "ya_existia";
    },
    isRecoverable: esSupresionNoMigrada,
    fallback: async () => {
      avisarSupresionNoMigrada("registrar_supresion_organizacion");
      return "no_migrada";
    },
  });
}

/** ALTA en la lista de UNA organizacion (migracion 0112): quita la baja voluntaria del contacto en esa organizacion. Nunca toca la lista de plataforma. */
export async function reactivarSupresionDeOrganizacion(
  db: TenantDbSession,
  input: { readonly organizationId: string; readonly tipo: TipoContacto; readonly valor: string },
): Promise<ResultadoReactivacion> {
  const hash = hashearContacto(input.tipo, input.valor);
  if (hash === null) return "valor_invalido";
  return runWithSavepointFallback<ResultadoReactivacion>({
    session: db,
    primary: async () => {
      const { rows } = await db.query<{ quitada: boolean }>("select core.reactivar_supresion_organizacion($1::uuid, $2, $3) as quitada;", [input.organizationId, input.tipo, hash]);
      return rows[0]?.quitada === true ? "reactivada" : "sin_baja";
    },
    isRecoverable: esSupresionNoMigrada,
    fallback: async () => {
      avisarSupresionNoMigrada("reactivar_supresion_organizacion");
      return "no_migrada";
    },
  });
}

export type ResultadoReactivacion = "reactivada" | "sin_baja" | "no_migrada" | "valor_invalido";

/** ALTA (PL-32): quita SOLO la baja voluntaria (motivo `baja`) del contacto; quejas, rebotes, ARCO y "no contactar" no se revierten
 *  por mensaje. `no_migrada` = la base aun no tiene la migracion 0050 (la ALTA cae al camino anterior: el texto sigue al agente). */
export async function reactivarSupresionBaja(db: TenantDbSession, input: { readonly tipo: TipoContacto; readonly valor: string }): Promise<ResultadoReactivacion> {
  const hash = hashearContacto(input.tipo, input.valor);
  if (hash === null) return "valor_invalido";
  return runWithSavepointFallback<ResultadoReactivacion>({
    session: db,
    primary: async () => {
      const { rows } = await db.query<{ quitada: boolean }>("select core.reactivar_supresion_baja($1, $2) as quitada;", [input.tipo, hash]);
      return rows[0]?.quitada === true ? "reactivada" : "sin_baja";
    },
    isRecoverable: esSupresionNoMigrada,
    fallback: async () => {
      avisarSupresionNoMigrada("reactivar_supresion_baja");
      return "no_migrada";
    },
  });
}

/** Guard de correo para `dispatchPendingEmailJobs` de las 6 verticales (`true` = NO contactar). */
export function crearGuardCorreo(db: TenantDbSession): (correo: string) => Promise<boolean> {
  const guard = crearGuardSupresion(db);
  return (correo) => guard("correo", correo);
}

/** Guard de telefono para `WhatsAppOutboundDispatcher.dispatchPending` (`true` = NO contactar). */
export function crearGuardTelefono(db: TenantDbSession): (telefono: string, organizationId?: string | null) => Promise<boolean> {
  const guard = crearGuardSupresion(db);
  return (telefono, organizationId) => guard("telefono", telefono, organizationId);
}
