import type { Traduccion } from "../../../tipos.ts";
import type { superadminOrganizaciones } from "../../superadmin/organizaciones.ts";

export const superadminOrganizacionesEn: Traduccion<typeof superadminOrganizaciones> = {
  "superadmin.organizaciones.descripcion": "Status, plan, usage, AI cost and margin for each restaurant.",
  "superadmin.organizaciones.tabs": "Accounts sections",
  "superadmin.organizaciones.tab.clientes": "Customers",
  "superadmin.organizaciones.tab.gestion": "Management",
  "superadmin.organizaciones.col.operaciones": "Orders 30 d",
  "superadmin.organizaciones.col.costoIa": "AI cost 30 d",
  "superadmin.organizaciones.col.margen": "Margin",
  "superadmin.organizaciones.metricasNoDisponibles": "Per-account metrics aren't available yet.",
  "superadmin.organizaciones.listaCompleta": "The list is complete; usage and cost show “—”.",
  "superadmin.organizaciones.margenNoDisponibleAun": "The margin isn't available yet.",
  "superadmin.organizaciones.margenNoDisponible": "Margin unavailable: {mensaje}",
  "superadmin.organizaciones.todas": "All accounts",
  "superadmin.organizaciones.vacio": "No accounts have been set up yet.",
  "superadmin.organizaciones.entrar.error": "Couldn't enter the account.",
  "superadmin.organizaciones.entrar.abierta": "Read-only session opened in {nombre} (15 minutes).",
  "superadmin.organizaciones.entrar.descripcion": "You enter for 15 minutes, read-only. Your reason is logged.",
  "superadmin.organizaciones.entrar.confirmar": "Open session",
  "superadmin.organizaciones.entrar.placeholder": "E.g. Check why the customer isn't receiving their WhatsApp messages.",
  "superadmin.organizaciones.nSucursales": { one: "{count} location", other: "{count} locations" },
  "superadmin.organizaciones.pide.pago_pendiente": "Payment pending",
  "superadmin.organizaciones.pide.sin_plan": "No plan",
  "superadmin.organizaciones.fichaDe": "{nombre} profile",
  "superadmin.organizaciones.nPedidos": "{n} orders",
  "superadmin.organizaciones.dias30": "30 d",
};
