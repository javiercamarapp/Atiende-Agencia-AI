export {
  DistributedRateLimiter,
  rateLimit,
  resetDefaultRateLimiterForTests,
  type RateLimiterOptions,
  type RateLimitCallOptions,
  type RateLimitOutcome,
  type RateLimitEvent,
} from './rate-limiter.ts';

export { InMemoryWindowStore } from './memory-window.ts';

export { attemptRedisIncrement, SCRIPT_INCR_WITH_TTL, type AttemptRedisIncrementParams } from './redis-backend.ts';

export { ENDPOINT_POLICIES, resolvePolicy, type EndpointPolicy, type FailMode } from './endpoint-policy.ts';

export {
  LoginLockout,
  getAccountLoginLockout,
  getDefaultLoginLockout,
  resetDefaultLoginLockoutForTests,
  lockDurationMs,
  SCRIPT_RECORD_FAILURE,
  type LoginLockoutOptions,
  type LockoutStatus,
  type LockoutFailureResult,
} from './login-lockout.ts';

export { usarAlmacenCompartido } from './almacen-compartido.ts';
export type { AlmacenCompartido, ConteoCompartido } from './almacen-compartido.ts';
