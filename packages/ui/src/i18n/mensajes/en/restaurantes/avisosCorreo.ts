import type { Traduccion } from "../../../tipos.ts";
import type { restaurantesAvisosCorreo } from "../../restaurantes/avisosCorreo.ts";

export const restaurantesAvisosCorreoEn: Traduccion<typeof restaurantesAvisosCorreo> = {
  "restaurantes.avisosCorreo.avisos": "Urgent alerts",
  "restaurantes.avisosCorreo.avisosDetalle": "A waiting customer, an unanswered approval, WhatsApp failures and plan limits.",
  "restaurantes.avisosCorreo.resumen": "Daily summary",
  "restaurantes.avisosCorreo.resumenDetalle": "Sales and orders across your locations at the end of the day.",
  "restaurantes.avisosCorreo.recibir": "Get by email: {aviso}",
  "restaurantes.avisosCorreo.ok": "Change saved.",
  "restaurantes.avisosCorreo.error.cargar": "Couldn't load your email alerts.",
  "restaurantes.avisosCorreo.error.guardar": "Couldn't save the change.",
  "restaurantes.avisosCorreo.noDisponible": "Email alerts are not active on your account yet.",
  "restaurantes.avisosCorreo.soloCorreo": "This alert is only sent by email.",
};
