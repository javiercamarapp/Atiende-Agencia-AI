// Correos de plataforma: alertas y resumen diario para superadmin, y fin de prueba para owner/admin de una organizacion.
import { COLOR_ETIQUETA, componerCorreo, escapeHtml, URL_PANEL } from "./layout.ts";
import type { CorreoListo, FilaPlantilla } from "./layout.ts";

const SEVERIDAD = {
  critica: { texto: "Alerta crítica", gravedad: "Crítica", color: COLOR_ETIQUETA.rojo },
  alta: { texto: "Alerta alta", gravedad: "Alta", color: COLOR_ETIQUETA.ambar },
  media: { texto: "Alerta media", gravedad: "Media", color: COLOR_ETIQUETA.azul },
} as const;

/** Una ruta interna (`/superadmin/...`) o una URL http(s) completa; lo demas no lleva boton. */
function enlaceAbsoluto(href: string | undefined): string | null {
  if (!href) return null;
  try {
    const u = new URL(href, URL_PANEL);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** La alerta ya llega redactada (alertas/redaccion.ts) y en lenguaje claro (alertas/lenguaje-claro.ts). `tecnicos` va al final, en letra menor. */
export function correoAlertaPlataforma(a: {
  readonly severidad: keyof typeof SEVERIDAD;
  readonly titulo: string;
  readonly detalle: string;
  readonly href?: string;
  readonly datos: readonly FilaPlantilla[];
  readonly tecnicos: readonly FilaPlantilla[];
}): CorreoListo {
  const url = enlaceAbsoluto(a.href);
  return componerCorreo(a.titulo, {
    titulo: a.titulo,
    preheader: a.detalle.slice(0, 140),
    portada: "aviso",
    etiqueta: SEVERIDAD[a.severidad],
    parrafosHtml: [escapeHtml(a.detalle)],
    // La gravedad va escrita: la etiqueta de color no sale en texto plano ni en lo informativo.
    tabla: { filas: [{ etiqueta: "Gravedad", valor: SEVERIDAD[a.severidad].gravedad }, ...a.datos] },
    ...(url ? { boton: { texto: "Revisar en la consola", url } } : {}),
    ...(a.tecnicos.length > 0 ? { nota: `<strong>Datos técnicos</strong><br>${a.tecnicos.map((t) => `${escapeHtml(t.etiqueta)}: ${escapeHtml(t.valor)}`).join("<br>")}` } : {}),
    marcaTagline: "Alertas de plataforma",
    piePorQueLlego: "Recibes este correo porque tu dirección está configurada como destino de alertas de plataforma.",
  });
}

export function correoResumenPlataforma(r: { readonly fecha: string; readonly narrativa: string; readonly alertas: number; readonly kpis: readonly FilaPlantilla[]; readonly filas: readonly FilaPlantilla[] }): CorreoListo {
  const fecha = new Intl.DateTimeFormat("es-MX", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${r.fecha}T00:00:00Z`));
  return componerCorreo(`Resumen diario de operación — ${fecha}`, {
    titulo: `Operación del ${fecha}`,
    preheader: r.narrativa.slice(0, 140),
    portada: "resumen",
    etiqueta: r.alertas > 0 ? { texto: r.alertas === 1 ? "1 alerta por revisar" : `${r.alertas} alertas por revisar`, color: COLOR_ETIQUETA.ambar } : { texto: "Sin alertas", color: COLOR_ETIQUETA.azul },
    parrafosHtml: [escapeHtml(r.narrativa).replace(/\n+/g, "<br>")],
    kpis: r.kpis,
    tabla: { filas: r.filas },
    boton: { texto: "Ver el resumen completo", url: `${URL_PANEL}/superadmin/parte-diario` },
    nota: "Correo informativo: no ejecuta ninguna acción ni contacta a ningún cliente.",
    marcaTagline: "Administración de la plataforma",
    piePorQueLlego: "Recibes este correo porque tu cuenta es superadministradora de atiende.",
  });
}

export function correoPrueba(c: { readonly organizacion: string; readonly diasAntes: number; readonly terminaEl: string; readonly url: string }): CorreoListo {
  const terminada = c.diasAntes === 0;
  const dias = c.diasAntes === 1 ? "1 día" : `${c.diasAntes} días`;
  const fin = new Date(c.terminaEl);
  const fecha = Number.isNaN(fin.getTime()) ? null : new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", day: "numeric", month: "long", year: "numeric" }).format(fin);
  const asunto = terminada ? "Tu prueba de atiende terminó: elige un plan" : `Tu prueba de atiende termina en ${dias}`;
  return componerCorreo(asunto, {
    titulo: terminada ? "Tu prueba terminó" : `Tu prueba termina en ${dias}`,
    preheader: "Revisa Plan y uso para elegir el plan de tu cuenta.",
    portada: "prueba",
    etiqueta: { texto: "Plan de tu cuenta", color: COLOR_ETIQUETA.ambar },
    parrafosHtml: [`La prueba de <strong>${escapeHtml(c.organizacion)}</strong> ${terminada ? "terminó" : `termina en ${dias}`}. Revisa Plan y uso para elegir el plan de tu cuenta.`],
    tabla: { filas: [{ etiqueta: "Restaurante", valor: c.organizacion }, ...(fecha ? [{ etiqueta: terminada ? "Terminó el" : "Termina el", valor: fecha }] : [])] },
    boton: { texto: "Ver Plan y uso", url: c.url },
    piePorQueLlego: "Recibes este correo porque administras esta cuenta de atiende.",
  });
}
