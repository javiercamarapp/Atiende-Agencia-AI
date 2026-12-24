// Nombre humano de cada uso de IA (rol del gateway, «restaurantes:whatsapp_agent») y de cada tarea automatica (ruta interna; mismos nombres
// que Operacion). Lo que aun no tiene nombre se muestra legible a partir de su clave, nunca con la ruta ni el prefijo.
import { traductorActivo } from "@atiende/ui";
import type { Clave } from "@atiende/ui";
import { superadminAgentes } from "@atiende/ui/i18n/superadmin/agentes";
import { superadminOperacion } from "@atiende/ui/i18n/superadmin/operacion";
import { nombreTarea } from "./nombres-plataforma.ts";

const tr = traductorActivo(superadminAgentes, superadminOperacion);

export function nombreIa(id: string): string {
  if (id.startsWith("/")) return nombreTarea(tr, id);
  const corto = id.split(":").pop() || id;
  const clave = `superadmin.agentes.rol.${corto}`;
  if (clave in superadminAgentes) return tr(clave as Clave);
  const legible = corto.replace(/[-_]+/g, " ");
  return legible.charAt(0).toUpperCase() + legible.slice(1);
}
