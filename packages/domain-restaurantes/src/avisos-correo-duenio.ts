// Salida por CORREO, para owner/admin, de los avisos de la campana que no pueden esperar a que alguien abra el panel. No es un segundo
// productor: `emitirNotificacionConCorreo` llama a `emitirNotificacion` (catalogo, dedupe, preferencias y destinatarios en la base) y, SOLO si
// esa llamada creo notificaciones nuevas, encola el correo en el outbox existente (reintentos, idempotencia y lista de supresion incluidos).
//
// Destinatarios y preferencias: `core.correo_destinatarios` (packages/db, 0114, solo sistema) devuelve a cada owner/admin con acceso a la
// sucursal que NO apago ni el tipo del evento ni el canal de correo (ver avisos-correo-preferencias.ts). Base sin la 0114: no sale ningun
// correo (sin ella no se puede respetar la preferencia); la campana sigue igual.
//
// Volumen: a lo mas UN correo por tipo, destinatario y ventana (la llave del outbox lleva la ventana) y, sumando todos los tipos, un tope por
// persona y hora del que solo se libran los avisos criticos. Demo y archivadas no reciben correo.
//
// Todo va en un SAVEPOINT y NUNCA lanza: un fallo aqui no toca la notificacion ni el flujo que la emitio.
import { createHash } from "node:crypto";
import type { TenantDbSession } from "@atiende/core-tenancy";
import { emitirNotificacion, eventoPorId, isMigrationPendingError, runWithSavepointFallback } from "@atiende/db";
import type { EmitirNotificacionInput, ResultadoEmision } from "@atiende/db";
import { CANALES_CORREO } from "./avisos-correo-preferencias.ts";
import { correoAvisoDuenio, correoResumenDia } from "./emails/aviso-duenio.ts";
import type { ResumenDiaSucursal } from "./emails/aviso-duenio.ts";

interface SalidaPorCorreo {
  /** Un correo por tipo y destinatario cada tantas horas. */
  readonly ventanaHoras: number;
  readonly boton: string;
}

/** Eventos de la campana que tambien salen por correo a owner/admin (aunque el evento de la campana llegue ademas al personal). */
export const EVENTOS_CON_CORREO: Readonly<Record<string, SalidaPorCorreo>> = {
  "restaurantes.handoff.sin_tomar": { ventanaHoras: 1, boton: "Atender la conversación" },
  "restaurantes.aprobacion.vencida": { ventanaHoras: 1, boton: "Revisar la aprobación" },
  "restaurantes.pedido.agregado_sin_respuesta": { ventanaHoras: 1, boton: "Revisar el pedido" },
  "restaurantes.whatsapp.entregas_fallidas_varias": { ventanaHoras: 6, boton: "Revisar las entregas" },
  "restaurantes.agente.sin_respuesta": { ventanaHoras: 6, boton: "Revisar el agente" },
  "restaurantes.whatsapp.token_invalido": { ventanaHoras: 24, boton: "Revisar WhatsApp" },
  "restaurantes.proveedor.falla": { ventanaHoras: 24, boton: "Revisar el agente" },
  "restaurantes.whatsapp.gasto_corte": { ventanaHoras: 24, boton: "Revisar el gasto" },
  "restaurantes.voz.tope_mensual_alcanzado": { ventanaHoras: 24, boton: "Revisar el gasto de voz" },
  "restaurantes.plan.mensajes_80": { ventanaHoras: 24, boton: "Ver Plan y uso" },
  "restaurantes.plan.mensajes_excedido": { ventanaHoras: 24, boton: "Ver Plan y uso" },
};

/** Tope de correos de aviso por persona y hora, sumando tipos y organizaciones. Los criticos salen siempre, pero cuentan. */
export const TOPE_CORREOS_POR_HORA = 4;

const huella = (correo: string): string => createHash("sha256").update(correo.toLowerCase()).digest("hex").slice(0, 16);

export interface DestinatarioCorreo {
  readonly correo: string;
  readonly ultimaHora: number;
}

/** Personas a las que SI se les puede escribir. `null` = base sin la 0114. Exige sesion de sistema; en su propio SAVEPOINT. */
export async function destinatariosDeCorreo(
  session: TenantDbSession,
  input: { readonly organizationId: string; readonly tipos: readonly string[]; readonly propertyId?: string | null; readonly roles?: readonly string[] },
): Promise<readonly DestinatarioCorreo[] | null> {
  return runWithSavepointFallback<readonly DestinatarioCorreo[] | null>({
    session,
    savepointName: "sp_correo_destinatarios",
    primary: async () => {
      const { rows } = await session.query<{ email: string; correos_ultima_hora: number | string }>(
        `select email, correos_ultima_hora from core.correo_destinatarios($1::uuid, $2::text[], $3::uuid, $4::text[]);`,
        [input.organizationId, [...input.tipos], input.propertyId ?? null, input.roles ? [...input.roles] : null],
      );
      return rows.map((r) => ({ correo: r.email, ultimaHora: Number(r.correos_ultima_hora) }));
    },
    isRecoverable: (err) => isMigrationPendingError(err),
    fallback: async () => null,
  });
}

async function organizacionDe(session: TenantDbSession, organizationId: string): Promise<{ readonly slug: string; readonly name: string } | null> {
  const { rows } = await session.query<{ slug: string; name: string }>(`select slug, name from core.organization where id = $1::uuid;`, [organizationId]);
  return rows[0] ?? null;
}

async function encolar(session: TenantDbSession, organizationId: string, evento: string, llave: string, to: string, correo: { readonly asunto: string; readonly html: string; readonly texto: string }): Promise<void> {
  await session.query(`select restaurantes.enqueue_messaging_outbox($1, $2, $3, $4, $5::jsonb);`, [
    organizationId,
    "email",
    evento,
    `${llave}:${huella(to)}`,
    JSON.stringify({ to, subject: correo.asunto, html: correo.html, text: correo.texto }),
  ]);
}

/** Corre en un SAVEPOINT y nunca lanza; devuelve cuantos correos encolo. */
async function sinRomper(session: TenantDbSession, trabajo: () => Promise<number>): Promise<number> {
  try {
    return await runWithSavepointFallback<number>({
      session,
      savepointName: "sp_correo_duenio",
      primary: trabajo,
      isRecoverable: () => true,
      fallback: async (err) => {
        // Sin PII: solo SQLSTATE y clase del error.
        console.error("avisos-correo-duenio: no se pudo encolar el correo:", (err as { code?: unknown })?.code ?? null, err instanceof Error ? err.name : typeof err);
        return 0;
      },
    });
  } catch {
    return 0;
  }
}

const rellenar = (plantilla: string, parametros: Readonly<Record<string, string | number>>): string => plantilla.replace(/\{(\w+)\}/g, (_m, n: string) => String(parametros[n] ?? ""));

/** Con `avisos_correo_escalera` el aviso de esa conversacion ya sale por correo (barrerAvisosPorCorreo): no se manda otro por la misma espera. */
async function yaSalePorLaEscalera(session: TenantDbSession, organizationId: string, input: EmitirNotificacionInput): Promise<boolean> {
  if (input.evento !== "restaurantes.handoff.sin_tomar" || !input.entidadId) return false;
  const { rows } = await session.query<{ cubierto: boolean }>(`select core.correo_handoff_ya_escalado($1::uuid, $2::uuid) as cubierto;`, [organizationId, input.entidadId]);
  return rows[0]?.cubierto === true;
}

/** `emitirNotificacion` + correo a owner/admin si el evento esta en `EVENTOS_CON_CORREO`. Mismo contrato y mismo resultado que el productor. */
export async function emitirNotificacionConCorreo(session: TenantDbSession, input: EmitirNotificacionInput, ahora: Date = new Date()): Promise<ResultadoEmision> {
  const r = await emitirNotificacion(session, input);
  const salida = EVENTOS_CON_CORREO[input.evento];
  const evento = eventoPorId(input.evento);
  const organizationId = input.organizationId;
  if (r.estado !== "emitida" || !salida || !evento || organizationId === null) return r;

  await sinRomper(session, async () => {
    const critico = (input.severidad ?? evento.severidad) === "critica";
    const personas = (await destinatariosDeCorreo(session, { organizationId, tipos: [input.evento, CANALES_CORREO.avisos], propertyId: input.propertyId })) ?? [];
    const destinatarios = personas.filter((p) => critico || p.ultimaHora < TOPE_CORREOS_POR_HORA);
    if (destinatarios.length === 0 || (await yaSalePorLaEscalera(session, organizationId, input))) return 0;
    const org = await organizacionDe(session, organizationId);
    if (!org) return 0;
    const parametros = input.parametros ?? {};
    const correo = correoAvisoDuenio({
      organizacion: org.name,
      titulo: rellenar(evento.titulo, parametros),
      cuerpo: evento.cuerpo === null ? null : rellenar(evento.cuerpo, parametros),
      critico,
      ruta: evento.enlace.replaceAll("{orgSlug}", encodeURIComponent(org.slug)).replaceAll("{entidadId}", encodeURIComponent(input.entidadId ?? "")),
      boton: salida.boton,
    });
    const ventana = Math.floor(ahora.getTime() / (salida.ventanaHoras * 3_600_000));
    for (const d of destinatarios) await encolar(session, organizationId, "aviso.duenio", `aviso-duenio:${input.evento}:${ventana}`, d.correo, correo);
    return destinatarios.length;
  });
  return r;
}

/** Cierre de una sucursal recien creado. */
export interface CierreParaCorreo {
  readonly propertyId: string;
  readonly fecha: string;
  readonly pedidos: number;
  readonly ventasCentavos: number;
  readonly cancelados: number;
}

/**
 * El resumen del dia que cerro: UN correo por persona con las sucursales a las que tiene acceso (la campana avisa por sucursal; el correo las
 * junta). Exige sesion de sistema. Idempotente por fecha y destinatario.
 */
export async function encolarResumenDelDia(session: TenantDbSession, organizationId: string, cierres: readonly CierreParaCorreo[]): Promise<number> {
  const fecha = cierres.map((c) => c.fecha).sort().at(-1);
  if (!fecha) return 0;
  return sinRomper(session, async () => {
    const delDia = cierres.filter((c) => c.fecha === fecha);
    const porPersona = new Map<string, CierreParaCorreo[]>();
    for (const c of delDia) {
      const personas = await destinatariosDeCorreo(session, { organizationId, tipos: ["restaurantes.cierre.dia_listo", CANALES_CORREO.resumen], propertyId: c.propertyId });
      if (personas === null) return 0;
      for (const p of personas) if (p.ultimaHora < TOPE_CORREOS_POR_HORA) porPersona.set(p.correo, [...(porPersona.get(p.correo) ?? []), c]);
    }
    const org = porPersona.size > 0 ? await organizacionDe(session, organizationId) : null;
    if (!org) return 0;
    const { rows } = await session.query<{ id: string; name: string }>(`select id, name from core.property where organization_id = $1::uuid and id = any($2::uuid[]);`, [organizationId, delDia.map((c) => c.propertyId)]);
    const nombres = new Map(rows.map((p) => [p.id, p.name]));
    for (const [to, suyos] of porPersona) {
      const sucursales: ResumenDiaSucursal[] = suyos
        .map((c) => ({ nombre: nombres.get(c.propertyId) ?? "Sucursal", pedidos: c.pedidos, ventasCentavos: c.ventasCentavos, cancelados: c.cancelados }))
        .sort((a, b) => b.ventasCentavos - a.ventasCentavos);
      await encolar(session, organizationId, "resumen.dia", `resumen-dia:${fecha}`, to, correoResumenDia({ organizacion: org.name, slug: org.slug, fecha, sucursales }));
    }
    return porPersona.size;
  });
}
