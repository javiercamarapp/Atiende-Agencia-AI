// Bitacora en palabras: la API guarda codigos de accion, nombres de campo y valores como «price=90 isAvailable=true (sucursal <id>)» o el JSON de las
// reglas de una sucursal. Aqui se traducen para la persona (en el idioma activo). Lo que no se reconoce se muestra tal cual: nunca se oculta un cambio.
import { formatMoney, horaReloj, traductorActivo } from "@atiende/ui";
import type { Clave } from "@atiende/ui";
import { restaurantesAuditoria } from "@atiende/ui/i18n/restaurantes/auditoria";

const tr = traductorActivo(restaurantesAuditoria);
const texto = (clave: string): string | null => (clave in restaurantesAuditoria ? tr(clave as Clave) : null);

/** «producto.precio_actualizado» -> «Precio actualizado»; un codigo desconocido se lee sin guiones. */
export function textoAccion(action: string): string {
  const partes = action.split(".");
  const crudo = (partes.length > 1 ? partes.slice(1) : partes).join(" ").replace(/_/g, " ");
  return texto(`restaurantes.auditoria.accion.${action}`) ?? crudo.charAt(0).toUpperCase() + crudo.slice(1);
}

const nombreCampo = (campo: string): string => texto(`restaurantes.auditoria.campo.${campo}`) ?? campo.replace(/_/g, " ");

/** «price,isAvailable» -> «Precio, Disponible»; «formato=csv» -> «Formato: csv». */
export function textoCampo(campo: string | null): string | null {
  if (campo === null) return null;
  return campo
    .split(",")
    .map((c) => {
      const [clave, valor] = c.trim().split("=");
      return valor === undefined ? nombreCampo(clave!) : `${nombreCampo(clave!)}: ${valor}`;
    })
    .join(", ");
}

const DINERO = new Set(["price", "pedidoMinimoDomicilio", "pedidoMinimoRecoger"]);
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function escalar(clave: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return tr("restaurantes.auditoria.valor.sinDefinir");
  if (v === true || v === "true") return tr("restaurantes.auditoria.valor.si");
  if (v === false || v === "false") return tr("restaurantes.auditoria.valor.no");
  if (DINERO.has(clave) && Number.isFinite(Number(v))) return `$${formatMoney(Number(v))}`;
  if (clave === "verticalRole" || clave === "rol") return texto(`restaurantes.auditoria.valor.rol.${String(v)}`) ?? String(v);
  if (clave === "propinaPolitica") return texto(`restaurantes.auditoria.valor.propina.${String(v)}`) ?? String(v);
  if (Array.isArray(v)) return v.map((x) => (typeof x === "object" && x !== null ? turno(x as Record<string, unknown>) : String(x))).join("; ");
  if (typeof v === "object") return Object.entries(v).map(([k, x]) => `${nombreCampo(k)}: ${escalar(k, x)}`).join(", ");
  return String(v);
}

/** Un turno del horario se lee «12 p.m. – 11 p.m.»; cualquier otro objeto, campo por campo. */
function turno(o: Record<string, unknown>): string {
  const de = o["abre"] ?? o["inicia"];
  const a = o["cierra"] ?? o["termina"];
  if (typeof de !== "string" || typeof a !== "string") return escalar("", o);
  return `${typeof o["nombre"] === "string" ? `${o["nombre"]} ` : ""}${horaReloj(de)} – ${horaReloj(a)}`;
}

function objeto(v: string | null): Record<string, unknown> | null {
  if (!v?.startsWith("{")) return null;
  try {
    return JSON.parse(v) as Record<string, unknown>;
  } catch {
    return null; // recortado por la bitacora
  }
}

function plano(campo: string | null, v: string | null, sucursales: ReadonlyMap<string, string>): string | null {
  if (v === null) return null;
  if (v.startsWith("[")) {
    try {
      return escalar(campo ?? "", JSON.parse(v));
    } catch {
      return v;
    }
  }
  const unico = campo !== null && !campo.includes(",") ? campo : "";
  // Primero los pares «clave=valor» y luego el identificador de la sucursal.
  const legible = /^\w+=/.test(v)
    ? v.replace(/(\w+)=(\S+)/g, (_, k: string, x: string) => `${nombreCampo(k)}: ${escalar(k, x)},`).replace(/,(\s*\(|$)/g, "$1")
    : /^(sin registro previo)/.test(v)
      ? v.replace(/^sin registro previo/, tr("restaurantes.auditoria.valor.sinRegistro"))
      : escalar(unico, v);
  return legible
    // Invitacion: «correo (rol)».
    .replace(/ \((\w{1,40})\)$/, (todo, rol: string) => {
      const nombre = legible.includes("@") ? texto(`restaurantes.auditoria.valor.rol.${rol}`) : null;
      return nombre === null ? todo : ` (${nombre})`;
    })
    .replace(/\(sucursal ([0-9a-f-]{36})\)/gi, (_, id: string) => `· ${sucursales.get(id.toLowerCase()) ?? tr("restaurantes.auditoria.valor.otraSucursal")}`)
    .replace(UUID, (id) => sucursales.get(id.toLowerCase()) ?? id);
}

/** Antes y despues en palabras. De unas reglas guardadas completas (JSON) solo se muestra lo que cambio. */
export function textoCambio(
  item: { readonly campo: string | null; readonly antes: string | null; readonly despues: string | null },
  sucursales: ReadonlyMap<string, string>,
): { readonly antes: string | null; readonly despues: string | null } {
  const a = objeto(item.antes);
  const d = objeto(item.despues);
  if (a === null && d === null) return { antes: plano(item.campo, item.antes, sucursales), despues: plano(item.campo, item.despues, sucursales) };
  const claves = [...new Set([...Object.keys(a ?? {}), ...Object.keys(d ?? {})])].filter((k) => a === null || d === null || JSON.stringify(a[k]) !== JSON.stringify(d[k]));
  const lado = (o: Record<string, unknown> | null, crudo: string | null) =>
    o === null ? plano(item.campo, crudo, sucursales) : claves.map((k) => `${nombreCampo(k)}: ${escalar(k, o[k])}`).join(" · ").replace(UUID, (id) => sucursales.get(id.toLowerCase()) ?? id);
  return { antes: lado(a, item.antes), despues: lado(d, item.despues) };
}
