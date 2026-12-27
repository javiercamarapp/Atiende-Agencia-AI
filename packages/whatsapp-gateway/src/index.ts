export { WhatsAppConfigError, WhatsAppInvalidPayloadError, WhatsAppSendError } from "./errors.ts";
export type { EnviadoComo, OutboundButton, OutboundDocument, OutboundTemplate, OutboundWhatsAppMessagePayload, WhatsAppGraphClient, WhatsAppSendResult } from "./types.ts";
export { DOCUMENT_FILENAME_PATTERN, DOCUMENT_URL_MAX_LENGTH, esUrlHttpsPublica, MAX_TEMPLATE_PARAMS, MAX_TEMPLATE_PARAM_LENGTH, TEMPLATE_LANGUAGE_PATTERN, TEMPLATE_NAME_PATTERN } from "./types.ts";
export type { MensajeEnviadoDetalle, MessagingOutboxItem, MessagingOutboxPort } from "./outbox-port.ts";
export {
  computeBackoffSeconds,
  CUOTA_ERROR_CLASS,
  DEFAULT_BATCH_LIMIT,
  DEFAULT_LEASE_SECONDS,
  DEFAULT_MAX_ATTEMPTS,
  SUPPRESSED_ERROR_CLASS,
  WhatsAppOutboundDispatcher,
} from "./dispatcher.ts";
export type { CatalogoPlantillas, ContextoMedicion, DispatchItemOutcome, DispatchItemResult, DispatchPendingOptions, DispatchSummary, MedidorMensajes, SuppressionGuard, WhatsAppOutboundDispatcherOptions } from "./dispatcher.ts";
export { DEFAULT_GRAPH_API_VERSION, ENVIO_META_TIMEOUT_MS, MAX_BUTTON_ID_LENGTH, MAX_BUTTON_TITLE_LENGTH, MAX_INTERACTIVE_BUTTONS, MAX_TEXT_BODY_LENGTH, MetaGraphWhatsAppClient, MOTIVO_ENVIO_INCIERTO } from "./providers/meta-graph-client.ts";
export type { MetaGraphWhatsAppClientOptions } from "./providers/meta-graph-client.ts";
export { FakeWhatsAppGraphClient } from "./providers/fake-graph-client.ts";
export { WhatsAppGraphClientPorNumero } from "./providers/cliente-por-numero.ts";
export type { ResolutorTokenPorNumero, WhatsAppGraphClientPorNumeroOptions } from "./providers/cliente-por-numero.ts";
export type { FakeWhatsAppGraphClientOptions } from "./providers/fake-graph-client.ts";
export { detectarOptOut, normalizarTextoOptOut } from "./opt-out.ts";
export type { IntencionOptOut, OpcionesDeteccionOptOut } from "./opt-out.ts";
export { DEFAULT_ALLOWED_AUDIO_MIMES, DEFAULT_MEDIA_MAX_BYTES, DEFAULT_MEDIA_TIMEOUT_MS, MetaGraphMediaDownloader, WhatsAppMediaError, normalizeMimeType, oggOpusDurationSeconds } from "./media.ts";
export type { DownloadedMedia, MediaDownloadLimits, MediaDownloader, MetaMediaDownloaderOptions, WhatsAppMediaErrorCode } from "./media.ts";
export { ESTADOS_ENTREGA, avanzarEstadoEntrega, extractMetaStatuses, motivoFalloEntrega } from "./statuses.ts";
export type { EstadoEntrega, MetaDeliveryStatus, MotivoFalloEntrega } from "./statuses.ts";
export {
  CAMPOS_NUMERO,
  CAMPOS_PLANTILLA,
  CAMPOS_WABA,
  DEFAULT_GRAPH_READER_API_VERSION,
  GRAPH_API_VERSION_PATTERN,
  MetaGraphReadError,
  MetaGraphReaderConfigError,
  MetaGraphWhatsAppReader,
  esVersionGraphValida,
  redactarSecretos,
} from "./providers/meta-graph-reader.ts";
export { MetaTemplateClient, MetaTemplateError } from "./providers/meta-template-client.ts";
export type { AltaPlantilla, MetaTemplateClientOptions, TipoErrorPlantilla } from "./providers/meta-template-client.ts";
export { extractMetaDisconnectedWabas, extractMetaTemplateUpdates, motivoPlantillaMeta } from "./template-status.ts";
export type { CambioPlantillaMeta } from "./template-status.ts";
export { EmbeddedSignupError, MetaEmbeddedSignupClient } from "./providers/meta-embedded-signup.ts";
export type { ConexionEmbeddedSignup, MetaEmbeddedSignupClientOptions, NumeroWaba, PasoEmbeddedSignup } from "./providers/meta-embedded-signup.ts";
export type { MetaAppSuscrita, MetaGraphReadErrorInfo, MetaGraphWhatsAppReaderOptions, MetaNumero, MetaPlantilla, MetaWaba } from "./providers/meta-graph-reader.ts";
