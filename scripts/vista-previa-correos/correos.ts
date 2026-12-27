// TODOS los correos que arma la plataforma, con datos ficticios. Lo usan la vista previa (render.ts) y la prueba
// apps/api/tests/correos-todos.spec.ts: un correo nuevo se agrega aqui y queda cubierto por ambas.
import { enLenguajeClaro } from "../../apps/api/src/alertas/lenguaje-claro.ts";
import { correoAlertaPlataforma, correoCambioDeCuenta, correoEnlaceAcceso, correoEnlaceRegistro, correoPrueba, correoRestablecerContrasena, correoResumenPlataforma, correoVerificacion, correoYaTienesCuenta } from "../../packages/core-email/src/index.ts";
import type { CorreoListo } from "../../packages/core-email/src/index.ts";
import { correoAvisoDuenio, correoResumenDia } from "../../packages/domain-restaurantes/src/emails/aviso-duenio.ts";
import { correoConfirmacionPedido, correoRespaldoEstadoPedido } from "../../packages/domain-restaurantes/src/emails/order-templates.ts";
import { correoInvitacionStaff } from "../../packages/domain-restaurantes/src/emails/staff-invite-template.ts";
import { correoDeAviso } from "../../packages/domain-restaurantes/src/whatsapp/cerebro-v2/avisos.ts";

const APP = "https://app.useatiende.ai";
const TOKEN = "ejemplo";
const PARA = "duena@ejemplo.mx";
const nombre = "atiende restaurantes";
const MIN = 60_000;
const solicitud = { fecha: new Date("2026-12-24T16:32:00Z"), userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36" };

function aviso(nivel: number, minutos: number, urgente: boolean): CorreoListo {
  const c = correoDeAviso({ nivel, minutos, urgente });
  return { asunto: c.subject, html: c.html, texto: c.text };
}

function alerta(titulo: string, detalle: string, contexto: Record<string, unknown>): CorreoListo {
  return correoAlertaPlataforma({ severidad: "critica", href: "/superadmin/salud/crons", ...enLenguajeClaro({ tipo: "ejemplo", severidad: "critica", titulo, detalle, contexto }) });
}

export const CORREOS: Readonly<Record<string, CorreoListo>> = {
  "01-acceso": correoEnlaceAcceso({ nombre, para: PARA, url: `${APP}/auth/magic-link/verify?token=${TOKEN}&vertical=restaurantes`, vigenciaMs: 15 * MIN, solicitud }),
  "02-contrasena": correoRestablecerContrasena({ nombre, para: PARA, url: `${APP}/restaurantes/restablecer-contrasena?token=${TOKEN}`, vigenciaMs: 60 * MIN, solicitud }),
  "03-verificacion": correoVerificacion({ nombre, para: PARA, url: `${APP}/restaurantes/verificar-correo?token=${TOKEN}`, vigenciaMs: 24 * 60 * MIN }),
  "04-registro": correoEnlaceRegistro({ para: PARA, nombreNegocio: "Taquería El Ejemplo", url: `${APP}/restaurantes/registro/confirmar#token=${TOKEN}`, vigenciaMs: 30 * MIN }),
  "05-ya-tienes-cuenta": correoYaTienesCuenta({ para: PARA, url: `${APP}/restaurantes/login` }),
  "06-invitacion": correoInvitacionStaff({ email: "gerente@ejemplo.mx", restaurante: "Taquería El Ejemplo", sucursales: ["Francisco de Montejo"], verticalRole: "admin", acceptUrl: `${APP}/aceptar-invitacion?token=${TOKEN}`, expiresAtTexto: "31 de diciembre de 2026" }),
  "06b-invitacion-repartidor": correoInvitacionStaff({ email: "reparto@ejemplo.mx", restaurante: "Taquería El Ejemplo", sucursales: ["Centro"], verticalRole: "repartidor", acceptUrl: `${APP}/aceptar-invitacion?token=${TOKEN}`, expiresAtTexto: "31 de diciembre de 2026" }),
  "06c-invitacion-personal": correoInvitacionStaff({ email: "caja@ejemplo.mx", verticalRole: "staff", acceptUrl: `${APP}/aceptar-invitacion?token=${TOKEN}`, expiresAtTexto: "31 de diciembre de 2026" }),
  "07-pedido": correoConfirmacionPedido({
    clienteNombre: "Ana Ejemplo",
    branch: "Sucursal Centro",
    items: [{ name: "Taco al pastor con todo", price: 28, quantity: 6 }, { name: "Agua de jamaica 1 L", price: 45, quantity: 1 }],
    total: 213,
    customerAddress: "Calle 60 #123 x 45 y 47, Centro, Mérida, Yucatán (portón blanco)",
    paymentMethod: "transferencia",
  }),
  "07b-pedido-con-logo": correoConfirmacionPedido({
    clienteNombre: "Ana Ejemplo",
    branch: "Taquería El Ejemplo de Francisco de Montejo Norte",
    logoUrl: `${APP}/iconos/icono-192.png`,
    items: [{ name: "Cochinita pibil por kilo con tortillas hechas a mano, cebolla morada y habanero", price: 935, quantity: 2 }],
    total: 1870,
    customerAddress: null,
    paymentMethod: "efectivo",
  }),
  "08-pedido-respaldo": correoRespaldoEstadoPedido({ clienteNombre: "Ana Ejemplo", branch: "Sucursal Centro", mensaje: "su pedido en Sucursal Centro va en camino.", total: 213 }),
  "09-aviso-agente": aviso(1, 11, false),
  "10-aviso-agente-escalado": aviso(3, 31, true),
  "11-aviso-duenio": correoAvisoDuenio({ organizacion: "Taquería El Ejemplo", titulo: "Un cliente espera a una persona hace 12 minutos", cuerpo: "El agente pidió una persona y nadie ha tomado la conversación. Tómala desde Conversaciones.", critico: true, ruta: "/restaurantes/taqueria-ejemplo/conversaciones", boton: "Atender la conversación" }),
  "12-resumen-dia": correoResumenDia({
    organizacion: "Taquería El Ejemplo",
    slug: "taqueria-ejemplo",
    fecha: "2026-12-23",
    sucursales: [
      { nombre: "Centro", pedidos: 84, ventasCentavos: 2_845_000, cancelados: 2 },
      { nombre: "Francisco de Montejo", pedidos: 61, ventasCentavos: 1_990_500, cancelados: 1 },
      { nombre: "Plaza Paraíso", pedidos: 1, ventasCentavos: 32_000, cancelados: 0 },
    ],
  }),
  "13-prueba-por-vencer": correoPrueba({ organizacion: "Taquería El Ejemplo", diasAntes: 3, terminaEl: "2026-12-27T18:00:00Z", url: `${APP}/restaurantes/taqueria-ejemplo/plan` }),
  "14-prueba-terminada": correoPrueba({ organizacion: "Taquería El Ejemplo", diasAntes: 0, terminaEl: "2026-12-24T18:00:00Z", url: `${APP}/restaurantes/taqueria-ejemplo/plan` }),
  "15-alerta-plataforma": alerta("Cron con 3 fallos consecutivos: /internal/whatsapp/dispatch", "connect ETIMEDOUT graph.facebook.com:443", { cron: "/internal/whatsapp/dispatch" }),
  "16-resumen-plataforma": correoResumenPlataforma({
    fecha: "2026-12-23",
    narrativa: "Operación estable. El gasto de IA bajó respecto al día anterior y hay una alerta de salud por revisar.",
    alertas: 1,
    kpis: [{ etiqueta: "Alertas", valor: "1" }, { etiqueta: "Gasto de IA hoy", valor: "$4.12 USD" }],
    filas: [{ etiqueta: "Altas de facturación", valor: "2" }, { etiqueta: "Morosos nuevos", valor: "0" }, { etiqueta: "Prospectos nuevos", valor: "no disponible" }],
  }),
  "17-contrasena-cambio": correoCambioDeCuenta({ cambio: "contrasena", para: PARA, urlEntrar: `${APP}/restaurantes/login`, solicitud }),
  "18-dos-pasos-activada": correoCambioDeCuenta({ cambio: "dos_pasos_activada", para: PARA, urlEntrar: `${APP}/restaurantes/login`, solicitud }),
  "19-dos-pasos-desactivada": correoCambioDeCuenta({ cambio: "dos_pasos_desactivada", para: PARA, urlEntrar: `${APP}/restaurantes/login`, solicitud }),
  "20-dos-pasos-por-otro": correoCambioDeCuenta({ cambio: "dos_pasos_desactivada", para: PARA, urlEntrar: `${APP}/restaurantes/login`, solicitud, porOtro: true, consola: true }),
};
