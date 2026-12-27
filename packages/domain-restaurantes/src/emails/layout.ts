// El marco visual vive en @atiende/core-email (una sola copia para toda la plataforma); aqui solo se reexporta para no cambiar los imports del dominio.
export { COLOR_ETIQUETA, componerCorreo, escapeHtml, pareceEnlace, renderCorreo, URL_PANEL } from "@atiende/core-email";
export type { CorreoListo, EtiquetaPlantilla, FilaPlantilla, SeccionPlantilla } from "@atiende/core-email";
