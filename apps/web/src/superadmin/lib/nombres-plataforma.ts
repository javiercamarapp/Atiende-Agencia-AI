// Nombres legibles de lo que la API manda con su clave interna: rutas de tareas automaticas, roles de agentes, colas de mensajes, titulos de
// alerta y personas (UUID). Una clave sin nombre conocido se muestra tal cual (nunca se inventa); la clave original va en `title`.
import { localeActivo, registrarModuloEs } from "@atiende/ui";
import type { Traductor } from "@atiende/ui";
import { superadminOperacion } from "@atiende/ui/i18n/superadmin/operacion";
import { superadminSeguridad } from "@atiende/ui/i18n/superadmin/seguridad";

registrarModuloEs(superadminOperacion);
registrarModuloEs(superadminSeguridad);

const TAREAS = {
  "/internal/restaurantes/email-dispatch": "superadmin.operacion.tarea.correo",
  "/internal/whatsapp/dispatch": "superadmin.operacion.tarea.whatsapp",
  "/internal/whatsapp/plantillas": "superadmin.operacion.tarea.plantillas",
  "/internal/superadmin/resumen-diario": "superadmin.operacion.tarea.resumenDiario",
  "/internal/superadmin/mantenimiento": "superadmin.operacion.tarea.mantenimiento",
  "/internal/superadmin/alertas-cfo": "superadmin.operacion.tarea.alertasCfo",
  "/internal/restaurantes/promover-programados": "superadmin.operacion.tarea.programados",
  "/internal/restaurantes/softrestaurant-dispatch": "superadmin.operacion.tarea.softrestaurant",
  "/internal/restaurantes/whatsapp/turnos-huerfanos": "superadmin.operacion.tarea.turnosHuerfanos",
  "/internal/restaurantes/voz-huerfanas": "superadmin.operacion.tarea.llamadas",
  "/internal/restaurantes/privacidad-retencion": "superadmin.operacion.tarea.retencionRestaurantes",
  "/internal/plataforma/privacidad-retencion": "superadmin.operacion.tarea.retencionPlataforma",
  "/internal/restaurantes/cierres-dia": "superadmin.operacion.tarea.cierres",
  "/internal/restaurantes/repartidor-licencias": "superadmin.operacion.tarea.licencias",
  "/internal/plataforma/prueba-avisos": "superadmin.operacion.tarea.pruebas",
} as const;

const ROLES = {
  "restaurantes:whatsapp_agent": "superadmin.operacion.rol.whatsapp",
  "restaurantes:whatsapp_agent_escalated": "superadmin.operacion.rol.whatsappEscalado",
  "restaurantes:whatsapp_clasificador": "superadmin.operacion.rol.clasificador",
  "restaurantes:data_chat": "superadmin.operacion.rol.copiloto",
  "restaurantes:transcripcion": "superadmin.operacion.rol.transcripcion",
  "restaurantes:extraccion_menu": "superadmin.operacion.rol.menu",
  "plataforma:titulos_resumenes": "superadmin.operacion.rol.titulos",
  "plataforma:enrutador_turno": "superadmin.operacion.rol.enrutador",
  "plataforma:compuerta_escalamiento": "superadmin.operacion.rol.compuerta",
  "plataforma:compactacion_historial": "superadmin.operacion.rol.compactacion",
  "reportes:analisis_financiero": "superadmin.operacion.rol.repAnalisisFin",
  "reportes:analisis_general": "superadmin.operacion.rol.repAnalisisGen",
  "reportes:redaccion_financiero": "superadmin.operacion.rol.repRedaccionFin",
  "reportes:redaccion_general": "superadmin.operacion.rol.repRedaccionGen",
} as const;

const tiene = <T extends object>(o: T, k: PropertyKey): k is keyof T => Object.hasOwn(o, k);

/** «/internal/restaurantes/cierres-dia» -> «Cierre del día»; una ruta nueva sin nombre: su ultimo tramo con espacios. */
export function nombreTarea(t: Traductor, ruta: string): string {
  if (tiene(TAREAS, ruta)) return t(TAREAS[ruta]);
  const ultimo = ruta.split("/").filter(Boolean).at(-1)?.replace(/[-_]+/g, " ") ?? ruta;
  return ultimo.charAt(0).toUpperCase() + ultimo.slice(1);
}

export function nombreRol(t: Traductor, rol: string): string {
  return tiene(ROLES, rol) ? t(ROLES[rol]) : rol;
}

// Qué pasa al detener cada cosa: una frase escrita y comprobada contra el código que lo consulta (gateway de IA y `withHeartbeat`), no deducida del nombre.
const EFECTOS = {
  llm: "superadmin.operacion.int.efecto.todaIa",
  crons: "superadmin.operacion.int.efecto.todasTareas",
  "restaurantes:whatsapp_agent": "superadmin.operacion.int.efecto.whatsapp",
  "restaurantes:whatsapp_clasificador": "superadmin.operacion.int.efecto.clasificador",
  "restaurantes:data_chat": "superadmin.operacion.int.efecto.copiloto",
  "restaurantes:transcripcion": "superadmin.operacion.int.efecto.transcripcion",
  "restaurantes:extraccion_menu": "superadmin.operacion.int.efecto.menu",
  "reportes:analisis_financiero": "superadmin.operacion.int.efecto.reporte",
  "reportes:analisis_general": "superadmin.operacion.int.efecto.reporte",
  "reportes:redaccion_financiero": "superadmin.operacion.int.efecto.reporte",
  "reportes:redaccion_general": "superadmin.operacion.int.efecto.reporte",
  "plataforma:enrutador_turno": "superadmin.operacion.int.efecto.auxiliar",
  "plataforma:compuerta_escalamiento": "superadmin.operacion.int.efecto.auxiliar",
  "plataforma:compactacion_historial": "superadmin.operacion.int.efecto.auxiliar",
  "plataforma:titulos_resumenes": "superadmin.operacion.int.efecto.titulos",
  "/internal/restaurantes/email-dispatch": "superadmin.operacion.int.efecto.correo",
  "/internal/whatsapp/dispatch": "superadmin.operacion.int.efecto.envioWhatsapp",
  "/internal/whatsapp/plantillas": "superadmin.operacion.int.efecto.plantillas",
  "/internal/superadmin/resumen-diario": "superadmin.operacion.int.efecto.resumenDiario",
  "/internal/superadmin/mantenimiento": "superadmin.operacion.int.efecto.mantenimiento",
  "/internal/superadmin/alertas-cfo": "superadmin.operacion.int.efecto.alertasCfo",
  "/internal/restaurantes/promover-programados": "superadmin.operacion.int.efecto.programados",
  "/internal/restaurantes/whatsapp/turnos-huerfanos": "superadmin.operacion.int.efecto.turnosHuerfanos",
  "/internal/restaurantes/voz-huerfanas": "superadmin.operacion.int.efecto.llamadas",
  "/internal/restaurantes/privacidad-retencion": "superadmin.operacion.int.efecto.retencion",
  "/internal/plataforma/privacidad-retencion": "superadmin.operacion.int.efecto.retencion",
  "/internal/restaurantes/cierres-dia": "superadmin.operacion.int.efecto.cierres",
  "/internal/restaurantes/repartidor-licencias": "superadmin.operacion.int.efecto.licencias",
  "/internal/plataforma/prueba-avisos": "superadmin.operacion.int.efecto.pruebas",
} as const;

/** Efecto de detener un interruptor; `null` si es nuevo y nadie ha escrito qué hace (la pantalla no lo adivina). */
export function efectoDeDetener(t: Traductor, target: string): string | null {
  return tiene(EFECTOS, target) ? t(EFECTOS[target]) : null;
}

export function nombreCanal(t: Traductor, cola: string): string {
  if (cola === "whatsapp") return "WhatsApp";
  if (cola === "email") return t("superadmin.operacion.canal.correo");
  if (cola === "restaurantes") return t("superadmin.operacion.canal.restaurantes");
  return cola;
}

interface TextoAlerta {
  readonly titulo: string;
  readonly detalle: string;
}

/** Traduce los titulos fijos de apps/api/src/salud/motor.ts; uno que no conoce pasa tal cual. */
export function textoAlerta(t: Traductor, a: TextoAlerta): TextoAlerta {
  const casos: readonly (readonly [RegExp, (m: RegExpMatchArray) => TextoAlerta])[] = [
    [/^Cron vencido: (.+)$/, (m) => ({ titulo: t("superadmin.operacion.alerta.cronVencido", { tarea: nombreTarea(t, m[1]!) }), detalle: t("superadmin.operacion.alerta.detalle.cronVencido") })],
    [/^Cron con error: (.+)$/, (m) => ({ titulo: t("superadmin.operacion.alerta.cronError", { tarea: nombreTarea(t, m[1]!) }), detalle: a.detalle })],
    [/^Cron con (\d+) fallos consecutivos: (.+)$/, (m) => ({ titulo: t("superadmin.operacion.alerta.cronFallos", { n: m[1]!, tarea: nombreTarea(t, m[2]!) }), detalle: a.detalle })],
    [/^Cola (.+): (\d+) mensaje/, (m) => ({ titulo: t("superadmin.operacion.alerta.colaMuertos", { canal: nombreCanal(t, m[1]!), n: m[2]! }), detalle: t("superadmin.operacion.alerta.detalle.colaMuertos") })],
    [/^Cola (.+): el pendiente más viejo lleva ([\d.]+) h/, (m) => ({ titulo: t("superadmin.operacion.alerta.colaVieja", { canal: nombreCanal(t, m[1]!), horas: m[2]! }), detalle: t("superadmin.operacion.alerta.detalle.colaVieja") })],
    [/^Gasto de API de LLM al ([\d.]+)%/, (m) => ({ titulo: t("superadmin.operacion.alerta.gasto", { pct: m[1]! }), detalle: a.detalle })],
    [/^No se pudo leer el estado de los crons/, () => ({ titulo: t("superadmin.operacion.alerta.crons"), detalle: t("superadmin.operacion.alerta.detalle.lectura") })],
    [/^No se pudo leer la salud de las colas/, () => ({ titulo: t("superadmin.operacion.alerta.colas"), detalle: t("superadmin.operacion.alerta.detalle.lectura") })],
    [/^No se pudo leer el gasto/, () => ({ titulo: t("superadmin.operacion.alerta.gastoLectura"), detalle: t("superadmin.operacion.alerta.detalle.lectura") })],
  ];
  for (const [patron, armar] of casos) {
    const m = a.titulo.match(patron);
    if (m) return armar(m);
  }
  return { titulo: a.titulo, detalle: a.detalle };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;

/** Un identificador largo se acorta a sus primeros 8 caracteres; cualquier otro valor se deja igual. */
export function idCorto(id: string): string {
  return UUID.test(id) ? id.slice(0, 8) : id;
}

/** Id de la persona en sesion (`sub` del token); null si el token no lo trae. */
export function idEnSesion(token: string): string | null {
  try {
    const b64 = (token.split(".")[1] ?? "").replace(/-/g, "+").replace(/_/g, "/");
    const carga = JSON.parse(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, "="))) as { sub?: unknown };
    return typeof carga.sub === "string" ? carga.sub : null;
  } catch {
    return null;
  }
}

/** «Tú», el nombre que mandó la API, «Usuario 1a2b3c4d» si no lo mandó, o «Sin sesión». */
export function nombrePersona(t: Traductor, id: string | null, token: string, nombre?: string | null): string {
  if (id === null) return t("superadmin.seguridad.sinSesion");
  if (id === idEnSesion(token)) return nombre ? t("superadmin.seguridad.tuNombre", { nombre }) : t("superadmin.seguridad.tu");
  if (nombre) return nombre;
  return UUID.test(id) ? t("superadmin.seguridad.usuario", { id: idCorto(id) }) : id;
}

/** «2026-12» -> «diciembre de 2026». */
export function mesLegible(mes: string): string {
  const d = new Date(`${mes}-15T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? mes : d.toLocaleDateString(localeActivo(), { month: "long", year: "numeric" });
}

/** Paginacion de `DataTable` solo cuando hace falta: una tabla corta no lleva pie «Mostrando 1–3 de 3». */
export function paginacionSi(filas: readonly unknown[], tamano: number): false | { readonly tamano: number } {
  return filas.length > tamano ? { tamano } : false;
}
