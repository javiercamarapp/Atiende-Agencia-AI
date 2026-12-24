// Mapeo de `restaurant_staff.role` (origen) -> `platformRole` (core-tenancy) +
// `verticalRole` (opaco, string). Ver diseño Fase 1 §1.1 para la justificación
// completa del mapeo.
export type RestaurantesRole = "owner" | "admin" | "staff" | "repartidor";
export const RESTAURANTES_ROLES: readonly RestaurantesRole[] = ["owner", "admin", "staff", "repartidor"];

// platformRole = techo común que core-auth entiende SIN saber nada de restaurantes.
// Mapeo elegido para preservar el comportamiento de hoy: solo owner/admin/staff
// pasan can_manage_restaurant() (gestión de catálogo/branches/customers/promos, ver
// 20260904065000_tenant_role_matrix.sql en el origen); repartidor tiene acceso
// acotado a SU propio pedido/perfil, nunca gestión — platformRole="member" para los
// 4, la distinción fina la hace SIEMPRE assertVerticalRole() con RESTAURANTES_ROLES,
// nunca platformRole (mismo principio ya documentado en core-tenancy/session.ts).
export const PLATFORM_ROLE_BY_VERTICAL_ROLE: Record<RestaurantesRole, "owner" | "admin" | "member"> = {
  owner: "owner",
  admin: "admin",
  staff: "member",
  repartidor: "member",
};

/** == can_manage_restaurant() del origen: gestión de catálogo/sucursales/clientes. Incluye al `staff` (encargado y cajero), que OPERA pedidos y cuadra su
 * turno pero no ve dinero agregado: cualquier ruta que devuelva ventas, gasto de clientes o contabilidad pide la acción `ventas.ver`, nunca esta lista. */
export const MANAGER_ROLES: readonly RestaurantesRole[] = ["owner", "admin", "staff"];

/**
 * Fase 8 — el único verticalRole autorizado en las rutas `.../repartidor/*` (ver
 * apps/api/.../restaurantes/repartidor-orders.ts). Deliberadamente disjunto de
 * MANAGER_ROLES: un repartidor nunca gana acceso de gestión, y MANAGER_ROLES nunca
 * gana el acceso acotado-a-lo-propio de un repartidor (son dos superficies HTTP
 * distintas, cada una con su propio `assertVerticalRole`) — mismo principio que ya
 * documenta el comentario de cabecera de este archivo.
 */
export const REPARTIDOR_ROLES: readonly RestaurantesRole[] = ["repartidor"];

/**
 * Fase 10 — quién puede invitar staff nuevo (ver diseño del gap en
 * `packages/db/migrations/0002_staff_invite_schema.sql` y
 * `apps/api/src/routes/verticals/restaurantes/admin-staff.ts`): solo owner/admin,
 * NUNCA "staff" ni "repartidor" — deliberadamente más angosto que MANAGER_ROLES
 * (que sí incluye "staff" para gestión de catálogo/sucursales/clientes, una
 * superficie distinta y de menor riesgo que crear una cuenta con acceso al
 * negocio). El techo real de a QUIÉN puede invitar cada uno (ej. admin no puede
 * invitar a otro owner) lo resuelve `@atiende/core-authz::canInviteStaff` sobre el
 * `platformRole` mapeado — esta lista es solo el primer filtro (quién llega
 * siquiera a la ruta), mismo patrón de dos capas que MANAGER_ROLES/REPARTIDOR_ROLES.
 */
export const STAFF_INVITE_ROLES: readonly RestaurantesRole[] = ["owner", "admin"];

/** Solo el dueño: datos bancarios para transferencias (migracion 108; la base exige lo mismo en su funcion de guardado). */
export const OWNER_ROLES: readonly RestaurantesRole[] = ["owner"];

export function isRestaurantesRole(value: string): value is RestaurantesRole {
  return (RESTAURANTES_ROLES as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// PL-23 -- matriz de permisos POR ACCION (fuente unica). Hasta aqui el panel solo distinguia "gestor" (MANAGER_ROLES) de
// "owner/admin" (STAFF_INVITE_ROLES): un `staff` (cajero/cocina) podia cambiar precios, crear promociones y editar la sucursal.
// El dueño de PM (P-v2-53, valor por omision) quiere que solo el dueño y sus administradores cambien precios, promociones y
// datos de sucursal, y que el cajero solo marque agotado (P-v2-31). Cada ruta admin de catalogo/promociones/sucursales pide
// una ACCION de esta tabla en vez de una lista suelta de roles; la UI lee la misma tabla para ocultar lo que el servidor
// rechazaria. No se inventan roles: cajero/cocina/gerente siguen siendo `staff`/`admin`.
//
// Fail-closed: una accion que no esta en la tabla se niega a todos los roles (`rolesParaAccion` devuelve []), igual que un rol
// que no es de restaurantes (`puedeEjecutar` devuelve false).
// ---------------------------------------------------------------------------

const DUENO_Y_ADMIN: readonly RestaurantesRole[] = ["owner", "admin"];

export const ACCIONES_RESTAURANTES = {
  /** Ver el menu (categorias, productos y su estado en la sucursal). */
  "catalogo.ver": MANAGER_ROLES,
  /** Crear/editar producto o categoria, cambiar precio (base o por sucursal) y marcas del catalogo. */
  "catalogo.precio": DUENO_Y_ADMIN,
  /** Marcar un producto agotado / disponible EN UNA SUCURSAL (sin tocar precio). */
  "catalogo.disponibilidad": MANAGER_ROLES,
  /** Ver las promociones (incluye los codigos activos). */
  "promociones.ver": DUENO_Y_ADMIN,
  /** Crear, editar, activar o desactivar promociones. */
  "promociones.editar": DUENO_Y_ADMIN,
  /** Ver los datos de las sucursales (horario, direccion, contacto). */
  "sucursal.ver": MANAGER_ROLES,
  /** Editar datos de la sucursal (direccion, telefono, coordenadas, slug, orden). */
  "sucursal.editar": DUENO_Y_ADMIN,
  /** Pedidos: aceptar, avanzar, cancelar, asignar repartidor. Sin cambio respecto a MANAGER_ROLES. */
  "pedidos.gestionar": MANAGER_ROLES,
  /** Cifras de venta agregadas: Inicio con ventas, tendencia, canales, KPIs y gasto de clientes, y «Pregúntale» (contesta con ventas). Regla del dueño
   * (24-dic-2026): el `staff`, con o sin perfil operativo, no las ve. Si ve el total de cada pedido y el efectivo por cuadrar de su turno. */
  "ventas.ver": DUENO_Y_ADMIN,
  /** CFO (diseno §4.5): ver las pantallas y API del CFO (ventas, clientes, platillos, patrones, operacion, estado de resultados). Solo dueño y admin; un admin acotado ve solo sus sucursales. */
  "cfo.ver": DUENO_Y_ADMIN,
  /** CFO: capturar costos mensuales y guardar la configuracion de umbrales (cfo_config). */
  "cfo.capturar": DUENO_Y_ADMIN,
  /** CFO: importar el reporte exportado de SoftRestaurant. */
  "cfo.importar_sr": DUENO_Y_ADMIN,
  /** CFO: registrar y descargar exportaciones (Excel/PDF, CFO-06). */
  "cfo.exportar": DUENO_Y_ADMIN,
  // ---- Panel movil del operador (PLAN-PANEL-OPERADOR D1): acciones nuevas, NO roles nuevos. `staff` cubre a cajero y encargado; el
  // cajero que no cancela ni despacha se resuelve con un perfil operativo de la membresia (backend), nunca aqui. ----
  /** Capturar un pedido por llamada, mostrador o WhatsApp manual (con consentimiento de avisos registrado). */
  "pedidos.capturar": MANAGER_ROLES,
  /** «Salio»: asignar chofer y poner el pedido en camino en una sola operacion atomica. */
  "viajes.despachar": MANAGER_ROLES,
  /** Cancelar un pedido (staff solo en pending/preparando y con motivo de la lista cerrada; el servidor lo aplica). */
  "pedidos.cancelar": MANAGER_ROLES,
  /** Ver el panel «Turno / Hoy» de la sucursal. */
  "turno.ver": MANAGER_ROLES,
  /** Deshacer una entrega fuera de la ventana corta del chofer. */
  "entrega.deshacer_forzado": MANAGER_ROLES,
  /** «Agregados por validar»: ver y aceptar/rechazar lo que un cliente pide agregar a un pedido ya enviado a la sucursal. Owner/admin/staff con alcance a la sucursal; el repartidor NO. */
  "pedidos.agregados": MANAGER_ROLES,
  // La superficie del chofer (entregar, deshacer, problema, llamar) NO entra en esta matriz: esta tabla nunca incluye al repartidor
  // (invariante probado) y esas rutas se autorizan con REPARTIDOR_ROLES + pertenencia del pedido, disjuntas de MANAGER_ROLES.
} as const satisfies Record<string, readonly RestaurantesRole[]>;

export type AccionRestaurantes = keyof typeof ACCIONES_RESTAURANTES;

export const ACCIONES_RESTAURANTES_LISTA = Object.keys(ACCIONES_RESTAURANTES) as readonly AccionRestaurantes[];

/** Roles autorizados para la accion; `[]` (nadie) si la accion no esta en la matriz (fail-closed). */
export function rolesParaAccion(accion: string): readonly RestaurantesRole[] {
  return Object.prototype.hasOwnProperty.call(ACCIONES_RESTAURANTES, accion) ? ACCIONES_RESTAURANTES[accion as AccionRestaurantes] : [];
}

/** `true` solo si el rol es de restaurantes Y esta en la matriz para la accion. */
export function puedeEjecutar(rol: string | null | undefined, accion: string): boolean {
  return typeof rol === "string" && (rolesParaAccion(accion) as readonly string[]).includes(rol);
}

/** Permisos efectivos de un rol: una entrada booleana por cada accion de la matriz (lo que lee el panel). */
export function permisosEfectivos(rol: string | null | undefined): Record<AccionRestaurantes, boolean> {
  const out = {} as Record<AccionRestaurantes, boolean>;
  for (const accion of ACCIONES_RESTAURANTES_LISTA) out[accion] = puedeEjecutar(rol, accion);
  return out;
}

// ---------------------------------------------------------------------------
// Perfil operativo del `staff` (migracion 090): segunda capa de la matriz PL-23. El rol `staff` cubre a cajero y encargado; el perfil
// (bandera de la membresia, nulo = encargado) decide si ademas despacha y cancela. owner/admin siempre pueden todo. La fuente en SQL es
// `restaurantes.operador_puede`; esta tabla es su espejo documentado y la prueba de matriz los compara con el comportamiento de la API.
// ---------------------------------------------------------------------------
export type PerfilOperativoStaff = "cajero" | "encargado";
export const ACCIONES_PERFIL_OPERATIVO = {
  /** Capturar pedidos (llamada, mostrador, WhatsApp manual). */
  capturar: ["cajero", "encargado"],
  /** Aceptar y preparar (avanzar el pedido hasta «listo»). */
  gestionar: ["cajero", "encargado"],
  /** Poner en camino, asignar repartidor y cerrar la entrega («entregado» / «completado»). */
  despachar: ["encargado"],
  /** Cancelar un pedido. */
  cancelar: ["encargado"],
} as const satisfies Record<string, readonly PerfilOperativoStaff[]>;
export type AccionPerfilOperativo = keyof typeof ACCIONES_PERFIL_OPERATIVO;

/** Fail-closed: accion desconocida => false. `perfil` nulo/ausente = encargado (valor por omision). */
export function perfilPuede(perfil: string | null | undefined, accion: string): boolean {
  if (!Object.prototype.hasOwnProperty.call(ACCIONES_PERFIL_OPERATIVO, accion)) return false;
  const efectivo = perfil ?? "encargado";
  return (ACCIONES_PERFIL_OPERATIVO[accion as AccionPerfilOperativo] as readonly string[]).includes(efectivo);
}
