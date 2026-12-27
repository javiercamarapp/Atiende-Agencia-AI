// Webhooks de la cuenta de WhatsApp (no de un numero): cambio de estado de una plantilla y desconexion de la cuenta. Lectura defensiva y pura; la firma ya se
// verifico antes. Formas segun la documentacion de Meta (26-dic-2026): webhooks/reference/message_template_status_update y webhooks/reference/account_update.

export interface CambioPlantillaMeta {
  readonly wabaId: string;
  readonly nombre: string;
  /** Idioma normalizado con guion bajo: el webhook manda `es-MX` donde la API usa `es_MX`. */
  readonly idioma: string;
  /** Estado con el nombre que usa la API de plantillas (`APPROVED`, `REJECTED`, `PAUSED`...). */
  readonly estado: string;
  /** Codigo de Meta (`INVALID_FORMAT`...), o `null`. */
  readonly motivo: string | null;
}

/** Eventos que cambian si la plantilla se puede usar. FLAGGED, LOCKED y UNLOCKED son avisos: sigue como estaba. */
const ESTADO_POR_EVENTO: Readonly<Record<string, string>> = {
  APPROVED: "APPROVED",
  REINSTATED: "APPROVED",
  PENDING: "PENDING",
  IN_APPEAL: "IN_APPEAL",
  // Vuelve al estado que tenia, que el webhook no dice: queda pendiente y la tarea programada lo lee.
  UNARCHIVED: "PENDING",
  REJECTED: "REJECTED",
  PAUSED: "PAUSED",
  DISABLED: "DISABLED",
  ARCHIVED: "ARCHIVED",
  DELETED: "DELETED",
  PENDING_DELETION: "PENDING_DELETION",
  LIMIT_EXCEEDED: "LIMIT_EXCEEDED",
};

const WABA_RE = /^\d{5,32}$/;

function* cambios(payload: unknown): Generator<{ readonly entryId: string; readonly field: unknown; readonly value: Record<string, unknown> }> {
  const entries = (payload as { entry?: unknown } | null)?.entry;
  if (!Array.isArray(entries)) return;
  for (const entry of entries as ReadonlyArray<{ id?: unknown; changes?: unknown } | null>) {
    if (!Array.isArray(entry?.changes)) continue;
    const entryId = typeof entry.id === "string" ? entry.id : typeof entry.id === "number" ? String(entry.id) : "";
    for (const change of entry.changes as ReadonlyArray<{ field?: unknown; value?: unknown } | null>) {
      if (change?.value && typeof change.value === "object") yield { entryId, field: change.field, value: change.value as Record<string, unknown> };
    }
  }
}

/** Motivo como codigo corto (`INVALID_FORMAT`); `NONE` y cualquier texto libre valen `null`. */
export function motivoPlantillaMeta(raw: unknown): string | null {
  return typeof raw === "string" && raw !== "NONE" && /^[A-Z0-9_]{1,60}$/.test(raw) ? raw : null;
}

export function extractMetaTemplateUpdates(payload: unknown): CambioPlantillaMeta[] {
  const salida: CambioPlantillaMeta[] = [];
  for (const { entryId, field, value } of cambios(payload)) {
    if (field !== "message_template_status_update" || !WABA_RE.test(entryId)) continue;
    const { event, message_template_name: nombre, message_template_language: idioma } = value;
    if (typeof event !== "string" || !Object.hasOwn(ESTADO_POR_EVENTO, event) || typeof nombre !== "string" || typeof idioma !== "string") continue;
    salida.push({ wabaId: entryId, nombre, idioma: idioma.replace("-", "_"), estado: ESTADO_POR_EVENTO[event]!, motivo: motivoPlantillaMeta(value.reason) });
  }
  return salida;
}

/** WABA que el negocio (o Meta) desconecto de la plataforma: `PARTNER_REMOVED` (la WABA viene en `waba_info`) y `ACCOUNT_OFFBOARDED` (viene en `entry.id`). */
export function extractMetaDisconnectedWabas(payload: unknown): string[] {
  const salida = new Set<string>();
  for (const { entryId, field, value } of cambios(payload)) {
    if (field !== "account_update") continue;
    const deInfo = (value.waba_info as { waba_id?: unknown } | undefined)?.waba_id;
    const waba = value.event === "PARTNER_REMOVED" ? (typeof deInfo === "number" ? String(deInfo) : deInfo) : value.event === "ACCOUNT_OFFBOARDED" ? entryId : null;
    if (typeof waba === "string" && WABA_RE.test(waba)) salida.add(waba);
  }
  return [...salida];
}
