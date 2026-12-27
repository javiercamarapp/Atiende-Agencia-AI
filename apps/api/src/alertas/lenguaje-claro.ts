// Alertas de plataforma en lenguaje claro, SOLO para el correo: que paso, en que tarea, cuantas veces y que hacer. Webhook y Sentry conservan el texto
// tecnico (los leen maquinas y agrupan por el). El dato tecnico (ruta, cola, error) no se pierde: va al final como dato secundario.
//
// Los nombres de las tareas son los de la consola (packages/ui .../superadmin/operacion.ts, via nombres-plataforma.ts); la prueba
// apps/api/tests/alertas-lenguaje-claro.spec.ts falla si se separan. Una alerta que no se reconoce pasa tal cual: nunca se inventa.
import type { AlertaSaliente } from "./tipos.ts";

/** `nombre`: como la llama la consola. `accion`: completa «Falló …». */
export const TAREAS: Readonly<Record<string, { readonly nombre: string; readonly accion: string }>> = {
  "/internal/restaurantes/email-dispatch": { nombre: "Envío de correos", accion: "el envío de correos" },
  "/internal/whatsapp/dispatch": { nombre: "Envío de WhatsApp", accion: "el envío de mensajes de WhatsApp" },
  "/internal/whatsapp/plantillas": { nombre: "Aprobación de mensajes en Meta", accion: "la consulta a Meta de los mensajes en revisión" },
  "/internal/superadmin/resumen-diario": { nombre: "Parte diario", accion: "el parte diario" },
  "/internal/superadmin/mantenimiento": { nombre: "Limpieza y mantenimiento", accion: "la limpieza y el mantenimiento" },
  "/internal/superadmin/alertas-cfo": { nombre: "Alertas de costos e ingresos", accion: "la revisión de costos e ingresos" },
  "/internal/restaurantes/promover-programados": { nombre: "Activar pedidos programados", accion: "la activación de pedidos programados" },
  "/internal/restaurantes/softrestaurant-dispatch": { nombre: "Envío de pedidos a Soft Restaurant", accion: "el envío de pedidos a Soft Restaurant" },
  "/internal/restaurantes/whatsapp/turnos-huerfanos": { nombre: "Rescate de mensajes de WhatsApp sin respuesta", accion: "el rescate de mensajes de WhatsApp sin respuesta" },
  "/internal/restaurantes/voz-huerfanas": { nombre: "Cierre de llamadas sin terminar", accion: "el cierre de llamadas sin terminar" },
  "/internal/restaurantes/privacidad-retencion": { nombre: "Borrado de datos vencidos de restaurantes", accion: "el borrado de datos vencidos de restaurantes" },
  "/internal/plataforma/privacidad-retencion": { nombre: "Borrado de datos vencidos de la plataforma", accion: "el borrado de datos vencidos de la plataforma" },
  "/internal/restaurantes/cierres-dia": { nombre: "Cierre del día", accion: "el cierre del día" },
  "/internal/restaurantes/repartidor-licencias": { nombre: "Aviso de licencias de repartidores", accion: "el aviso de licencias de repartidores" },
  "/internal/plataforma/prueba-avisos": { nombre: "Aviso de fin de prueba", accion: "el aviso de fin de prueba" },
};

export interface AlertaClara {
  readonly titulo: string;
  readonly detalle: string;
  readonly datos: readonly { readonly etiqueta: string; readonly valor: string }[];
  /** Para soporte: se muestran al final, en letra menor. */
  readonly tecnicos: readonly { readonly etiqueta: string; readonly valor: string }[];
}

const ETIQUETAS: Readonly<Record<string, string>> = { mes: "Mes", organizaciones: "Organizaciones", organizacion: "Organización", intentos: "Intentos", turnos: "Mensajes atendidos" };

/** Una tarea nueva sin nombre: el ultimo tramo de su ruta con espacios (misma regla que la consola). */
function tareaDe(ruta: string): { readonly nombre: string; readonly accion: string } {
  const t = Object.hasOwn(TAREAS, ruta) ? TAREAS[ruta] : undefined;
  if (t) return t;
  const ultimo = (ruta.split("/").filter(Boolean).at(-1) ?? ruta).replace(/[-_]+/g, " ");
  return { nombre: ultimo.charAt(0).toUpperCase() + ultimo.slice(1), accion: `la tarea «${ultimo}»` };
}

const COLAS: Readonly<Record<string, string>> = { whatsapp: "WhatsApp", email: "correo", restaurantes: "restaurantes" };
const colaDe = (c: string): string => (Object.hasOwn(COLAS, c) ? COLAS[c]! : c);

export function enLenguajeClaro(a: AlertaSaliente): AlertaClara {
  const texto = (v: unknown): string => (typeof v === "string" ? v : (JSON.stringify(v) ?? "")).slice(0, 300);
  const resto = Object.entries(a.contexto ?? {}).filter(([k]) => k !== "cron");
  const datos = resto.filter(([k]) => Object.hasOwn(ETIQUETAS, k)).map(([k, v]) => ({ etiqueta: ETIQUETAS[k]!, valor: texto(v) }));
  const extra = resto.filter(([k]) => !Object.hasOwn(ETIQUETAS, k)).map(([k, v]) => ({ etiqueta: k, valor: texto(v) }));

  let m = a.titulo.match(/^Cron con error: (.+)$/) ?? a.titulo.match(/^Cron con \d+ fallos consecutivos: (.+)$/);
  if (m) {
    const veces = a.titulo.match(/^Cron con (\d+) fallos/)?.[1];
    const t = tareaDe(m[1]!);
    return {
      titulo: `Falló ${t.accion}`,
      detalle: veces ? `Lleva ${veces} intentos seguidos sin terminar bien. Se vuelve a intentar solo, pero conviene revisarlo ya.` : "El último intento no terminó bien. Se vuelve a intentar solo en su siguiente horario; si llega otro aviso igual, revísalo.",
      datos: [{ etiqueta: "Tarea", valor: t.nombre }, ...(veces ? [{ etiqueta: "Intentos", valor: `${veces} seguidos con falla` }] : []), ...datos],
      tecnicos: [{ etiqueta: "Ruta", valor: m[1]! }, { etiqueta: "Error", valor: a.detalle }, ...extra],
    };
  }
  m = a.titulo.match(/^Cron vencido: (.+)$/);
  if (m) {
    const t = tareaDe(m[1]!);
    return { titulo: `No ha corrido ${t.accion}`, detalle: "Esta tarea debió ejecutarse y no hay registro de que lo hiciera. Revisa que las tareas automáticas estén encendidas.", datos: [{ etiqueta: "Tarea", valor: t.nombre }, ...datos], tecnicos: [{ etiqueta: "Ruta", valor: m[1]! }, ...extra] };
  }
  m = a.titulo.match(/^Cola (.+): (\d+) mensaje/);
  if (m) {
    const uno = m[2] === "1";
    return {
      titulo: uno ? `1 mensaje de ${colaDe(m[1]!)} no se pudo entregar` : `${m[2]} mensajes de ${colaDe(m[1]!)} no se pudieron entregar`,
      detalle: `${uno ? "Agotó sus intentos y no se vuelve" : "Agotaron sus intentos y no se vuelven"} a enviar solo${uno ? "" : "s"}. Revisa la causa en la consola.`,
      datos: [{ etiqueta: "Canal", valor: colaDe(m[1]!) }, ...datos],
      tecnicos: [{ etiqueta: "Cola", valor: m[1]! }, ...extra],
    };
  }
  m = a.titulo.match(/^Cola (.+): el pendiente más viejo lleva ([\d.]+) h/);
  if (m) {
    return { titulo: `Hay mensajes de ${colaDe(m[1]!)} detenidos`, detalle: `El más antiguo lleva ${m[2]} horas sin salir.`, datos: [{ etiqueta: "Canal", valor: colaDe(m[1]!) }, ...datos], tecnicos: [{ etiqueta: "Cola", valor: m[1]! }, ...extra] };
  }
  m = a.titulo.match(/^Gasto de API de LLM al ([\d.]+)%/);
  if (m) return { titulo: `El gasto de IA va en ${m[1]} % del tope del mes`, detalle: `Gasto del mes: ${a.detalle}`, datos, tecnicos: extra };
  return { titulo: a.titulo, detalle: a.detalle, datos, tecnicos: extra };
}
