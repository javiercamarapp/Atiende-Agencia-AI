// Avisos de carga, captura y verificación de la consola, en el idioma activo. Se usan fuera del render (manejadores y clientes HTTP).
import { traductorActivo } from "@atiende/ui";
import { superadminComun } from "@atiende/ui/i18n/superadmin/comun";

const tr = traductorActivo(superadminComun);

type ClaveAviso = keyof typeof superadminComun extends infer K ? (K extends `superadmin.comun.error.${infer A}` ? A : never) : never;

export const mensajeAviso = (clave: ClaveAviso): string => tr(`superadmin.comun.error.${clave}`);
