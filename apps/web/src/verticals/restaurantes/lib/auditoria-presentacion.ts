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
    ? v.replace(/\S+/g, (trozo) => { const p = /^(\w+)=(.+)$/s.exec(trozo); return p ? `${nombreCampo(p[1]!)}: ${escalar(p[1]!, p[2]!)},` : trozo; }).replace(/,(\s*\(|$)/g, "$1")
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

interface ItemCambio {
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string | null;
  readonly campo: string | null;
  readonly antes: string | null;
  readonly despues: string | null;
}

// Aquí el registro no habla de un producto ya existente: la categoría y el menú copiado guardan otro identificador, y el recién creado ya trae su nombre.
const SIN_PRODUCTO = new Set(["producto.creado", "producto.menu_copiado_de_sucursal"]);

/** El producto del que habla el registro, si lo identifica. */
export function productoDe(item: Pick<ItemCambio, "action" | "entityType" | "entityId">): string | null {
  return item.entityType === "producto" && item.action.startsWith("producto.") && !SIN_PRODUCTO.has(item.action) ? item.entityId : null;
}

/** «price=90 isAvailable=true (sucursal <id>)» en pares; `null` si no tiene esa forma. */
function pares(v: string | null): { readonly valores: ReadonlyMap<string, string>; readonly sucursal: string | null } | null {
  if (!v) return null;
  // Palabra por palabra y no con una sola expresión: el texto lo escribió otra persona (un nombre de platillo) y su costo tiene que crecer con su largo.
  const fin = /\(sucursal ([0-9a-f-]{36})\)$/i.exec(v);
  const valores = new Map<string, string>();
  for (const palabra of (fin ? v.slice(0, fin.index) : v).trimEnd().split(" ")) {
    const igual = palabra.indexOf("=");
    if (igual < 1 || igual === palabra.length - 1 || /\W/.test(palabra.slice(0, igual)) || /\s/.test(palabra)) return null;
    valores.set(palabra.slice(0, igual), palabra.slice(igual + 1));
  }
  return { valores, sucursal: fin?.[1] ?? null };
}

/** El cambio en renglones: «Precio de Cochinita pibil en Centro: $90.00 → $95.00». De varios valores juntos solo salen los que cambiaron. */
export function lineasCambio(item: ItemCambio, sucursales: ReadonlyMap<string, string>, productos: ReadonlyMap<string, string>): readonly string[] {
  const id = productoDe(item);
  const esDeProducto = item.entityType === "producto" && item.action.startsWith("producto.") && !SIN_PRODUCTO.has(item.action);
  const producto = (id !== null && productos.get(id)) || tr("restaurantes.auditoria.unProducto");
  const con = (campo: string): string => (esDeProducto ? tr("restaurantes.auditoria.campoDe", { campo, producto }) : campo);
  const [a, d] = [pares(item.antes), pares(item.despues)];
  if (a && d && a.sucursal === d.sucursal) {
    const cambiaron = [...d.valores.keys()].filter((k) => a.valores.get(k) !== d.valores.get(k));
    const lugar = d.sucursal === null ? "" : ` · ${sucursales.get(d.sucursal.toLowerCase()) ?? tr("restaurantes.auditoria.valor.otraSucursal")}`;
    if (cambiaron.length > 0) return cambiaron.map((k) => `${con(nombreCampo(k))}: ${escalar(k, a.valores.get(k))} → ${escalar(k, d.valores.get(k))}${lugar}`);
  }
  const { antes, despues } = textoCambio(item, sucursales);
  const campo = textoCampo(item.campo);
  const cambio = antes !== null || despues !== null ? `${antes ?? "—"} → ${despues ?? "—"}` : null;
  if (campo === null && cambio === null) return esDeProducto && id !== null && productos.has(id) ? [producto] : [];
  return [[campo === null ? null : con(campo), cambio].filter((x) => x !== null).join(": ")];
}
