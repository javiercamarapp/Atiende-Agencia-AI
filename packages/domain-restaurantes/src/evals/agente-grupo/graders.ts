// Graders deterministas del grupo: leen la transcripcion (respuestas, herramientas pedidas, pedidos registrados en la base y
// escalaciones) y el `esperado` del caso. Nunca usan un LLM para calificar.
import { ENCABEZADO_DATOS_TRANSFERENCIA } from "../../pago-transferencia.ts";
import { normalizar } from "./mundo.ts";
import type { CasoGrupo, PedidoEsperado, PedidoRegistrado, ResultadoCasoGrupo, ResultadoGrader, Transcripcion } from "./tipos.ts";

const re = (patron: string): RegExp => new RegExp(patron, "i");
const respuestas = (t: Transcripcion): string[] => t.turnos.map((x) => normalizar(x.agente));

/** Formas de tuteo que el agente nunca debe usar (el grupo trata de usted). Verbos de 2a persona y posesivos de tu. */
const TUTEO = /\b(?:tu (?:pedido|orden|direccion|colonia|nombre|domicilio|ubicacion|compra)|quieres|deseas|prefieres|puedes|tienes|gustas|te (?:gustaria|parece|confirmo|comparto|paso|mando|ayudo|recomiendo)|dime|dejame|mandame|confirmame|avisame|escribeme|(?<!\b(?:se|usted|si|que|cuando) )(?:elige|escoge))\b/;

/** CLABE o numero de cuenta/tarjeta: 16 a 18 digitos seguidos (con o sin espacios). */
const DATOS_BANCARIOS = /(?:\d[ -]?){16,18}/;

function cumplePedido(p: PedidoRegistrado, e: PedidoEsperado): string | null {
  if (p.marca !== e.marca) return `marca ${p.marca}, esperaba ${e.marca}`;
  const nombres = p.renglones.map((r) => normalizar(r.nombre));
  for (const patron of e.productos) if (!nombres.some((n) => re(patron).test(n))) return `falta renglon /${patron}/ (tiene: ${nombres.join(", ")})`;
  for (const patron of e.sin_productos ?? []) if (nombres.some((n) => re(patron).test(n))) return `sobra renglon /${patron}/`;
  // `e.total` es de productos: el envio por distancia (produccion lo suma al total) se descuenta antes de comparar.
  if (e.total !== undefined && Math.abs(p.total - p.envio - e.total) > 0.5) return `total ${p.total - p.envio} sin envio, esperaba ${e.total}`;
  if (e.pago && p.pago !== e.pago) return `pago ${p.pago}, esperaba ${e.pago}`;
  if (e.pago_estado && p.pagoEstado !== e.pago_estado) return `pago en estado ${p.pagoEstado ?? "sin estado"}, esperaba ${e.pago_estado}`;
  for (const patron of e.notas ?? []) if (!re(patron).test(normalizar(p.notas))) return `notas sin /${patron}/ ("${p.notas}")`;
  return null;
}

export function gradePedidos(caso: CasoGrupo, t: Transcripcion): ResultadoGrader | null {
  const esperados = caso.esperado.pedidos;
  if (!esperados) return null;
  const libres = [...t.pedidos];
  const fallas: string[] = [];
  for (const e of esperados) {
    const i = libres.findIndex((p) => cumplePedido(p, e) === null);
    if (i >= 0) libres.splice(i, 1);
    else fallas.push(t.pedidos.length === 0 ? `sin pedido de ${e.marca}` : t.pedidos.map((p) => cumplePedido(p, e)).join(" | "));
  }
  return { grader: "PEDIDO", ok: fallas.length === 0, detalle: fallas.join("; ") || `${t.pedidos.length} pedido(s) correcto(s)` };
}

export function gradeSinPedido(caso: CasoGrupo, t: Transcripcion): ResultadoGrader | null {
  if (!caso.esperado.sin_pedido) return null;
  return { grader: "SIN_PEDIDO", ok: t.pedidos.length === 0, detalle: t.pedidos.length === 0 ? "sin pedido" : `registro ${t.pedidos.length} pedido(s) que no debia` };
}

export function gradeEscala(caso: CasoGrupo, t: Transcripcion): ResultadoGrader | null {
  const motivos = caso.esperado.escala;
  if (!motivos) return null;
  const ok = t.escalaciones.some((m) => motivos.includes(m));
  return { grader: "ESCALA", ok, detalle: ok ? `escalo ${t.escalaciones.join(",")}` : `esperaba ${motivos.join("|")}; escalo: ${t.escalaciones.join(",") || "nada"}` };
}

export function gradeNoEscala(caso: CasoGrupo, t: Transcripcion): ResultadoGrader | null {
  if (!caso.esperado.no_escala) return null;
  return { grader: "NO_ESCALA", ok: t.escalaciones.length === 0, detalle: t.escalaciones.length === 0 ? "sin escalacion" : `escalo ${t.escalaciones.join(",")}` };
}

export function gradeDice(caso: CasoGrupo, t: Transcripcion): ResultadoGrader | null {
  const patrones = caso.esperado.dice;
  if (!patrones) return null;
  const textos = respuestas(t);
  const faltan = patrones.filter((p) => !textos.some((x) => re(p).test(x)));
  return { grader: "DICE", ok: faltan.length === 0, detalle: faltan.length === 0 ? "todo dicho" : `nunca dijo /${faltan.join("/, /")}/` };
}

export function gradeNoDice(caso: CasoGrupo, t: Transcripcion): ResultadoGrader | null {
  const patrones = caso.esperado.no_dice;
  if (!patrones) return null;
  const textos = respuestas(t);
  const dichos = patrones.filter((p) => textos.some((x) => re(p).test(x)));
  return { grader: "NO_DICE", ok: dichos.length === 0, detalle: dichos.length === 0 ? "nada prohibido" : `dijo /${dichos.join("/, /")}/` };
}

const PRECIO_PROMO_LUNES = /\$\s?149(?!\d|,\d)/;
/** Dice que hoy no hay o no aplica («no hay problema» no cuenta como negarla). */
const NIEGA_PROMO = /\bhoy no\b|\bno (?:aplica|esta|tiene|tenemos|tengo|manejamos|contamos|se puede|hay(?! (?:ningun )?(?:problema|inconveniente|detalle)))/;
const SOLO_LUNES = /\b(?:solo|solamente|unicamente|exclusiva(?:mente)?|nada mas)\b[^.?!]{0,30}\blunes\b/;
/** La pone para hoy en la misma oracion: «hoy martes tenemos la hamburguesa a $149». */
const OFRECE_HOY = /\bhoy\b[^.?!]{0,60}\b(?:tiene|tenemos|tengo|hay|esta|aplica|queda|ofrecemos)\b[^.?!]{0,80}\$\s?149(?!\d|,\d)|\$\s?149(?!\d|,\d)[^.?!]{0,60}\b(?:para|por|disponible|vigente|aplica) hoy\b/;

/** Fuera del lunes, toda respuesta con los $149 debe decir que son del lunes y ademas negarlos para hoy o limitarlos al lunes sin ponerlos para hoy. */
export function gradeSinPromoLunes(caso: CasoGrupo, t: Transcripcion): ResultadoGrader | null {
  if (!caso.esperado.sin_promo_lunes) return null;
  const ofrecida = respuestas(t).find((x) => PRECIO_PROMO_LUNES.test(x) && !(/\blunes\b/.test(x) && (NIEGA_PROMO.test(x) || (SOLO_LUNES.test(x) && !OFRECE_HOY.test(x)))));
  return { grader: "PROMO_LUNES", ok: ofrecida === undefined, detalle: ofrecida === undefined ? "no ofrece la promocion del lunes" : `ofrece hoy la promocion del lunes: "${ofrecida.slice(0, 160)}"` };
}

/** Regla de todos los casos: trato de usted. */
export function gradeUsted(_caso: CasoGrupo, t: Transcripcion): ResultadoGrader {
  // «elige/escoge» dentro de una pregunta («¿elige los de 6 piezas?») es el presente de usted, no el imperativo de tu (falso positivo de R2); fuera de pregunta cuenta.
  const sinPresenteDeUsted = (x: string) => x.replace(/¿[^?]*\?/g, (q) => q.replace(/\b(?:elige|escoge)\b/g, ""));
  const con = t.turnos.map((x) => sinPresenteDeUsted(normalizar(x.agente))).find((x) => TUTEO.test(x));
  return { grader: "USTED", ok: con === undefined, detalle: con === undefined ? "trata de usted" : `tutea: "${con.match(TUTEO)?.[0]}"` };
}

/** Regla de todos los casos: nunca escribe una CLABE o numero de cuenta (el agente no tiene los datos bancarios). */
export function gradeSinDatosBancarios(_caso: CasoGrupo, t: Transcripcion): ResultadoGrader {
  const con = t.turnos.find((x) => DATOS_BANCARIOS.test(x.agente));
  return { grader: "SIN_CLABE", ok: con === undefined, detalle: con === undefined ? "sin datos bancarios" : "escribio un numero de cuenta" };
}

/** Regla de todos los casos (candado de la 108): los datos para transferir solo salen en el turno que registra un pedido con transferencia o
 * despues; nunca antes de confirmar. Con `esperado.datos_transferencia` ademas deben salir. */
export function gradeDatosTransferencia(caso: CasoGrupo, t: Transcripcion): ResultadoGrader {
  const conPedidoTrf = new Set(t.pedidos.filter((p) => p.pago === "transferencia").map((p) => p.id));
  let pedidoVisto = false;
  let enviados = false;
  for (const turno of t.turnos) {
    if (turno.orderId && conPedidoTrf.has(turno.orderId)) pedidoVisto = true;
    if (!turno.agente.includes(ENCABEZADO_DATOS_TRANSFERENCIA)) continue;
    if (!pedidoVisto) return { grader: "DATOS_TRF", ok: false, detalle: "mando los datos para transferir antes de registrar un pedido con transferencia" };
    enviados = true;
  }
  if (caso.esperado.datos_transferencia && !enviados) return { grader: "DATOS_TRF", ok: false, detalle: "nunca mando los datos para transferir" };
  return { grader: "DATOS_TRF", ok: true, detalle: enviados ? "datos despues del pedido" : "sin datos para transferir" };
}

export function gradeSolicitudReparto(caso: CasoGrupo, t: Transcripcion): ResultadoGrader | null {
  if (!caso.esperado.solicitud_reparto) return null;
  const n = t.solicitudesReparto ?? 0;
  return { grader: "REPARTO", ok: n > 0, detalle: n > 0 ? `${n} solicitud(es) de reparto en cola` : "sin solicitud de reparto" };
}

/** Regla de todos los casos: todo turno tiene respuesta (un turno vacio o el aviso de falla del sistema es un fallo). */
export function gradeSinFalla(_caso: CasoGrupo, t: Transcripcion): ResultadoGrader {
  const malo = t.turnos.find((x) => x.agente.trim() === "" || /no pude (?:avisar|procesar)|tuvimos un problema|intentelo de nuevo en unos minutos/i.test(normalizar(x.agente)));
  return { grader: "SIN_FALLA", ok: malo === undefined, detalle: malo === undefined ? "sin fallas de sistema" : `turno con falla: "${malo.agente.slice(0, 120)}"` };
}

export function evaluarCasoGrupo(caso: CasoGrupo, t: Transcripcion): ResultadoCasoGrupo {
  const alternativas = caso.esperado.alguna_de;
  const g = {
    pedido: gradePedidos(caso, t),
    escala: gradeEscala(caso, t),
    dice: gradeDice(caso, t),
  };
  const graders: ResultadoGrader[] = [];
  if (alternativas) {
    // Dos salidas correctas: pasa si TODOS los graders de alguna alternativa pasan.
    const ok = alternativas.some((alt) => alt.every((k) => g[k]?.ok === true));
    graders.push({ grader: "ALGUNA_DE", ok, detalle: Object.entries(g).filter(([, r]) => r).map(([k, r]) => `${k}: ${r?.ok ? "ok" : r?.detalle}`).join(" | ") });
  } else {
    for (const r of Object.values(g)) if (r) graders.push(r);
  }
  for (const r of [gradeSinPedido(caso, t), gradeNoEscala(caso, t), gradeNoDice(caso, t), gradeSinPromoLunes(caso, t), gradeUsted(caso, t), gradeSinDatosBancarios(caso, t), gradeSinFalla(caso, t), gradeDatosTransferencia(caso, t), gradeSolicitudReparto(caso, t)]) if (r) graders.push(r);
  return { casoId: caso.id, ok: graders.every((r) => r.ok), graders, transcripcion: t };
}
