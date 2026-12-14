// Mapa de rutas del superadmin: ARCHIVO PLANO Y UNICO (equivalente a `admin/rutas.ts` de Likida).
// De aqui salen el sidebar, la hoja "Mas" del movil, el rail colapsado y el pie; cualquier consumidor
// futuro (paleta de comandos, rejilla "Orquestacion de agentes" del Resumen) debe leer `TODAS_LAS_RUTAS`
// o `SECCIONES` en vez de repetir una lista a mano.
//
// REGLA NO-MAQUETAS: aqui solo entra una ruta que tiene PAGINA REAL detras (ver App.tsx). Las paginas
// del menu objetivo de Likida que todavia no existen NO aparecen como entrada fantasma ni deshabilitada:
// se registran en `PENDIENTES` con el ticket que las cierra y el motivo, y entran a `SECCIONES` el dia
// que su pagina exista. El orden de las secciones y de las entradas sigue el de Likida
// (Agentes, Negocio, Plataforma, Control, Sistema); una seccion sin ninguna pagina real no se pinta.
//
// Sin JSX ni hooks a proposito: lo importan el shell (cliente) y las pruebas.
import {
  Activity,
  Bot,
  Building2,
  Coins,
  KeyRound,
  LayoutGrid,
  Lock,
  Newspaper,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

export interface RutaSuperadmin {
  readonly to: string;
  readonly label: string;
  readonly icon: LucideIcon;
  /** Activa solo con coincidencia exacta (la raiz no debe quedar activa en todas las hijas). */
  readonly end?: boolean;
}

export interface SeccionSuperadmin {
  readonly title: string;
  readonly items: readonly RutaSuperadmin[];
}

/** "Resumen": arriba y fuera de las secciones (en Likida, `Inicio`). La pagina es el Resumen de la consola (UNI-RES-superadmin). */
export const RESUMEN: RutaSuperadmin = { to: "/superadmin", label: "Resumen", icon: LayoutGrid, end: true };


/**
 * Agentes: el Panel de agentes (SA-L-08), las tres fichas de agente (SA-L-09)
 * y Model Ops (SA-L-10). Los demas (Evals, Playground, QA) estan en `PENDIENTES`. Las palancas por agente viven en el Panel y tambien en Interruptores (Sistema).
 */
export const AGENTES: readonly RutaSuperadmin[] = [{ to: "/superadmin/agentes", label: "Agentes", icon: Bot }];

export const NEGOCIO: readonly RutaSuperadmin[] = [
  { to: "/superadmin/organizaciones", label: "Cuentas", icon: Building2 },
  // Consumo y costos: consumo de IA, facturacion, costos y margen, P&L, contratos y planes son pestanas de una sola pagina. Las rutas
  // viejas siguen vivas como redireccion a su pestana (REDIRECCIONES_SUPERADMIN).
  { to: "/superadmin/costos-facturacion", label: "Consumo y costos", icon: Coins },
];

export const PLATAFORMA: readonly RutaSuperadmin[] = [];

export const CONTROL: readonly RutaSuperadmin[] = [
  // Seguridad: MFA con la bitacora de acciones y la auditoria de denegaciones son pestanas de una sola pagina.
  { to: "/superadmin/seguridad", label: "Seguridad", icon: KeyRound },
  // Privacidad: las solicitudes ARCO y la supresion de contactos son pestanas de una sola pagina.
  { to: "/superadmin/privacidad", label: "Privacidad", icon: Lock },
];

// Operacion: salud operativa, interruptores e integraciones son pestanas de una sola pagina.
export const SISTEMA: readonly RutaSuperadmin[] = [{ to: "/superadmin/operacion", label: "Operación", icon: Activity }];

/** Las cinco secciones con el rotulo y el orden de Likida. Una seccion sin paginas reales no se pinta. */
export const SECCIONES: readonly SeccionSuperadmin[] = [
  { title: "Agentes", items: AGENTES },
  { title: "Negocio", items: NEGOCIO },
  { title: "Plataforma", items: PLATAFORMA },
  { title: "Control", items: CONTROL },
  { title: "Sistema", items: SISTEMA },
].filter((s) => s.items.length > 0);

/** Lista plana con Resumen y Copiloto primero (la usaran la paleta, el rail y la rejilla del Resumen). */
export const TODAS_LAS_RUTAS: readonly RutaSuperadmin[] = [RESUMEN, ...SECCIONES.flatMap((s) => s.items)];

/**
 * Pie fijo del sidebar. "Costos de IA" abre Costos y facturacion (gasto historico de IA y costo por operacion).
 */
export const PIE_SUPERADMIN: readonly { readonly label: string; readonly to: string; readonly icon?: LucideIcon }[] = [
  { label: "Costos de IA", to: "/superadmin/costos-facturacion" },
];

/** Barra inferior movil: destinos de uso diario; el 5.o lugar es "Mas" (lo agrega el shell). */
export const MOVIL_SUPERADMIN: readonly RutaSuperadmin[] = [
  { to: "/superadmin", label: "Resumen", icon: Newspaper, end: true },
  { to: "/superadmin/organizaciones", label: "Cuentas", icon: Building2 },
  { to: "/superadmin/operacion", label: "Operación", icon: Activity },
];

/** El parte diario (antes en la raiz) vive aqui, sin item de menu: se llega por "Ver parte diario" del Resumen. */
export const PARTE_DIARIO = "/superadmin/parte-diario";

/** Rutas con pagina real que NO tienen item de menu (se llega por un enlace). Cuentan como existentes para las pildoras. */
export const RUTAS_SIN_MENU: readonly string[] = [PARTE_DIARIO, "/superadmin/notificaciones"];

/** Rutas web que cambiaron de lugar: la vieja redirige a la nueva (sin 404). */
export const REDIRECCIONES_SUPERADMIN: Readonly<Record<string, string>> = {
  "/superadmin/resumen": "/superadmin",
  "/superadmin/copiloto": "/superadmin",
  // Agentes: la ficha de WhatsApp y voz y Model Ops son pestanas de la misma pagina.
  "/superadmin/agente-whatsapp": "/superadmin/agentes?tab=whatsapp",
  // Operacion: cada pagina vieja es una pestana. Las alertas de salud enlazan a /superadmin/salud/crons y /superadmin/salud/colas.
  "/superadmin/salud": "/superadmin/operacion?tab=salud",
  "/superadmin/auditoria-denegaciones": "/superadmin/seguridad?tab=denegaciones",
  "/superadmin/supresion": "/superadmin/privacidad?tab=supresion",
  "/superadmin/salud/crons": "/superadmin/operacion?tab=salud",
  "/superadmin/salud/colas": "/superadmin/operacion?tab=salud",
  "/superadmin/interruptores": "/superadmin/operacion?tab=interruptores",
  "/superadmin/integraciones": "/superadmin/operacion?tab=integraciones",
  "/superadmin/model-ops": "/superadmin/agentes?tab=modelos",
  "/superadmin/agente-extractor": "/superadmin/agentes",
  "/superadmin/agente-conciliacion": "/superadmin/agentes",
  "/superadmin/acciones": "/superadmin",
  // Consumo y costos: cada pagina vieja es una pestana (la pestana activa va en `?tab=`).
  "/superadmin/consumo-ia": "/superadmin/costos-facturacion?tab=consumo",
  "/superadmin/planes": "/superadmin/costos-facturacion?tab=planes",
  "/superadmin/facturacion": "/superadmin/costos-facturacion?tab=facturacion",
  "/superadmin/costos-margen": "/superadmin/costos-facturacion?tab=costos",
  "/superadmin/pyl": "/superadmin/costos-facturacion?tab=pyl",
  "/superadmin/contratos": "/superadmin/costos-facturacion?tab=contratos",
  "/superadmin/gasto-api": "/superadmin/costos-facturacion?tab=consumo",
  "/superadmin/cfo": "/superadmin/costos-facturacion",
  "/superadmin/ejecutivo": "/superadmin/costos-facturacion",
  "/superadmin/zona-cfo": "/superadmin/seguridad",
  "/superadmin/paneles": "/superadmin",
  "/superadmin/break-glass": "/superadmin/organizaciones",
  // SA-L-20: la gestion de organizaciones es la pestana "Gestion" de Organizaciones (sin 404 en enlaces y notificaciones viejas).
  "/superadmin/gestion-organizaciones": "/superadmin/organizaciones?tab=gestion",
  // Cuentas: la impersonacion es la pestana «Entradas como la cuenta».
  "/superadmin/impersonacion": "/superadmin/organizaciones?tab=entradas",
  // Cerebro de ventas y Mapa de prospectos se retiraron: sus rutas vuelven al Resumen.
  "/superadmin/prospectos": "/superadmin",
  "/superadmin/cerebro": "/superadmin",
  "/superadmin/cerebro/taxonomia": "/superadmin",
  "/superadmin/mapa-prospectos": "/superadmin",
};

export interface PendienteSuperadmin {
  readonly seccion: "Agentes" | "Negocio" | "Plataforma" | "Control" | "Sistema";
  readonly label: string;
  /** Ruta propuesta por la paridad con Likida; NO existe todavia como pagina. */
  readonly ruta: string;
  /** Ticket del tablero que la cierra (o el motivo si depende de credenciales). */
  readonly ticket: string;
}

/**
 * Paginas del menu objetivo de Likida que aun NO existen. Honestas: ninguna se pinta en el menu ni se
 * maqueta. Cuando una pagina se construye, se mueve de aqui a su seccion de `SECCIONES`.
 */
export const PENDIENTES: readonly PendienteSuperadmin[] = [
  { seccion: "Agentes", label: "Evals", ruta: "/superadmin/evals", ticket: "paridad2 §4" },
  { seccion: "Agentes", label: "Playground", ruta: "/superadmin/playground", ticket: "paridad2 §4" },
  { seccion: "Agentes", label: "QA autónomo", ruta: "/superadmin/qa", ticket: "paridad2 §4" },
  { seccion: "Negocio", label: "Tu turno", ruta: "/superadmin/tu-turno", ticket: "paridad2 §2.3" },
  { seccion: "Negocio", label: "Escalaciones", ruta: "/superadmin/escalaciones", ticket: "SA-16" },
  { seccion: "Negocio", label: "Aprobaciones", ruta: "/superadmin/aprobaciones", ticket: "paridad2 §6" },
  { seccion: "Negocio", label: "Vendedores", ruta: "/superadmin/vendedores", ticket: "paridad2 §2.3 (no existe el rol vendedor)" },
  { seccion: "Negocio", label: "Conversaciones", ruta: "/superadmin/conversaciones", ticket: "paridad2 §2.3" },
  { seccion: "Negocio", label: "Analítica & Stats", ruta: "/superadmin/analitica", ticket: "paridad2 §2.3 (usa el kit de gráficas SA-L-03)" },
  { seccion: "Negocio", label: "Cobranza", ruta: "/superadmin/cobranza", ticket: "SA-09" },
  { seccion: "Negocio", label: "Crecimiento", ruta: "/superadmin/crecimiento", ticket: "SA-25 / SA-08" },
  { seccion: "Negocio", label: "Estudio de marketing", ruta: "/superadmin/marketing", ticket: "paridad2 §2.3" },
  { seccion: "Negocio", label: "Nuevo usuario", ruta: "/superadmin/usuarios/nuevo", ticket: "paridad2 §2.3" },
  { seccion: "Plataforma", label: "WhatsApp Infra", ruta: "/superadmin/whatsapp-infra", ticket: "paridad2 §2.4" },
  { seccion: "Plataforma", label: "Conocimiento / RAG", ruta: "/superadmin/conocimiento", ticket: "PL-26" },
  { seccion: "Plataforma", label: "Comunicación", ruta: "/superadmin/comunicacion", ticket: "PL-34" },
  { seccion: "Control", label: "Equipo", ruta: "/superadmin/equipo", ticket: "SA-23" },
  { seccion: "Sistema", label: "Relojes", ruta: "/superadmin/relojes", ticket: "paridad2 §2.6" },
  { seccion: "Sistema", label: "Calidad & Evals", ruta: "/superadmin/calidad", ticket: "paridad2 §4" },
  { seccion: "Sistema", label: "Actividad de código", ruta: "/superadmin/actividad-codigo", ticket: "requiere GITHUB_TOKEN" },
  { seccion: "Sistema", label: "Soporte", ruta: "/superadmin/soporte", ticket: "SA-16" },
  { seccion: "Sistema", label: "Capacidad & Forecast", ruta: "/superadmin/capacidad", ticket: "SA-25" },
];
