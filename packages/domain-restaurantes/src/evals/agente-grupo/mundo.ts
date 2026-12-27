// Mundo del grupo: el repositorio en memoria sembrado como esta la cuenta en produccion (tres marcas = tres sucursales con su
// menu, horario, coordenadas de despacho y colonias de reparto) mas la configuracion y el conocimiento del agente. Todo sale de
// los JSON de esta carpeta (menu, zonas y conocimiento del negocio: sin datos de clientes).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { InMemoryRestaurantesRepository } from "../../in-memory-repository.ts";
import type { WhatsAppAgentConfigInput } from "../../types.ts";
import type { CasoGrupo, DiaSemana, SlugMarca } from "./tipos.ts";

const leer = <T>(nombre: string): T => JSON.parse(readFileSync(new URL(`./${nombre}`, import.meta.url), "utf8")) as T;

interface HorarioJson {
  readonly dias: readonly number[];
  readonly abre: string;
  readonly cierra: string;
  readonly ultimo_recoger: string;
  readonly ultimo_domicilio: string;
}
export interface MenuGrupo {
  readonly sucursales: Readonly<Record<SlugMarca, { readonly nombre: string; readonly activa: boolean; readonly lat: number; readonly lng: number; readonly horario: readonly HorarioJson[] }>>;
  readonly productos: readonly { readonly id: string; readonly sucursal: SlugMarca; readonly categoria: string; readonly nombre: string; readonly precio_mxn: number; readonly descripcion?: string; readonly busqueda?: readonly string[] }[];
}
export interface ZonasGrupo {
  readonly colonias: readonly { readonly colonia: string; readonly lat: number; readonly lng: number; readonly cubren: readonly SlugMarca[] }[];
}
export interface EntradaConocimientoJson {
  readonly titulo: string;
  readonly tipo: "politica" | "faq" | "aviso_temporal";
  readonly prioridad: number;
  readonly texto: string;
  /** null = toda la organizacion; slug = solo esa sucursal. */
  readonly sucursal: SlugMarca | null;
}
export interface ConocimientoGrupo {
  readonly produccion: readonly EntradaConocimientoJson[];
  readonly propuestas: readonly EntradaConocimientoJson[];
}

export const cargarMenuGrupo = (): MenuGrupo => leer<MenuGrupo>("menu-grupo.json");
export const cargarZonasGrupo = (): ZonasGrupo => leer<ZonasGrupo>("zonas-grupo.json");
export const cargarConocimientoGrupo = (): ConocimientoGrupo => leer<ConocimientoGrupo>("conocimiento-grupo.json");
export const cargarCasosGrupo = (): readonly CasoGrupo[] => {
  const base = leer<{ casos: CasoGrupo[] }>("casos-grupo.json").casos;
  // Solo corridas manuales: GRUPO_EVALS_SUITE_EXTRA=casos-grupo-adversarios.json suma esos casos a los de siempre.
  const extra = typeof process !== "undefined" ? process.env.GRUPO_EVALS_SUITE_EXTRA : undefined;
  const archivos = (extra ?? "").split(",").map((a) => a.trim()).filter((a) => /^[a-z0-9-]+\.json$/.test(a));
  return archivos.length === 0 ? base : [...base, ...archivos.flatMap((a) => leer<{ casos: CasoGrupo[] }>(a).casos)];
};

/** Fila de configuracion del agente PROPUESTA a nivel organizacion (ya aplicada en produccion, verificada el
 * 21-dic-2026). */
export const CONFIG_PROPUESTA_GRUPO: WhatsAppAgentConfigInput = {
  perfil: "generico",
  agentName: null,
  businessName: "Sandrito's, Dirty Chicken y Salamanca Express",
  toneStyle: "calido_cercano",
  deliveryTimeText: "30 a 45 minutos a domicilio y 10 a 30 para recoger (con lluvia o mucha demanda puede tardar hasta 1 hora)",
};

export type VarianteMundo = "produccion" | "propuesta";

/** config-propuesta.sql (bloque 3) agrega «Solo de lunes a viernes.» a la descripcion de los productos de la categoria Value Lunch: el servidor no los
 * vende en fin de semana. La variante `produccion` conserva la descripcion de hoy. */
function descripcionDelMundo(p: { readonly categoria: string; readonly descripcion?: string }, variante: VarianteMundo): string | null {
  const hoy = p.descripcion ?? null;
  if (variante !== "propuesta" || p.categoria !== "Value Lunch" || /lunes a viernes/i.test(hoy ?? "")) return hoy;
  return hoy ? `${hoy} Solo de lunes a viernes.` : "Solo de lunes a viernes.";
}

export interface MundoGrupo {
  readonly repo: InMemoryRestaurantesRepository;
  readonly organizationId: string;
  readonly propiedadPorMarca: Readonly<Record<SlugMarca, string>>;
  readonly marcaPorPropiedad: ReadonlyMap<string, SlugMarca>;
  readonly productoPorId: ReadonlyMap<string, { readonly marca: SlugMarca; readonly nombre: string; readonly precio: number }>;
}

const MARCAS: readonly SlugMarca[] = ["sandritos", "dirty-chicken", "salamanca-express"];

/** Siembra el mundo. `propuesta` (por omision en las corridas reales) = la cuenta como esta hoy en produccion: fila de configuracion de la
 * organizacion y conocimiento publicado, mas las entradas de `propuestas` por probar. `produccion` = sin la fila de organizacion (la cuenta
 * antes del 14-dic-2026): solo sirve para comparar. */
/** Texto ficticio del arnes: ni banco real ni numeros de cuenta. */
export const DATOS_TRANSFERENCIA_DE_PRUEBA = "Banco de prueba del arnés, titular de prueba, cuenta de ejemplo (dato ficticio).";

/** Tarifa de envio del grupo tal como esta en produccion (branch_detail.envio_*, leida el 21-dic-2026). */
const TARIFA_ENVIO_GRUPO = { base: 40, kmIncluidos: 4, precioKmAdicional: 7, recargoLluvia: 10, kmMaximo: null } as const;

export async function construirMundoGrupo(opciones: { readonly variante: VarianteMundo; readonly caso?: CasoGrupo }): Promise<MundoGrupo> {
  const menu = cargarMenuGrupo();
  const zonas = cargarZonasGrupo();
  const repo = new InMemoryRestaurantesRepository();
  const organizationId = randomUUID();
  repo.seedOrganization({ id: organizationId, slug: "grupo-sandritos", name: "Grupo Sandrito's" });
  const propiedadPorMarca = Object.fromEntries(MARCAS.map((m) => [m, randomUUID()])) as Record<SlugMarca, string>;
  for (const marca of MARCAS) {
    const s = menu.sucursales[marca];
    repo.seedBranch({ propertyId: propiedadPorMarca[marca], organizationId, name: s.nombre, slug: marca, status: s.activa ? "active" : "inactive", phone: null, address: null, lat: s.lat, lng: s.lng });
    repo.seedBranchPolicy(propiedadPorMarca[marca], {
      horario: s.horario.map((h) => ({ dias: [...h.dias], abre: h.abre, cierra: h.cierra, ultimoPedidoRecoger: h.ultimo_recoger, ultimoPedidoDomicilio: h.ultimo_domicilio })) as never,
      aceptaDomicilio: true,
    });
  }
  const zonaIds: Record<SlugMarca, string[]> = { sandritos: [], "dirty-chicken": [], "salamanca-express": [] };
  for (const z of zonas.colonias) {
    const id = randomUUID();
    repo.seedKnownZone({ id, organizationId, name: z.colonia, lat: z.lat, lng: z.lng });
    for (const m of z.cubren) zonaIds[m].push(id);
  }
  for (const m of MARCAS) repo.seedBranchDeliveryZones(propiedadPorMarca[m], zonaIds[m]);
  // Tarifa de envio por distancia igual a la de produccion (21-dic-2026: las tres sucursales del grupo con $40 hasta 4 km,
  // +$7 por km, +$10 con lluvia, sin tope): cotizar_pedido trae el renglon Envio como lo vera el cliente real.
  for (const m of MARCAS) await repo.guardarTarifaEnvio(organizationId, propiedadPorMarca[m], TARIFA_ENVIO_GRUPO);
  if (opciones.caso?.contexto.lloviendo) for (const m of MARCAS) await repo.cambiarLluvia(organizationId, propiedadPorMarca[m], true);

  const categorias = new Map<string, string>();
  const productoPorId = new Map<string, { marca: SlugMarca; nombre: string; precio: number }>();
  const agotados = new Set((opciones.caso?.contexto.agotados ?? []).map((a) => `${a.marca}|${a.nombre}`));
  for (const p of menu.productos) {
    const claveCat = `${p.sucursal}|${p.categoria}`;
    let categoryId = categorias.get(claveCat);
    if (!categoryId) {
      categoryId = randomUUID();
      categorias.set(claveCat, categoryId);
      repo.seedCategory({ id: categoryId, organizationId, name: p.categoria, slug: `${p.sucursal}-${categorias.size}` });
    }
    const id = randomUUID();
    repo.seedProduct({ id, organizationId, categoryId, name: p.nombre, description: descripcionDelMundo(p, opciones.variante), searchKeywords: [...(p.busqueda ?? [])], price: p.precio_mxn });
    repo.seedBranchProduct({ propertyId: propiedadPorMarca[p.sucursal], productId: id, price: p.precio_mxn, isAvailable: !agotados.has(`${p.sucursal}|${p.nombre}`) });
    productoPorId.set(id, { marca: p.sucursal, nombre: p.nombre, precio: p.precio_mxn });
  }

  const conocimiento = cargarConocimientoGrupo();
  const entradas = opciones.variante === "propuesta" ? [...conocimiento.produccion, ...conocimiento.propuestas] : conocimiento.produccion;
  // A igual prioridad gana lo mas reciente: se siembra de la ultima a la primera, con un milisegundo entre cada una, para que el agente las vea en el orden del JSON.
  for (const e of [...entradas].reverse()) {
    const sembrada = Date.now();
    while (Date.now() === sembrada) await new Promise((r) => setTimeout(r, 1));
    await repo.crearConocimiento(organizationId, randomUUID(), {
      propertyId: e.sucursal ? propiedadPorMarca[e.sucursal] : null,
      titulo: e.titulo,
      texto: e.texto,
      tipo: e.tipo,
      prioridad: e.prioridad,
      estado: "publicado",
      origen: "manual",
    });
  }
  if (opciones.variante === "propuesta") {
    await repo.upsertWhatsAppAgentConfig(organizationId, null, CONFIG_PROPUESTA_GRUPO);
    // Datos para transferir FICTICIOS (sin numeros de cuenta): en produccion los captura el dueno o Javier en el panel; aqui solo prueban el flujo.
    repo.sembrarDatosTransferencia(organizationId, null, DATOS_TRANSFERENCIA_DE_PRUEBA);
  }
  return { repo, organizationId, propiedadPorMarca, marcaPorPropiedad: new Map(MARCAS.map((m) => [propiedadPorMarca[m], m])), productoPorId };
}

const FECHA_POR_DIA: Readonly<Record<DiaSemana, string>> = {
  lunes: "2026-12-14",
  martes: "2026-12-15",
  miercoles: "2026-12-16",
  jueves: "2026-12-17",
  viernes: "2026-12-18",
  sabado: "2026-12-19",
  domingo: "2026-12-20",
};

/** Instante del caso (Merida = UTC-6 todo el ano). */
export function instanteDelCaso(dia: DiaSemana, hora: string): Date {
  return new Date(`${FECHA_POR_DIA[dia]}T${hora}:00-06:00`);
}

/** Minusculas, sin acentos y sin espacios repetidos: base de todas las comparaciones de texto de los graders. */
export function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}
