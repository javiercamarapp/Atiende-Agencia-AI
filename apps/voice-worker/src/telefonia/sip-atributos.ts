// Lectura PURA de los atributos del participante SIP de LiveKit (sin cargar el SDK nativo): numero marcado (DNIS), origen y desvio.
export interface InfoParticipanteSip {
  readonly dnis: string | null;
  readonly sipFrom: string | null;
  readonly desviadaDesde: string | null;
  /** La red certifico el numero de origen (atestacion completa). Sin cabecera configurada, ausente o con cualquier otro valor: `false`. */
  readonly numeroCertificado: boolean;
}

/** Unico valor que certifica el numero: atestacion «A» (el operador de origen responde por el cliente Y por el numero). «B» y «C» solo dicen por donde entro la llamada. */
const ATESTACION_COMPLETA_RE = /^TN-Validation-Passed-A$/i;

/** Lee del participante SIP lo que la telefonia reporta de la llamada. `cabeceraCertificacion` = encabezado en el que el proveedor de la troncal pone el resultado de
 * verificar el numero (`VOZ_SIP_CABECERA_CERTIFICACION`); sin ella ningun numero cuenta como certificado. */
export function infoDeParticipanteSip(atributos: Readonly<Record<string, string>>, cabeceraCertificacion: string | null = null): InfoParticipanteSip {
  const limpio = (v: string | undefined): string | null => (typeof v === "string" && v.trim() !== "" && v.length <= 256 ? v.trim() : null);
  const origen = limpio(atributos["sip.phoneNumber"]);
  // La URI sintetica permite reutilizar `extraerTelefonoSipFrom` (que ya trata "anonymous", "unavailable", etc. como llamante sin telefono).
  const sipFrom = origen === null ? null : `<sip:${origen.replace(/[<>;\s@]/g, "")}@sip.livekit.invalid;user=phone>`;
  let desviada: string | null = null;
  for (const [clave, valor] of Object.entries(atributos)) {
    const k = clave.toLowerCase();
    if (!k.startsWith("sip.h.")) continue;
    if (k.includes("diversion") || k.includes("history-info") || k.includes("forwarded") || k.includes("p-called-party")) {
      desviada = limpio(valor);
      if (desviada) break;
    }
  }
  // Si la cabecera llega repetida (con otra capitalizacion) todas tienen que decir lo mismo.
  const certificaciones = cabeceraCertificacion === null ? [] : Object.entries(atributos).filter(([k]) => k.toLowerCase() === `sip.h.${cabeceraCertificacion.toLowerCase()}`);
  const numeroCertificado = origen !== null && certificaciones.length > 0 && certificaciones.every(([, v]) => ATESTACION_COMPLETA_RE.test(v.trim()));
  return { dnis: limpio(atributos["sip.trunkPhoneNumber"]), sipFrom, desviadaDesde: desviada, numeroCertificado };
}

