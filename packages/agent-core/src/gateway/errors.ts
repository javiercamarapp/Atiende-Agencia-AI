// Jerarquía de errores del gateway. Cada uno declara si es reintentable
// dentro de la escalera de fallback (429/5xx y errores de red son
// reintentables, 4xx de negocio no lo son).

export class GatewayError extends Error {
  constructor(message: string, readonly retryable: boolean = false) {
    super(message);
    this.name = new.target.name;
  }
}

/**
 * El LLAMADOR cancelo la llamada a proposito (p. ej. el hedging abortó la pata que perdió la carrera porque la otra ya contestó). Se pasa como `reason` de
 * `AbortController.abort(...)`: el gateway reconoce la cancelacion y NO la cuenta como falla del proveedor en el circuit breaker (el proveedor no fallo: se le
 * cancelo). Un tope de tiempo del llamador SI sigue contando (es evidencia de que el modelo no contesta).
 */
export class LlmCallCancelledError extends Error {
  constructor() {
    super('llamada al LLM cancelada por el llamador');
    this.name = 'LlmCallCancelledError';
  }
}

/** True si la senal esta abortada con `LlmCallCancelledError` como motivo. */
export function esCancelacionDelLlamador(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true && (signal.reason as { name?: unknown } | null | undefined)?.name === 'LlmCallCancelledError';
}

/** La llamada termino sin una respuesta legible del proveedor (tiempo, aborto o cuerpo cortado): pudo generar tokens que nadie alcanzo a ver. */
export function quedoSinRespuesta(err: unknown, signal: AbortSignal | undefined): boolean {
  if (signal?.aborted === true) return true;
  const e = err as { name?: unknown; pudoCobrarse?: unknown } | null | undefined;
  return e?.pudoCobrarse === true || e?.name === 'TimeoutError' || e?.name === 'AbortError';
}

/** El fallo es de ESTA peticion y no del modelo: el proveedor rechazo su contenido (400, 413, 422) o se acabo el tiempo leyendo el archivo o audio que trae. */
export function esFallaDeEstaPeticion(err: unknown, request: { readonly signal?: AbortSignal; readonly messages: readonly { readonly role: string }[] }): boolean {
  const status = (err as { status?: unknown } | null | undefined)?.status;
  if (status === 400 || status === 413 || status === 422) return true;
  const conAdjunto = request.messages.some((m) => {
    const u = m as { audio?: unknown; archivos?: { length: number } };
    return u.audio !== undefined || (u.archivos?.length ?? 0) > 0;
  });
  return conAdjunto && quedoSinRespuesta(err, request.signal);
}

/** El circuit breaker de este proveedor está OPEN: no se intenta la llamada,
 *  se salta directo al siguiente proveedor de la escalera (o se rechaza si
 *  no hay más). Puerto de `CircuitOpenError` en
 *  atiende.ai/src/lib/llm/circuit-breaker.ts. */
export class CircuitOpenError extends GatewayError {
  constructor(readonly providerId: string, readonly retryAfterSeconds: number) {
    super(`circuit breaker de "${providerId}" está OPEN — reintente en ${retryAfterSeconds}s`, true);
  }
}

/** Puerto de `LlmBudgetExceededError` en proyecto-origen/src/lib/llm/budget.ts. */
export class GatewayBudgetExceededError extends GatewayError {
  constructor(
    readonly scope: 'run' | 'tenant' | 'lane',
    readonly requestedUsd: number,
    readonly limitUsd: number,
  ) {
    super(
      scope === 'run'
        ? `presupuesto de la corrida agotado: se requieren $${requestedUsd.toFixed(6)} y el límite por corrida es $${limitUsd.toFixed(6)}`
        : scope === 'tenant'
          ? `presupuesto diario del tenant agotado: se requieren $${requestedUsd.toFixed(6)} y el techo diario es $${limitUsd.toFixed(6)}`
          : `presupuesto del carril agotado (la reserva restante es de "interactive"): se requieren $${requestedUsd.toFixed(6)} y la parte de este carril es $${limitUsd.toFixed(6)}`,
      false,
    );
  }
}

/**
 * Atraviesa la cadena de `cause` para reconocer un tope de presupuesto
 * aunque venga envuelto en otro error (p.ej. `AllProvidersFailedError`).
 * Mismo motivo que `esErrorDePresupuesto` en proyecto-origen/budget.ts (auditoría 24,
 * TC-N1): un `instanceof` desnudo se pierde en cuanto el error viaja
 * envuelto.
 */
export function isBudgetExceededError(err: unknown): err is GatewayBudgetExceededError {
  let cur: unknown = err;
  for (let depth = 0; depth < 6 && cur && typeof cur === 'object'; depth++) {
    if (cur instanceof GatewayBudgetExceededError) return true;
    if ((cur as { name?: unknown }).name === 'GatewayBudgetExceededError') return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Tope MENSUAL, persistente entre instancias (`org-monthly-budget.ts`) —
 * DISTINTO de `GatewayBudgetExceededError` (ese es el tope diario/de-corrida,
 * en memoria de proceso, defensa en profundidad por-instancia, ver
 * `budget.ts`). Este es el control de gasto REAL que el back office de
 * plataforma (control de gasto de API de LLM) expone y edita — se lanza ANTES
 * de llamar al proveedor, nunca después, mismo criterio "reserva-antes-de-
 * gastar" que el resto del gateway.
 *
 * `scope: 'organization'` — la organización (tenant) agotó su tope mensual
 * configurable. `scope: 'platform'` — se agotó el tope global de plataforma
 * (protege el gasto TOTAL entre todas las organizaciones, independiente de
 * que cada una individualmente esté por debajo de su propio tope).
 * `scope: 'copilot'` — la organización agotó el SUBTOPE del Copiloto
 * ("Chatea con tus datos", 30 % de su tope mensual); el resto del tope
 * sigue disponible para los demás roles.
 */
export class MonthlyBudgetExceededError extends GatewayError {
  constructor(
    readonly scope: 'organization' | 'platform' | 'copilot',
    readonly organizationId: string,
    readonly requestedMicroUsd: number,
    readonly limitMicroUsd: number,
  ) {
    super(
      scope === 'organization'
        ? `tope mensual de la organización "${organizationId}" agotado: se requieren ${requestedMicroUsd} micro-USD y el tope configurado es ${limitMicroUsd} micro-USD`
        : scope === 'copilot'
          ? `subtope mensual del Copiloto de la organización "${organizationId}" agotado: se requieren ${requestedMicroUsd} micro-USD y el subtope es ${limitMicroUsd} micro-USD`
          : `tope mensual GLOBAL de la plataforma agotado (organización "${organizationId}" fue la que lo tocó): se requieren ${requestedMicroUsd} micro-USD y el tope de plataforma es ${limitMicroUsd} micro-USD`,
      false,
    );
  }
}

/** Mismo motivo/mismo patrón que `isBudgetExceededError` — reconoce el tope
 *  mensual aunque viaje envuelto en otro error. */
export function isMonthlyBudgetExceededError(err: unknown): err is MonthlyBudgetExceededError {
  let cur: unknown = err;
  for (let depth = 0; depth < 6 && cur && typeof cur === 'object'; depth++) {
    if (cur instanceof MonthlyBudgetExceededError) return true;
    if ((cur as { name?: unknown }).name === 'MonthlyBudgetExceededError') return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Tope DIARIO de turnos LLM por organización y rol (`role-turn-limit.ts`). Se lanza ANTES de llamar al proveedor
 * y de reservar presupuesto, y no es culpa del proveedor: no se prueba el resto de la escalera. El turno
 * rechazado NO consume cupo.
 */
export class RoleDailyTurnLimitExceededError extends GatewayError {
  constructor(
    readonly role: string,
    readonly organizationId: string,
    readonly used: number,
    readonly maxTurns: number,
  ) {
    super(`tope diario de turnos del rol "${role}" agotado para la organización "${organizationId}": ${used} de ${maxTurns} turnos`, false);
  }
}

/** Mismo patrón que `isBudgetExceededError`: reconoce el tope diario por rol aunque viaje envuelto. */
export function isRoleDailyTurnLimitError(err: unknown): err is RoleDailyTurnLimitExceededError {
  let cur: unknown = err;
  for (let depth = 0; depth < 6 && cur && typeof cur === 'object'; depth++) {
    if (cur instanceof RoleDailyTurnLimitExceededError) return true;
    if ((cur as { name?: unknown }).name === 'RoleDailyTurnLimitExceededError') return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * El gate de residencia bloqueó la ruta: ningún proveedor de la escalera
 * cumple `countryOfResidence === requiredCountry` con el gate activo.
 */
export class ResidencyGateBlockedError extends GatewayError {
  constructor(readonly requiredCountry: string, readonly candidateIds: string[]) {
    super(
      `gate de residencia activo (país requerido: ${requiredCountry}): ningún proveedor de la escalera lo cumple ` +
        `(candidatos evaluados: ${candidateIds.join(', ') || 'ninguno'})`,
      false,
    );
  }
}

/** Todos los proveedores de la escalera (tras el gate de residencia)
 *  fallaron. Puerto de `OrchestratorBothFailedError` en
 *  atiende.ai/src/lib/llm/orchestrator.ts, generalizado a N proveedores en
 *  vez de solo primary+fallback. */
export class AllProvidersFailedError extends GatewayError {
  constructor(readonly attempts: { providerId: string; error: string }[]) {
    super(
      `todos los proveedores de la escalera fallaron: ${attempts.map((a) => `${a.providerId} (${a.error})`).join('; ')}`,
      false,
    );
  }
}
