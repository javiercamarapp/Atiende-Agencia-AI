// Mapa de rutas del superadmin: archivo plano y unico. De aqui salen el sidebar, la hoja "Mas" del movil y el rail colapsado.
// El menu son siete paginas planas, sin grupos: Resumen, Cuentas, Agentes, Consumo y costos, Operacion, Seguridad y Privacidad.
// Cada una junta en pestanas (`?tab=`) las pantallas que antes eran entradas sueltas; las rutas viejas redirigen a su pestana.
//
// Solo entra una ruta con pagina real detras (App.tsx). Sin JSX ni hooks a proposito: lo importan el shell y las pruebas.
import { Bot, KeyRound, LayoutGrid, Newspaper } from "lucide-react";
import { Activity, Building2, Coins, Lock } from "@atiende/ui/iconos";
import type { LucideIcon } from "lucide-react";

export interface RutaSuperadmin {
  readonly to: string;
  readonly label: string;
  readonly icon: LucideIcon;
  /** Activa solo con coincidencia exacta (la raiz no debe quedar activa en todas las hijas). */
  readonly end?: boolean;
}

/** "Resumen": la raiz, todas las cuentas de un vistazo. */
export const RESUMEN: RutaSuperadmin = { to: "/superadmin", label: "Resumen", icon: LayoutGrid, end: true };

const AGENTES: RutaSuperadmin = { to: "/superadmin/agentes", label: "Agentes", icon: Bot };

/** Las siete paginas del menu, en su orden. */
export const PAGINAS_SUPERADMIN: readonly RutaSuperadmin[] = [
  RESUMEN,
  { to: "/superadmin/organizaciones", label: "Cuentas", icon: Building2 },
  AGENTES,
  { to: "/superadmin/costos-facturacion", label: "Consumo y costos", icon: Coins },
  { to: "/superadmin/operacion", label: "Operación", icon: Activity },
  { to: "/superadmin/seguridad", label: "Seguridad", icon: KeyRound },
  { to: "/superadmin/privacidad", label: "Privacidad", icon: Lock },
];

/** Barra inferior movil: destinos de uso diario; el ultimo lugar es "Mas" (lo agrega el shell) con el menu completo. */
export const MOVIL_SUPERADMIN: readonly RutaSuperadmin[] = [
  { to: "/superadmin", label: "Resumen", icon: Newspaper, end: true },
  { to: "/superadmin/organizaciones", label: "Cuentas", icon: Building2 },
  AGENTES,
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
