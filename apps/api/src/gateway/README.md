# Wiring del gateway LLM

Esta carpeta está vacía a propósito. El armado real del gateway vive en `apps/api/src/production/llm-gateway.ts`
(`buildProductionLlmGateway()`): registra la escalera de modelos de cada rol (agente de WhatsApp de restaurantes y su variante escalada,
chat de datos, reportes, transcripción, extracción de menú y roles auxiliares de plataforma) con presupuesto mensual por organización
(`ProductionOrgMonthlyBudgetStore`). Se construye en `buildProductionDeps()` (`apps/api/src/production/deps.ts`) y se expone como
`AppDeps.llmGateway`.

La clase que orquesta reintentos, fallback, circuit breaker y presupuesto es `LlmGateway`
(`packages/agent-core/src/gateway/gateway.ts`). Tabla de modelos y políticas: `docs/LLM-GATEWAY.md`.
