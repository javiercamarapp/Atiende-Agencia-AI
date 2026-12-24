// Jerarquía de errores del gateway de WhatsApp saliente — mismo patrón exacto que
// packages/agent-core/src/gateway/errors.ts (GatewayError con flag `retryable`):
// quien atrapa un error de esta jerarquía nunca tiene que adivinar si vale la pena
// reintentar, la clase lo dice. (El mismo patrón existía en
// packages/voice-gateway/src/errors.ts -- VoiceProviderError -- paquete retirado del
// árbol por falta de consumidor real, ver docs/CREDENCIALES.md §"Voz".)

/** Diagnostico estructurado de una falla del PROVEEDOR (red o respuesta de Graph API). Sin texto libre ni datos del mensaje. */
export interface WhatsAppProviderFailureInfo {
  /** `true` = la falla vino de Meta o de la red hacia Meta (no de la configuracion ni del payload encolado). */
  readonly proveedor: boolean;
  readonly httpStatus?: number;
  /** `error.code` del cuerpo de Graph API (190 = token invalido o vencido). */
  readonly graphCode?: number;
  /** `true` = no se sabe si Meta acepto el mensaje (tope de tiempo agotado): no se reintenta solo, podria duplicarse. */
  readonly incierto?: boolean;
}

export class WhatsAppSendError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean = true,
    readonly info?: WhatsAppProviderFailureInfo,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

/** Falla de CONFIGURACIÓN (falta accessToken, phone_number_id inválido de origen,
 *  etc.) — nunca reintentable: reintentar sin arreglar la configuración solo repite
 *  el mismo error. Mismo criterio que VoiceProviderConfigError. */
export class WhatsAppConfigError extends WhatsAppSendError {
  constructor(message: string) {
    super(message, false);
  }
}

/** El payload encolado en `messaging_outbox` no tiene la forma mínima que este
 *  dispatcher necesita (`to`/`phone_number_id`/`body`) — error de NEGOCIO del
 *  encolador, no de la red: reintentar no lo arregla, se marca `dead` de inmediato. */
export class WhatsAppInvalidPayloadError extends WhatsAppSendError {
  constructor(message: string) {
    super(message, false);
  }
}
