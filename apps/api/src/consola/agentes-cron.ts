// Mapa ruta-de-cron -> {vertical, nombre humano} para "Agentes de las verticales -- ultima corrida" (SA-L-06, fase 1).
// La fuente real es `core.cron_heartbeat` (un renglon por cron); aqui solo se le pone nombre. Un cron nuevo en
// `vercel.json` sin entrada aqui rompe apps/api/tests/superadmin-consola.spec.ts: hay que nombrarlo.
export interface CronAgente {
  readonly vertical: string;
  readonly nombre: string;
}

export const AGENTES_CRON: Readonly<Record<string, CronAgente>> = {
  "/internal/restaurantes/email-dispatch": { vertical: "restaurantes", nombre: "Despacho de correo de restaurantes" },
  "/internal/restaurantes/promover-programados": { vertical: "restaurantes", nombre: "Promoción de pedidos programados" },
  "/internal/restaurantes/whatsapp/turnos-huerfanos": { vertical: "restaurantes", nombre: "Rescate de mensajes de WhatsApp sin respuesta" },
  "/internal/restaurantes/voz-huerfanas": { vertical: "restaurantes", nombre: "Cierre de llamadas de voz sin cierre" },
  "/internal/restaurantes/cierres-dia": { vertical: "restaurantes", nombre: "Cierre del día y resumen semanal" },
  "/internal/restaurantes/repartidor-licencias": { vertical: "restaurantes", nombre: "Aviso de licencias de repartidor por vencer" },
  "/internal/restaurantes/privacidad-retencion": { vertical: "restaurantes", nombre: "Retención de privacidad de restaurantes" },
  "/internal/whatsapp/dispatch": { vertical: "plataforma", nombre: "Despacho de WhatsApp" },
  "/internal/whatsapp/plantillas": { vertical: "plataforma", nombre: "Aprobación de mensajes en Meta" },
  "/internal/superadmin/resumen-diario": { vertical: "plataforma", nombre: "Parte diario" },
  "/internal/superadmin/mantenimiento": { vertical: "plataforma", nombre: "Mantenimiento de plataforma" },
  "/internal/superadmin/alertas-cfo": { vertical: "plataforma", nombre: "Alertas CFO" },
  "/internal/plataforma/prueba-avisos": { vertical: "plataforma", nombre: "Avisos de fin de prueba" },
  "/internal/plataforma/privacidad-retencion": { vertical: "plataforma", nombre: "Retención de privacidad de la plataforma" },
};
