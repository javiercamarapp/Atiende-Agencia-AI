// Reglas de Meta para una plantilla de WhatsApp, comprobadas ANTES de mandarla a revision. Modulo puro (lo usan las pruebas y scripts/plantillas-meta).
// Fuentes (consultadas el 24-dic-2026), bajo https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/ :
//   overview (nombre, formato posicional) · components (limites) · template-review (variables y rechazos) · template-categorization (categorias) ·
//   authentication-templates/copy-code-button-authentication-templates y time-to-live (codigo de acceso).
import type { PlantillaMeta } from "./plantillas-meta.ts";

export const LIMITES_META = {
  nombre: 512,
  encabezado: 60,
  cuerpo: 1024,
  pie: 60,
  /** Meta publica 40 en su documentacion actual; antes eran 25. Se usa el menor. */
  boton: 25,
  botones: 10,
  codigo: 15,
  vigenciaCodigoMinutos: { min: 1, max: 90 },
  ttlAutenticacionSegundos: { min: 30, max: 900 },
} as const;

/** Criterios de la casa donde Meta no da una cifra («demasiadas variables para el largo del mensaje»). */
const PALABRAS_POR_VARIABLE = 4;

const EMOJI = /\p{Extended_Pictographic}/u;
/** Palabras de venta que harian que Meta reclasifique una plantilla de utilidad como marketing. */
const PROMOCIONAL = /\b(?:promoci[oó]n(?:es)?|descuentos?|ofertas?|cup[oó]n(?:es)?|cortes[ií]a|gratis|2x1|aprovech\w*)\b/i;

/** Devuelve los incumplimientos (vacio = lista para revision). */
export function validarPlantillaMeta(p: PlantillaMeta): readonly string[] {
  const e: string[] = [];
  const exige = (ok: boolean, texto: string): void => {
    if (!ok) e.push(`${p.nombre}: ${texto}`);
  };
  exige(/^[a-z0-9_]+$/.test(p.nombre) && p.nombre.length <= LIMITES_META.nombre, "nombre: solo minusculas, digitos y guion bajo");
  exige(p.idioma === "es_MX", "idioma distinto de es_MX");
  // Mismas formas que los CHECK de core.whatsapp_plantilla (migracion 0050).
  exige(/^[a-z][a-z0-9_.]{0,79}$/.test(p.evento), "evento invalido para el catalogo");
  exige(p.variables.length <= 10, "mas de 10 variables");
  for (const v of p.variables) {
    exige(/^[a-z][a-z0-9_]{0,39}$/.test(v.nombre), `variable «${v.nombre}» invalida para el catalogo`);
    exige(v.ejemplo.trim().length > 0, `variable «${v.nombre}» sin ejemplo`);
    exige(!/[#$%{}\r\n\t]/.test(v.ejemplo), `ejemplo de «${v.nombre}» con caracteres especiales`);
  }

  if (p.categoria === "AUTHENTICATION") {
    exige(p.variables.length === 1 && (p.variables[0]?.ejemplo.length ?? 99) <= LIMITES_META.codigo, "autenticacion: un solo codigo de hasta 15 caracteres");
    exige(Number.isInteger(p.vigenciaMinutos) && p.vigenciaMinutos >= LIMITES_META.vigenciaCodigoMinutos.min && p.vigenciaMinutos <= LIMITES_META.vigenciaCodigoMinutos.max, "vigencia del codigo fuera de 1 a 90 minutos");
    const ttl = p.vigenciaMinutos * 60;
    exige(ttl >= LIMITES_META.ttlAutenticacionSegundos.min && ttl <= LIMITES_META.ttlAutenticacionSegundos.max, "tiempo de entrega fuera de 30 a 900 segundos");
    exige(p.textoBoton.length > 0 && p.textoBoton.length <= LIMITES_META.boton, "texto del boton demasiado largo o vacio");
    return e;
  }

  exige(p.encabezado.length > 0 && p.encabezado.length <= LIMITES_META.encabezado, "encabezado vacio o de mas de 60 caracteres");
  exige(!/[*_~`\r\n{}]/.test(p.encabezado), "encabezado con formato, saltos de linea o variables");
  exige(p.pie.length > 0 && p.pie.length <= LIMITES_META.pie && !/[{}\r\n]/.test(p.pie), "pie vacio, con variables o de mas de 60 caracteres");
  exige(p.cuerpo.length > 0 && p.cuerpo.length <= LIMITES_META.cuerpo, "cuerpo vacio o de mas de 1024 caracteres");

  const numeros = [...p.cuerpo.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  exige(!/[{}]/.test(p.cuerpo.replace(/\{\{\d+\}\}/g, "")), "llaves mal formadas en el cuerpo");
  exige(numeros.length === p.variables.length && numeros.every((n, i) => n === i + 1), "las variables no son consecutivas desde {{1}} o no coinciden con la lista");
  // Un punto final tras la variable no la salva: el revisor la considera colgando.
  const sinPuntuacion = p.cuerpo.replace(/^[\s\p{P}]*(?=\{\{)/u, "").replace(/(?<=\}\})[\s\p{P}]*$/u, "");
  exige(!/^\{\{\d+\}\}/.test(sinPuntuacion) && !/\{\{\d+\}\}$/.test(sinPuntuacion), "el cuerpo empieza o termina con una variable");
  exige(!/\}\}\{\{/.test(p.cuerpo), "dos variables pegadas");
  exige(!/\n{3,}/.test(p.cuerpo), "mas de dos saltos de linea seguidos");
  const palabras = p.cuerpo.replace(/\{\{\d+\}\}/g, " ").split(/\s+/).filter((w) => /\p{L}/u.test(w)).length;
  exige(palabras >= numeros.length * PALABRAS_POR_VARIABLE, "demasiadas variables para el largo del mensaje");

  exige(p.botones.length <= LIMITES_META.botones, "mas de 10 botones");
  exige(new Set(p.botones).size === p.botones.length, "botones repetidos");
  for (const b of p.botones) exige(b.length > 0 && b.length <= LIMITES_META.boton && !/[{}]/.test(b), `boton «${b}» vacio, con variables o demasiado largo`);

  const visible = [p.encabezado, p.cuerpo, p.pie, ...p.botones].join("\n");
  exige(!EMOJI.test(visible), "lleva emojis");
  if (p.categoria === "MARKETING") exige(/responda BAJA/i.test(p.pie), "marketing sin instruccion de baja");
  else exige(!PROMOCIONAL.test(visible), "utilidad con contenido promocional (Meta la pasaria a marketing)");
  return e;
}

/** Valida el conjunto: ademas de cada plantilla, nombres y eventos unicos y ningun texto repetido (Meta rechaza duplicados de cuerpo y pie). */
export function validarCatalogoMeta(plantillas: readonly PlantillaMeta[]): readonly string[] {
  const e = plantillas.flatMap((p) => validarPlantillaMeta(p));
  const repetidos = (valores: readonly string[]): string[] => [...new Set(valores.filter((v, i) => valores.indexOf(v) !== i))];
  for (const n of repetidos(plantillas.map((p) => p.nombre))) e.push(`nombre repetido: ${n}`);
  for (const n of repetidos(plantillas.map((p) => p.evento))) e.push(`evento repetido: ${n}`);
  for (const n of repetidos(plantillas.flatMap((p) => (p.categoria === "AUTHENTICATION" ? [] : [`${p.cuerpo}|${p.pie}`])))) e.push(`texto repetido: ${n.slice(0, 60)}`);
  return e;
}
