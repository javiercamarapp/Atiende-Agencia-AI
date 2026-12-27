// Botones que se repiten en todos los diálogos, para pantallas que traducen con su propio módulo. Se leen al pintar: siguen el idioma activo.
import { traductorActivo } from "@atiende/ui";
import { comun } from "@atiende/ui/i18n/comun";
import { datos } from "@atiende/ui/i18n/datos";

const t = traductorActivo(comun, datos);

export const textoBoton = {
  cancelar: (): string => t("comun.cancelar"),
  cerrar: (): string => t("comun.cerrar"),
  guardar: (): string => t("comun.guardar"),
  guardando: (): string => t("datos.guardando"),
};
