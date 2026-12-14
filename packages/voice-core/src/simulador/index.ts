export * from "./tipos.ts";
export { CerebroGuionado } from "./cerebro-guionado.ts";
export { correrGuionConAdaptador, esperarTurnoDelCliente, proveedorFalsoGuionado } from "./correr-guion.ts";
export type { AdaptadorSimulador, ClienteReactivo, OpcionesCorrida, ProveedorSimulable } from "./correr-guion.ts";
export { fetchSinAudio } from "./fetch-sin-audio.ts";
export { importesDeTotalHablado, importesHablados, numeroEnPalabras, numerosDe, totalesDe } from "./importes-hablados.ts";
export { G_BARGE_IN, G_PRECIO_HABLADO, G_PREGRABADOS, G_RESULTADO, G_SIN_TARJETA, G_TONO_USTED, evaluarConGraders, graderPrecioHablado, graderSinPiiLog, graderTools, logContieneSensible, mal, ok } from "./graders-voz.ts";
export type { Grader, ImporteDeRegla, LlamadaGradeable } from "./graders-voz.ts";
