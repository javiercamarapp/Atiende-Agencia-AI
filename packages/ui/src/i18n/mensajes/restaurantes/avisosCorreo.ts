import type { ModuloEs } from "../../tipos.ts";

/** Avisos: interruptores de correo (avisos urgentes y resumen del dia). Ingles: `en/restaurantes/avisosCorreo.ts`. */
export const restaurantesAvisosCorreo = {
  "restaurantes.avisosCorreo.avisos": "Avisos urgentes",
  "restaurantes.avisosCorreo.avisosDetalle": "Un cliente que espera, una aprobación sin respuesta, fallas de WhatsApp y topes de tu plan.",
  "restaurantes.avisosCorreo.resumen": "Resumen del día",
  "restaurantes.avisosCorreo.resumenDetalle": "Ventas y pedidos de tus sucursales al cerrar el día.",
  "restaurantes.avisosCorreo.recibir": "Recibir por correo: {aviso}",
  "restaurantes.avisosCorreo.ok": "Cambio guardado.",
  "restaurantes.avisosCorreo.error.cargar": "No se pudieron cargar tus avisos por correo.",
  "restaurantes.avisosCorreo.error.guardar": "No se pudo guardar el cambio.",
  "restaurantes.avisosCorreo.noDisponible": "Los avisos por correo todavía no están activos en tu cuenta.",
  "restaurantes.avisosCorreo.soloCorreo": "Este aviso solo llega por correo.",
} as const satisfies ModuloEs;
