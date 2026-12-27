// Escalera de proveedores de UNA llamada: abre el primer escalon que responde (Gemini Live -> cascada OpenRouter) y, si el escalon que atiende
// se cae a media llamada, la reconexion del controlador cae al SIGUIENTE (no reintenta al que acaba de fallar). Cuando no queda ninguno, `abrirSesion`
// lanza el ultimo error y la maquina de la llamada hace lo suyo: pregrabado `proveedor_caido` + persona/buzon con callback.
//
// Es POR LLAMADA (lleva estado: quien ya fallo, el tramo de cada escalon y lo que se dijo): se crea una por llamada con `crearEscaleraLlamada`.
// Al cambiar de escalon a media llamada la nueva sesion recibe, junto con la instruccion de la vertical, un resumen REDACTADO de lo ya dicho (la
// cascada no tiene el handle de reanudacion de Gemini) para no volver a saludar ni repreguntar.
import { VozNoConfiguradaError } from "./provider.ts";
import type { EscalonVoz } from "./config-plataforma.ts";
import { escalonAdmiteComponentes, motivoComponenteInvalido } from "./costo.ts";
import type { ComponenteCosto, TramoLlamada } from "./costo.ts";
import { redactarConversacion } from "./transcripcion.ts";
import { instruccionConReglasFijas } from "./llamada/cascada-v2/reglas-condicionales.ts";
import type { AbrirSesionLlamada, AperturaLlamada, ManejadoresSesion, VozSesionLlamada } from "./llamada/sesion.ts";

export interface EscalonLlamada {
  readonly id: EscalonVoz;
  readonly abrirSesion: AbrirSesionLlamada;
}

export interface EscaleraLlamada {
  /** Se le pasa al `ControladorLlamada` como `abrirSesion`. */
  readonly abrirSesion: AbrirSesionLlamada;
  /** Escalon que atiende ahora (o el ultimo que atendio); null si ninguno abrio todavia. */
  escalonActual(): EscalonVoz | null;
  /** Escalones que ya intentaron y fallaron en esta llamada, en orden. */
  fallidos(): readonly EscalonVoz[];
  /** Tramos de la llamada para el costo (cierra el que siga abierto). */
  tramos(): readonly TramoLlamada[];
  /** Avisos de costo que la sesion mando invalidos (NaN, infinito o negativo) y que NO se registraron: para registrar la falla sin PII. */
  costosInvalidos(): number;
}

export interface OpcionesEscalera {
  readonly ahora?: () => number;
  /** Cuantas lineas recientes se resumen al cambiar de escalon. */
  readonly lineasContexto?: number;
  /** Cuantas veces MAS puede reintentarse un escalon que se cayo a media llamada o fallo al abrir antes de darlo por perdido y pasar al siguiente (por omision 0:
   * el escalon que falla no se reintenta, comportamiento original). PM lo sube a sus reconexiones: con el 1011 intermitente de Gemini, reabrir el MISMO
   * escalon con espera creciente recupera la llamada (QA-PM-R2-voz-05); el controlador ya espacia los intentos con `reconexionEsperaMs`. */
  readonly reintentosPorEscalon?: number;
}

interface TramoAbierto {
  readonly escalon: EscalonVoz;
  readonly inicioMs: number;
  finMs: number | null;
  reportado: number;
  real: boolean;
  /** Desglose por componente (por proveedor) de lo reportado con un componente: vacio en los escalones que no lo mandan. */
  readonly componentes: Map<string, { unidad: ComponenteCosto["unidad"]; cantidad: number; costoMicroUsd: number; estimado: boolean }>;
}

export function crearEscaleraLlamada(escalones: readonly EscalonLlamada[], opts: OpcionesEscalera = {}): EscaleraLlamada {
  const ahora = opts.ahora ?? (() => Date.now());
  const lineasContexto = opts.lineasContexto ?? 12;
  const reintentos = Math.max(0, opts.reintentosPorEscalon ?? 0);
  const fallos = new Map<EscalonVoz, number>();
  /** Cuenta un fallo del escalon; `true` = ya agoto sus reintentos y queda fuera de esta llamada. */
  const registrarFallo = (id: EscalonVoz, definitivo = false): boolean => {
    const n = (fallos.get(id) ?? 0) + 1;
    fallos.set(id, n);
    if (!definitivo && n <= reintentos) return false;
    if (!fallidos.includes(id)) fallidos.push(id);
    return true;
  };
  const fallidos: EscalonVoz[] = [];
  const dicho: { rol: "cliente" | "agente"; texto: string }[] = [];
  const tramos: TramoAbierto[] = [];
  let actual: EscalonVoz | null = null;
  let invalidos = 0;

  const cerrarTramo = (t: TramoAbierto): void => {
    if (t.finMs === null) t.finMs = ahora();
  };

  const abrirSesion: AbrirSesionLlamada = async (apertura, manejadores) => {
    let ultimoError: unknown = new Error("Ningun escalon de voz esta configurado.");
    for (const escalon of escalones) {
      if (fallidos.includes(escalon.id)) continue;
      const tramo: TramoAbierto = { escalon: escalon.id, inicioMs: ahora(), finMs: null, reportado: 0, real: false, componentes: new Map() };
      const envueltos: ManejadoresSesion = {
        ...manejadores,
        agenteDijo: (texto) => {
          dicho.push({ rol: "agente", texto });
          manejadores.agenteDijo(texto);
        },
        usuarioDijo: (texto) => {
          dicho.push({ rol: "cliente", texto });
          manejadores.usuarioDijo?.(texto);
        },
        costo: (microUsd, real, componente) => {
          // Un costo no finito o negativo no se suma ni se reenvia (un NaN envenenaria el total y desactivaria el tope por llamada): se descarta y se cuenta.
          if (typeof microUsd !== "number" || !Number.isFinite(microUsd) || microUsd < 0) {
            invalidos += 1;
            return;
          }
          // Un componente incoherente (proveedor/unidad/costoReal) o en un escalon sin desglose (Gemini) no rompe la llamada ni el total: queda en el remanente del
          // escalon, sin desglose y sin marcar el costo como real (solo el aporte SIN componente puede marcar real el remanente).
          const desglosa = componente !== undefined && escalonAdmiteComponentes(escalon.id) && motivoComponenteInvalido({ ...componente, costoReal: real === true }) === null;
          tramo.reportado += microUsd;
          if (real === true && componente === undefined) tramo.real = true;
          if (desglosa) {
            const acum = tramo.componentes.get(componente.proveedor) ?? { unidad: componente.unidad, cantidad: 0, costoMicroUsd: 0, estimado: false };
            acum.cantidad += Number.isFinite(componente.cantidad) && componente.cantidad > 0 ? componente.cantidad : 0;
            acum.costoMicroUsd += microUsd;
            if (real !== true && microUsd > 0) acum.estimado = true;
            tramo.componentes.set(componente.proveedor, acum);
          }
          manejadores.costo?.(microUsd, real, componente);
        },
        caido: (razon, handle) => {
          // El escalon que atendia se cayo: se cierra su tramo y, agotados sus reintentos (por omision ninguno), NO se reintenta en esta llamada.
          cerrarTramo(tramo);
          registrarFallo(escalon.id);
          manejadores.caido(razon, handle);
        },
      };
      // Solo se avisa de "reconexion" si la llamada YA estaba en curso (hubo un tramo abierto o algo dicho). Si el escalon fallo al ABRIR, nadie ha hablado:
      // el de respaldo debe saludar con la instruccion original.
      const aMitadDeLlamada = tramos.length > 0 || dicho.length > 0;
      const instruccion = fallidos.length > 0 && aMitadDeLlamada ? `${apertura.instruccion}${resumenContexto(dicho, lineasContexto)}` : apertura.instruccion;
      // Una reanudacion con handle solo vale para el escalon que lo emitio (Gemini): los demas abren de cero con el resumen.
      // Reglas condicionales: solo la cascada v2 las agrega por tema; a los demas escalones van todas dentro de la instruccion (ninguna regla se pierde al caer).
      const { reglasCondicionales, ...resto } = apertura;
      const aperturaEscalon: AperturaLlamada =
        escalon.id === "cascada-v2"
          ? { ...apertura, instruccion, reanudarHandle: null }
          : { ...resto, instruccion: instruccionConReglasFijas(instruccion, reglasCondicionales), reanudarHandle: escalon.id === "gemini-3.8-live" ? apertura.reanudarHandle ?? null : null };
      try {
        const sesion = await escalon.abrirSesion(aperturaEscalon, envueltos);
        tramos.push(tramo);
        actual = escalon.id;
        return envolverSesion(sesion, tramo, cerrarTramo);
      } catch (err) {
        ultimoError = err;
        // Con reintentos pendientes el intento falla aqui (el controlador espera y vuelve a llamar) en vez de saltar de inmediato al siguiente escalon.
        // Sin credencial no hay nada que reintentar.
        if (!registrarFallo(escalon.id, err instanceof VozNoConfiguradaError)) throw err;
      }
    }
    throw ultimoError;
  };

  return {
    abrirSesion,
    escalonActual: () => actual,
    fallidos: () => [...fallidos],
    costosInvalidos: () => invalidos,
    tramos: () =>
      tramos.map((t) => {
        cerrarTramo(t);
        return { escalon: t.escalon, duracionS: Math.max(0, ((t.finMs ?? t.inicioMs) - t.inicioMs) / 1000), costoReportadoMicroUsd: t.reportado, ...(t.real ? { costoReal: true } : {}),
          ...(t.componentes.size > 0 ? { componentes: [...t.componentes].map(([proveedor, c]) => ({ proveedor, unidad: c.unidad, cantidad: c.cantidad, costoMicroUsd: Math.floor(c.costoMicroUsd), costoReal: !c.estimado })) } : {}),
        };
      }),
  };
}

function envolverSesion(sesion: VozSesionLlamada, tramo: TramoAbierto, cerrarTramo: (t: TramoAbierto) => void): VozSesionLlamada {
  return {
    enviarTexto: (t) => sesion.enviarTexto(t),
    ...(sesion.enviarAudio ? { enviarAudio: (pcm: Uint8Array) => sesion.enviarAudio?.(pcm) } : {}),
    interrumpir: () => sesion.interrumpir(),
    ...(sesion.silenciarTurnoPendiente ? { silenciarTurnoPendiente: () => sesion.silenciarTurnoPendiente?.() } : {}),
    cerrar: async () => {
      cerrarTramo(tramo);
      await sesion.cerrar();
    },
  };
}

function resumenContexto(dicho: readonly { readonly rol: "cliente" | "agente"; readonly texto: string }[], n: number): string {
  if (dicho.length === 0) return "\n\nLa llamada se reconecto por una falla tecnica: continua con naturalidad, sin volver a saludar.";
  const limpios = redactarConversacion(dicho, { retenerFinal: true });
  const recientes = dicho.map((d, i) => `${d.rol === "cliente" ? "Cliente" : "Agente"}: ${limpios[i]}`).slice(-n);
  return `\n\nLa llamada se reconecto por una falla tecnica. Lo dicho hasta ahora (continua sin volver a saludar ni repetir lo ya resuelto):\n${recientes.join("\n")}`;
}
