import type { ModuloEs } from "../../tipos.ts";

/** Organizaciones / Clientes (SA-L-20) y el dialogo de Entrar (impersonacion de solo lectura). Ingles: `en/superadmin/organizaciones.ts`. */
export const superadminOrganizaciones = {
  "superadmin.organizaciones.descripcion": "Estado, plan, uso, costo de IA y margen de cada restaurante.",
  "superadmin.organizaciones.tabs": "Secciones de Cuentas",
  "superadmin.organizaciones.tab.clientes": "Clientes",
  "superadmin.organizaciones.tab.gestion": "Gestión",
  "superadmin.organizaciones.col.operaciones": "Pedidos 30 d",
  "superadmin.organizaciones.col.costoIa": "Costo IA 30 d",
  "superadmin.organizaciones.col.margen": "Margen",
  "superadmin.organizaciones.metricasNoDisponibles": "Las métricas por cuenta todavía no están disponibles.",
  "superadmin.organizaciones.listaCompleta": "La lista está completa; uso y costo salen como «—».",
  "superadmin.organizaciones.margenNoDisponibleAun": "El margen todavía no está disponible.",
  "superadmin.organizaciones.margenNoDisponible": "Margen no disponible: {mensaje}",
  "superadmin.organizaciones.todas": "Todas las cuentas",
  "superadmin.organizaciones.vacio": "Todavía no hay cuentas dadas de alta.",
  "superadmin.organizaciones.entrar.error": "No se pudo entrar a la cuenta.",
  "superadmin.organizaciones.entrar.abierta": "Sesión de solo lectura abierta en {nombre} (15 minutos).",
  "superadmin.organizaciones.entrar.descripcion": "Entras 15 minutos en solo lectura. Tu motivo queda en el registro.",
  "superadmin.organizaciones.entrar.confirmar": "Abrir sesión",
  "superadmin.organizaciones.entrar.placeholder": "Ej. Revisar por qué el cliente no recibe sus mensajes de WhatsApp.",
  "superadmin.organizaciones.nSucursales": { one: "{count} sucursal", other: "{count} sucursales" },
  "superadmin.organizaciones.pide.pago_pendiente": "Pago pendiente",
  "superadmin.organizaciones.pide.sin_plan": "Sin plan",
  "superadmin.organizaciones.fichaDe": "Ficha de {nombre}",
  "superadmin.organizaciones.nPedidos": "{n} pedidos",
  "superadmin.organizaciones.dias30": "30 d",
} as const satisfies ModuloEs;
