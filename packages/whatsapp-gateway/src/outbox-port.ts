// MessagingOutboxPort — el puerto genérico que cada vertical implementa para que `WhatsAppOutboundDispatcher` (dispatcher.ts)
// pueda drenar su tabla `messaging_outbox` sin conocer el
// schema/SQL concreto.
//
// Cada dominio es dueño de su propio schema y de su propia tabla de outbox, así que el
// punto de unificación es este puerto TS, no una tabla compartida entre schemas de
// Postgres (eso violaría el aislamiento por vertical).
import type { EnviadoComo } from "./types.ts";

export interface MessagingOutboxItem {
  readonly id: string;
  /** Cuántas veces YA se intentó entregar este mensaje antes de este intento
   *  (0 la primera vez que se reclama). */
  readonly attempts: number;
  /** Payload jsonb tal cual se encoló — el dispatcher lo valida (ver
   *  `dispatcher.ts::isValidWhatsAppPayload`) antes de tocar la red; un payload
   *  con forma inválida se marca `dead` de inmediato, nunca se reintenta a ciegas. */
  readonly payload: unknown;
  /** Organizacion duena del mensaje, cuando la vertical la conoce (PL-16: medidor mensual de mensajes por plan). Sin ella el
   *  dispatcher envia sin medir, igual que antes. */
  readonly organizationId?: string;
}

/** Lo que Graph API devolvio al aceptar el envio. Un puerto que no guarda el wamid lo ignora. */
export interface MensajeEnviadoDetalle {
  /** wamid (`messages[0].id`): llave de los `statuses` del webhook. */
  readonly providerMessageId: string;
  readonly enviadoComo?: EnviadoComo;
}

export interface MessagingOutboxPort {
  /** Nombre corto de la vertical (`"restaurantes"`) — solo
   *  para logging/reporte agregado, el dispatcher no ramifica lógica por esto. */
  readonly label: string;

  /**
   * Reclama hasta `limit` mensajes pendientes de envío (`status = 'pending'` con
   * `next_attempt_at <= now()`, o `status = 'processing'` cuyo lease ya expiró —
   * mismo idioma de "claim con lease reclamable" que
   * `claim_whatsapp_message`/`whatsapp_conversation_leases` ; ver migrations/004). Atómico: dos corridas
   * concurrentes del job nunca reclaman el mismo mensaje dos veces.
   */
  claimBatch(limit: number, leaseSeconds: number): Promise<readonly MessagingOutboxItem[]>;

  /** Envío confirmado — `status = 'sent'`. Un mensaje en este estado nunca vuelve a
   *  ser elegible para `claimBatch`, sea cual sea el número de corridas futuras del
   *  job (la garantía de idempotencia central de este paquete). */
  markSent(id: string, detalle?: MensajeEnviadoDetalle): Promise<void>;

  /** Falla reintentable, todavía dentro del tope de intentos — vuelve a
   *  `status = 'pending'` con `attempts = attempts` (el valor YA incrementado por
   *  el dispatcher, nunca relativo) y `next_attempt_at` en el futuro (backoff
   *  calculado por el dispatcher, ver `computeBackoffSeconds`). */
  markRetry(id: string, attempts: number, errorClass: string, nextAttemptAtIso: string): Promise<void>;

  /** Falla PERMANENTE — tope de intentos agotado, o un error no reintentable
   *  (payload inválido, error 4xx de negocio de Graph API). `status = 'dead'`: se
   *  queda ahí para inspección manual, nunca se reintenta solo, nunca bloquea el
   *  resto del batch. */
  markDead(id: string, attempts: number, errorClass: string): Promise<void>;
}
