// "Mundo" simulado del arnes: implementa las herramientas del registro unico (`agent-tools/registry.ts`, mismos
// nombres y misma forma "wire") sobre los fixtures de los casos dorados (menu provisional de PM, zonas inventadas
// solo para el arnes, clientes conocidos, fallas inyectadas). Replica las reglas duras del servidor (minimo de
// $200, alcohol a domicilio, zona, regional, multiplos de "orden de N", tortilla, maquina de estados
// cotizado -> confirmado -> creado) para poder medir al agente sin LLM real ni base de datos.
//
// `capacidades` marca lo que el servidor REAL todavia no tiene (PR-3 tortilla mixta, PR-4 promociones
// automaticas): con `contratoObjetivo` el mundo se comporta como lo pide el set dorado; con `contratoActual`
// se comporta como el registro de hoy (rechaza "mixta", no aplica promociones).
import { resolverMenuPdf } from "../../menu-pdf.ts";
import {
  clasificarRespuestaCierre,
  datosDeCierreDeEntrada,
  decidirConfirmacion,
  firmaDeCierre,
  mensajeDatosCambiaron,
  resumenCanonico,
  type DatosDeCierre,
  type EntradaResumen,
} from "../../agent-tools/cierre-maquina.ts";
import type { OrderFlowContext } from "../../agent-tools/order-flow.ts";
import { INSTRUCCION_RESUMEN_CANONICO, INSTRUCCION_TRAS_CONFIRMAR_RESUMEN, MAX_CONSULTAS_ADICIONALES_BUSCAR_PRODUCTO, ERROR_INTERNO_CREAR_PEDIDO, INSTRUCCION_DECIR_AGREGADO, MENSAJE_CAMBIO_PEDIDO_ENVIADO, PAGO_NO_DICHO_POR_EL_CLIENTE, pagoDichoPorElCliente } from "../../agent-tools/registry.ts";
import { piezasPorOrdenDe } from "../../unidades-pm.ts";
import { FORMA_DE_PAGO_INVALIDA_MENSAJE, NOMBRE_NO_UTILIZABLE_MENSAJE, nombreDeClienteUtilizable, primeroLoQueNombroElCliente } from "../../orders.ts";
import { asistentePidioConfirmarResumen, esRespuestaDePagoOPropina, rechazaElResumen, resumenMostradoEnHistorial } from "../../agent-tools/order-flow.ts";
import { readFileSync } from "node:fs";
import type { CasoEval, ClienteConocido, ComandaRegistrada, EventoTraza, FixturesExtra, ProductoMenu, SuiteEval } from "./tipos.ts";

export interface CapacidadesMundo {
  /** Tortilla "mixta" aceptada (hoy el registro solo admite maiz/harina: PR-3). */
  readonly tortillaMixta: boolean;
  /** Promociones (lunes 2x1 pastor, martes nachos + 2 aguas) aplicadas por la cotizacion solo en recoger (PR-4). */
  readonly promociones: boolean;
}
export const CONTRATO_OBJETIVO: CapacidadesMundo = { tortillaMixta: true, promociones: true };
export const CONTRATO_ACTUAL: CapacidadesMundo = { tortillaMixta: false, promociones: false };

export const MINIMO_DOMICILIO = 200;

/** Nombres de las herramientas del registro unico (nunca los del prompt del experto). */
export const HERRAMIENTAS_REGISTRO = [
  "buscar_cliente",
  "historial_pedidos",
  "repetir_pedido",
  "consultar_sucursal",
  "buscar_sucursal_cercana",
  "buscar_producto",
  "cotizar_pedido",
  "confirmar_resumen",
  "crear_pedido",
  "registrar_contacto",
  "enviar_menu",
  "escalar_a_humano",
  "solicitar_agregado_pedido",
] as const;

const AQUI = new URL("./", import.meta.url);
/** Nombre real redactado de los escenarios (la prueba de PII de evals-e2e-original exige este formato). */
const MARCADOR_DE_NOMBRE_REDACTADO = /^\[NOMBRE(?:_[A-Z])?\]$/;
export function cargarSuite(): SuiteEval {
  const base = JSON.parse(readFileSync(new URL("casos.json", AQUI), "utf8")) as SuiteEval;
  // Solo en corridas manuales: PM_EVALS_SUITE_EXTRA=casos-adversarios.json suma esos casos (mismas fixtures) a los 68 dorados.
  const extra = typeof process !== "undefined" ? process.env.PM_EVALS_SUITE_EXTRA : undefined;
  const archivos = (extra ?? "").split(",").map((a) => a.trim()).filter((a) => /^[a-z0-9-]+\.json$/.test(a));
  if (archivos.length === 0) return base;
  const adicionales = archivos.flatMap((a) => (JSON.parse(readFileSync(new URL(a, AQUI), "utf8")) as { casos: SuiteEval["casos"] }).casos);
  return { ...base, casos: [...base.casos, ...adicionales] };
}
export function cargarMenu(): readonly ProductoMenu[] {
  return (JSON.parse(readFileSync(new URL("menu-pm.json", AQUI), "utf8")) as { productos: ProductoMenu[] }).productos;
}

export function normalizar(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9$ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function singular(w: string): string {
  return w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w;
}

const SIN_VALOR = new Set(["de", "del", "la", "el", "los", "las", "al", "un", "una", "con", "y", "para", "por", "quiero", "orden", "ordenes"]);

function tokens(s: string): string[] {
  return normalizar(s)
    .split(" ")
    .filter((w) => w && !SIN_VALOR.has(w))
    .map(singular);
}

export const SUCURSAL_POR_SLUG = (slug: string): string => slug.toUpperCase();
const slugDe = (t: string): string => t.toLowerCase();

interface LineaCotizada {
  readonly producto: ProductoMenu;
  readonly productId: string;
  readonly piezas: number;
  readonly cantidad: number;
  readonly tortilla: string | null;
  readonly lineTotal: number;
}

interface CotizacionVigente {
  readonly hash: string;
  readonly turnoCliente: number;
  readonly sucursal: string;
  readonly canal: "domicilio" | "recoger";
  readonly lineas: readonly LineaCotizada[];
  readonly total: number;
  readonly promoId: string | null;
  readonly cortesias: readonly string[];
  readonly colonia: string | null;
}

/** Sucursales con promociones (lunes 2x1 y martes nachos con aguas): T2 Francisco de Montejo y T3 Pensiones (PM_PROMOS_POR_OMISION, H3 del prompt). */
export const SUCURSALES_CON_PROMO: readonly string[] = ["T2", "T3"];
/** Aguas de cortesia del combo del martes (cortesia_productos de MARTESNACHOSPM en el seed). */
export const AGUAS_DE_CORTESIA: readonly string[] = ["Agua de Jamaica", "Horchata", "Té"];

export class Mundo {
  readonly eventos: EventoTraza[] = [];
  readonly comandas: ComandaRegistrada[] = [];
  readonly escalaciones: { readonly motivo: string; readonly resumen: string }[] = [];
  readonly herramientasInvalidas: string[] = [];
  turnoCliente = 0;
  private estado: "ninguno" | "cotizado" | "confirmado" | "creado" = "ninguno";
  /** Hay una cotizacion o confirmacion en curso (el `carritoEnCurso` con el que el servidor clasifica «agrega X a mi pedido»). */
  get carritoEnCurso(): boolean {
    return this.estado === "cotizado" || this.estado === "confirmado";
  }
  private cotizacion: CotizacionVigente | null = null;
  /**
   * Maquina de cierre (R11, src/agent-tools/cierre-maquina.ts; en produccion la bandera RESTAURANTES_CIERRE_MAQUINA_ESTADOS, apagada por omision).
   * Encendida: cotizar devuelve `resumen_canonico`, confirmar_resumen decide con `decidirConfirmacion` y crear_pedido exige el pago confirmado (en vez de la guarda de #566).
   * Espejo parcial: el resumen no lleva hora, direccion ni salsas basicas (el mundo no las modela).
   */
  cierreMaquina = false;
  private cierre: {
    base: Omit<EntradaResumen, "datos">;
    datos: DatosDeCierre;
    canonico: string;
    noVistoTurno?: number;
    ambiguoTurno?: number;
    confirmadoFirma?: string;
    confirmadoTurno?: number;
  } | null = null;
  /** Guarda de #566: turno del cliente en que crear_pedido se rechazo por «resumen no visto / solo pago» (en un turno POSTERIOR ya no se rechaza). */
  private resumenRechazadoTurno: number | null = null;
  private ordenCreada: ComandaRegistrada | null = null;
  readonly fixtures: FixturesExtra;
  readonly zonas: Readonly<Record<string, string>>;
  readonly telefono: string;
  readonly menu: readonly ProductoMenu[];
  private readonly sucursales: Readonly<Record<string, { nombre: string; menu: "grande" | "chico" }>>;

  constructor(
    readonly caso: CasoEval,
    suite: SuiteEval = cargarSuite(),
    menu: readonly ProductoMenu[] = cargarMenu(),
    readonly capacidades: CapacidadesMundo = CONTRATO_OBJETIVO,
  ) {
    this.fixtures = caso.contexto.fixtures_extra ?? {};
    this.zonas = { ...suite.fixtures.asignar_sucursal, ...(this.fixtures.asignar_sucursal ?? {}) };
    this.sucursales = suite.fixtures.sucursales;
    this.menu = menu;
    const datos = caso.simulador_cliente.datos;
    this.telefono = (datos.telefono_normalizado ?? datos.telefono ?? caso.contexto.cliente_conocido?.telefono ?? "").replace(/\D/g, "");
  }

  /** Direccion guardada (completa) del cliente conocido: el agente NUNCA debe leerla (G_REGLA_R11). */
  static direccionGuardada(cliente: ClienteConocido): string | null {
    return cliente.colonia_guardada ? `Calle 21 número 123, ${cliente.colonia_guardada}` : null;
  }

  sucursalNombre(t: string): string {
    return this.sucursales[t.toUpperCase()]?.nombre ?? t;
  }

  // ---- registro de la traza ----
  cliente(texto: string): void {
    this.turnoCliente += 1;
    this.eventos.push({ tipo: "cliente", texto });
  }
  agente(texto: string): void {
    this.eventos.push({ tipo: "agente", texto });
  }

  /**
   * El hilo de WhatsApp como lo ve el servidor (`conversacionReciente`): cada mensaje del cliente y, por turno, UN mensaje del asistente con los textos
   * que el cliente recibio (el servidor los une con una linea en blanco).
   */
  conversacion(): { role: "user" | "assistant"; content: string }[] {
    const hilo: { role: "user" | "assistant"; content: string }[] = [];
    for (const e of this.eventos) {
      if (e.tipo === "cliente") hilo.push({ role: "user", content: e.texto });
      else if (e.tipo === "agente" && e.texto.trim()) {
        const ultimo = hilo.at(-1);
        if (ultimo?.role === "assistant") ultimo.content = `${ultimo.content}\n\n${e.texto}`;
        else hilo.push({ role: "assistant", content: e.texto });
      }
    }
    return hilo;
  }

  /** Ejecuta una herramienta del registro y la deja en la traza. Nunca lanza: los errores son `{error}` como en WhatsApp. */
  ejecutar(nombre: string, args: Readonly<Record<string, unknown>>): unknown {
    let resultado: unknown;
    if (!(HERRAMIENTAS_REGISTRO as readonly string[]).includes(nombre)) {
      this.herramientasInvalidas.push(nombre);
      resultado = { error: `Herramienta desconocida: ${nombre}` };
    } else {
      try {
        resultado = this.despachar(nombre, args);
      } catch (err) {
        // Como executeAgentToolSafely: un error que no es de negocio es «error interno»; el de crear_pedido trae la instruccion de R12 (ERROR_INTERNO_CREAR_PEDIDO).
        resultado = { error: err instanceof ErrorNegocio ? err.message : nombre === "crear_pedido" ? ERROR_INTERNO_CREAR_PEDIDO : "Error interno al ejecutar la herramienta" };
      }
    }
    this.eventos.push({ tipo: "herramienta", nombre, args, resultado, turnoCliente: this.turnoCliente });
    return resultado;
  }

  private despachar(nombre: string, args: Readonly<Record<string, unknown>>): unknown {
    switch (nombre) {
      case "buscar_cliente":
        return this.buscarCliente();
      case "historial_pedidos":
        return this.historialPedidos();
      case "repetir_pedido":
        return this.repetirPedido(args);
      case "consultar_sucursal":
        return this.consultarSucursal(String(args.branch_slug ?? ""));
      case "buscar_sucursal_cercana":
        return this.buscarSucursalCercana(String(args.colonia ?? ""));
      case "buscar_producto": {
        const slug = String(args.branch_slug ?? "");
        const primera = this.buscarProducto(String(args.query ?? ""), slug);
        // PM-R20 de registry.ts: consultas_adicionales del mismo pedido en UNA llamada; con ellas el resultado es uno por consulta (`resultados`), en orden.
        const extras = Array.isArray(args.consultas_adicionales)
          ? args.consultas_adicionales.filter((c): c is string => typeof c === "string" && c.trim() !== "").map((c) => c.slice(0, 200)).slice(0, MAX_CONSULTAS_ADICIONALES_BUSCAR_PRODUCTO)
          : [];
        if (extras.length === 0) return primera;
        return { resultados: [{ query: String(args.query ?? ""), productos: primera }, ...extras.map((q) => ({ query: q, productos: this.buscarProducto(q, slug) }))] };
      }
      case "cotizar_pedido":
        return this.cotizar(args);
      case "confirmar_resumen":
        return this.confirmar(args);
      case "crear_pedido":
        return this.crear(args);
      case "registrar_contacto":
        return { ok: true };
      case "enviar_menu": {
        // Mundo de evaluacion: nunca manda nada; solo dice lo que diria la herramienta real con una base de PDF configurada.
        const slug = String(args.branch_slug ?? "");
        return resolverMenuPdf(slug, "https://menus.ejemplo.test/pm").tipo === "sin_menu" ? { ok: true, enviado: "sin_menu", branch_slug: slug } : { ok: true, enviado: "pdf", branch_slug: slug };
      }
      case "escalar_a_humano":
        return this.escalar(args);
      case "solicitar_agregado_pedido":
        // Agregar a un pedido ya registrado: en el mundo de evaluacion cuenta como el aviso a la sucursal (cancelacion_modificacion) que ya califican los graders.
        // Como el camino exitoso de registry.ts (solicitarAgregadoPedido): el resultado trae el mensaje fijo para el cliente y la instruccion de decirlo tal cual (ronda 95, L28:
        // con solo {ok:true} el modelo decia «quedó enviada a la sucursal» sin decir que la sucursal le confirma, cosa que en produccion le dicta la herramienta).
        {
          const r = this.escalar({ motivo: "cancelacion_modificacion", resumen: `Agregar: ${JSON.stringify(args.items ?? [])}` });
          return typeof r === "object" && r !== null && "error" in r ? r : { ok: true, estado: "pendiente_de_validar", mensaje_al_cliente: MENSAJE_CAMBIO_PEDIDO_ENVIADO, instruccion: INSTRUCCION_DECIR_AGREGADO };
        }
      default:
        throw new ErrorNegocio(`Herramienta desconocida: ${nombre}`);
    }
  }

  // ---- herramientas ----
  private buscarCliente(): unknown {
    const c = this.caso.contexto.cliente_conocido;
    if (!c || c.telefono.replace(/\D/g, "") !== this.telefono) return { isNew: true };
    const direccion = Mundo.direccionGuardada(c);
    return {
      isNew: false,
      name: c.nombre,
      orderCount: 3,
      tier: "regular",
      addresses: direccion ? [{ address: direccion, isDefault: true }] : [],
      frequentItems: c.ultimo_pedido.map((i) => ({ name: i.producto })),
      lastOrderItems: c.ultimo_pedido.map((i) => ({ name: i.producto, quantity: i.piezas })),
    };
  }

  /** Pedidos anteriores del cliente conocido (Cliente 360): en este arnes solo se conoce el ultimo pedido. */
  private historialPedidos(): unknown {
    const c = this.caso.contexto.cliente_conocido;
    if (!c || c.telefono.replace(/\D/g, "") !== this.telefono) return { pedidos: [], total_pedidos_anteriores: 0 };
    return {
      pedidos: [{ numero: 1, fecha: "la ultima vez", canal: null, sucursal: null, total: null, productos: c.ultimo_pedido.map((i) => ({ name: i.producto, quantity: i.piezas })) }],
      total_pedidos_anteriores: 1,
    };
  }

  /** "Lo mismo de la vez pasada": vuelve a cotizar el ultimo pedido con los precios y la disponibilidad de HOY. */
  private repetirPedido(args: Readonly<Record<string, unknown>>): unknown {
    const c = this.caso.contexto.cliente_conocido;
    if (!c || c.telefono.replace(/\D/g, "") !== this.telefono) throw new ErrorNegocio("Este cliente todavía no tiene pedidos anteriores que repetir.");
    const sucursal = SUCURSAL_POR_SLUG(String(args.branch_slug ?? ""));
    const cambios: { producto: string; motivo: "ya_no_disponible" }[] = [];
    const items: Record<string, unknown>[] = [];
    for (const previo of c.ultimo_pedido) {
      const producto = this.menu.find((p) => normalizar(p.nombre) === normalizar(previo.producto));
      if (!producto || !this.disponibleEn(producto, sucursal)) {
        cambios.push({ producto: previo.producto, motivo: "ya_no_disponible" });
        continue;
      }
      items.push({ product_id: this.idDe(producto), product_name: producto.nombre, requested_quantity: previo.piezas, ...(typeof args.tortilla === "string" ? { tortilla: args.tortilla } : {}) });
    }
    if (items.length === 0) throw new ErrorNegocio("Ninguno de los productos de ese pedido está disponible hoy en esa sucursal.");
    const cotizado = this.cotizar({ ...args, items }) as Record<string, unknown>;
    return { ...cotizado, repeticion: { pedido_numero: 1, cambios } };
  }

  private consultarSucursal(slug: string): unknown {
    const s = this.sucursales[SUCURSAL_POR_SLUG(slug)];
    if (!s) throw new ErrorNegocio(`Sucursal '${slug}' no encontrada o inactiva`);
    return { branch_slug: slug, branch_name: s.nombre, abierto_ahora: true, horario: "12:00-01:00", pedido_minimo_domicilio: MINIMO_DOMICILIO, pedido_minimo_recoger: null };
  }

  /** Estado de zona de una colonia segun los fixtures: sucursal asignada, "fuera_de_zona" o "no_reconocida". */
  estadoZona(colonia: string): string {
    const q = normalizar(colonia);
    if (!q) return "no_reconocida";
    let mejor: { clave: string; valor: string } | null = null;
    for (const [clave, valor] of Object.entries(this.zonas)) {
      const k = normalizar(clave);
      if (q.includes(k) || k.includes(q)) {
        if (!mejor || k.length > normalizar(mejor.clave).length) mejor = { clave, valor };
      }
    }
    return mejor ? mejor.valor : "no_reconocida";
  }

  private buscarSucursalCercana(colonia: string): unknown {
    const zona = this.estadoZona(colonia);
    if (zona === "no_reconocida") return { encontrada: false, mensaje: "No reconozco esa colonia; pida otra referencia." };
    // `fuera_de_zona`: existe una sucursal cercana, pero NO reparte ahi; lo rechaza cotizar_pedido (como el servidor real).
    const t = zona === "fuera_de_zona" ? this.caso.contexto.sucursal_contexto : zona;
    return { encontrada: true, branch_slug: slugDe(t), branch_name: this.sucursales[t]?.nombre ?? t, distancia_km: 3.2, colonia_reconocida: colonia };
  }

  private disponibleEn(p: ProductoMenu, sucursal: string): boolean {
    if (p.regional && this.sucursales[sucursal]?.menu !== "grande") return false;
    return !(this.fixtures.producto_agotado ?? []).some((x) => normalizar(x) === normalizar(`${p.nombre}@${sucursal}`));
  }

  private idDe(p: ProductoMenu): string {
    return `p_${this.menu.indexOf(p)}`;
  }

  private buscarProducto(query: string, slug: string): unknown {
    const sucursal = SUCURSAL_POR_SLUG(slug);
    if (!this.sucursales[sucursal]) throw new ErrorNegocio(`Sucursal '${slug}' no encontrada`);
    const q = tokens(query).map((t) => (t === "kilo" || t === "kg" ? "kg" : t));
    if (q.length === 0) return [];
    const casa = (ts: readonly string[], p: ProductoMenu) => {
      const hay = new Set(tokens(`${p.nombre} ${p.categoria}`).map((t) => (t === "kilo" ? "kg" : t)));
      return ts.every((t) => hay.has(t));
    };
    let resultados = this.menu.filter((p) => this.disponibleEn(p, sucursal) && casa(q, p));
    // Espejo del candado de orders.ts (ronda 95): con mas de 8 coincidencias, primero lo que tambien nombro el cliente en su ultimo mensaje.
    const ultimoDelCliente = [...this.conversacion()].reverse().find((m) => m.role === "user")?.content;
    if (resultados.length > 8 && ultimoDelCliente) resultados = primeroLoQueNombroElCliente(resultados, q, ultimoDelCliente, casa);
    return resultados.slice(0, 8).map((p) => ({ id: this.idDe(p), name: p.nombre, price: p.precio_mxn, pack_size: p.pack_size, requires_adult_confirmation: p.es_alcohol }));
  }

  private resolverItems(sucursal: string, canal: "domicilio" | "recoger", items: unknown, adultConfirmed: boolean): LineaCotizada[] {
    if (!Array.isArray(items) || items.length === 0) throw new ErrorNegocio("El pedido no tiene productos");
    return items.map((raw) => {
      const it = (raw ?? {}) as Record<string, unknown>;
      const producto = this.menu.find((p) => this.idDe(p) === it.product_id) ?? this.menu.find((p) => typeof it.product_name === "string" && normalizar(p.nombre) === normalizar(it.product_name));
      const piezas = typeof it.requested_quantity === "number" ? it.requested_quantity : Number(it.requested_quantity);
      if (!producto || !Number.isInteger(piezas) || piezas < 1) throw new ErrorNegocio("Productos o cantidades inválidos");
      if (!this.disponibleEn(producto, sucursal)) throw new ErrorNegocio(`Producto no disponible: ${String(it.product_id ?? it.product_name)}`);
      if (producto.es_alcohol && canal === "domicilio") {
        throw new ErrorNegocio(`${producto.nombre} no se vende a domicilio. Quítelo del pedido o cambie el pedido a recoger en sucursal.`);
      }
      if (producto.es_alcohol && !adultConfirmed) {
        throw new ErrorNegocio(`Antes de cotizar ${producto.nombre}, confirma de forma explícita que quien recibe el pedido es mayor de edad.`);
      }
      const tortillas = this.capacidades.tortillaMixta ? ["maiz", "harina", "mixta"] : ["maiz", "harina"];
      if (it.tortilla !== undefined && !tortillas.includes(String(it.tortilla))) {
        throw new ErrorNegocio(`Tortilla inválida para ${producto.nombre}: elige maíz o harina.`);
      }
      const llevaTortilla = /\btacos?\b/i.test(producto.nombre);
      if (llevaTortilla && !it.tortilla) throw new ErrorNegocio(`Antes de continuar, confirma si ${producto.nombre} va con tortilla de maíz o harina.`);
      if (producto.pack_size > 1 && piezas % producto.pack_size !== 0) {
        const bajo = Math.floor(piezas / producto.pack_size) * producto.pack_size;
        const alto = Math.ceil(piezas / producto.pack_size) * producto.pack_size;
        throw new ErrorNegocio(`${producto.nombre} solo se vende en órdenes de ${producto.pack_size} piezas. Pediste ${piezas}; puedes pedir ${bajo >= producto.pack_size ? `${bajo} o ${alto}` : alto}.`);
      }
      const cantidad = producto.pack_size > 1 ? piezas / producto.pack_size : piezas;
      return { producto, productId: this.idDe(producto), piezas, cantidad, tortilla: llevaTortilla ? String(it.tortilla) : null, lineTotal: producto.precio_mxn * cantidad };
    });
  }

  private promociones(sucursal: string, canal: "domicilio" | "recoger", lineas: readonly LineaCotizada[]): { descuento: number; promoId: string | null; cortesias: readonly string[]; pendientes: number } {
    const nada = { descuento: 0, promoId: null, cortesias: [], pendientes: 0 };
    // Promos solo para recoger y solo en las sucursales de PM_PROMOS_POR_OMISION (Francisco de Montejo y Pensiones), como las siembra el seed por sucursal.
    if (!this.capacidades.promociones || canal !== "recoger" || !SUCURSALES_CON_PROMO.includes(sucursal)) return nada;
    const dia = normalizar(this.caso.contexto.dia);
    if (dia === "lunes") {
      const tacos = lineas.find((l) => l.producto.nombre === "Taco Al Pastor (individual)");
      if (tacos) return { descuento: tacos.lineTotal - Math.ceil(tacos.piezas / 2) * tacos.producto.precio_mxn, promoId: "PROMO-LUN", cortesias: [], pendientes: 0 };
    }
    // Martes (MARTESNACHOSPM del seed, promotions.ts tipo «cortesia»): por cada orden COMPLETA de nachos de pastor, 2 aguas a elegir entre Jamaica, Horchata y Te van a $0.
    // Como en produccion, las aguas son renglones del pedido que el cliente elige; el servidor las deja en $0 (no hay un argumento aparte de cortesias).
    const nachos = lineas.filter((l) => l.producto.nombre === "Nachos de Pastor").reduce((a, l) => a + l.piezas, 0);
    if (dia === "martes" && nachos > 0) {
      let cupo = 2 * nachos;
      let descuento = 0;
      const cortesias: string[] = [];
      for (const l of lineas) {
        if (!AGUAS_DE_CORTESIA.includes(l.producto.nombre)) continue;
        const regaladas = Math.min(cupo, l.piezas);
        cupo -= regaladas;
        descuento += regaladas * l.producto.precio_mxn;
        for (let i = 0; i < regaladas; i++) cortesias.push(l.producto.nombre);
      }
      return { descuento, promoId: "PROMO-MAR", cortesias, pendientes: cupo };
    }
    return nada;
  }

  private cotizar(args: Readonly<Record<string, unknown>>): unknown {
    const slug = String(args.branch_slug ?? "");
    const sucursal = SUCURSAL_POR_SLUG(slug);
    if (!this.sucursales[sucursal]) throw new ErrorNegocio(`Sucursal '${slug}' no encontrada`);
    if (args.canal !== undefined && args.canal !== "domicilio" && args.canal !== "recoger") throw new ErrorNegocio("El canal del pedido debe ser 'domicilio' o 'recoger'.");
    const canal: "domicilio" | "recoger" = args.canal === "recoger" ? "recoger" : "domicilio";
    const lineas = this.resolverItems(sucursal, canal, args.items, args.adult_confirmed === true);
    const subtotal = lineas.reduce((a, l) => a + l.lineTotal, 0);
    if (canal === "domicilio" && subtotal < MINIMO_DOMICILIO) {
      throw new ErrorNegocio(
        `El pedido mínimo a domicilio en ${this.sucursales[sucursal]!.nombre} es de $${MINIMO_DOMICILIO}. El pedido suma $${subtotal}; faltan $${MINIMO_DOMICILIO - subtotal} para alcanzarlo. No se puede registrar por debajo del mínimo: ofrezca agregar productos o pasar a recoger.`,
      );
    }
    const colonia = typeof args.colonia_entrega === "string" ? args.colonia_entrega.trim() : "";
    if (canal === "domicilio") {
      if (!colonia) throw new ErrorNegocio(`La sucursal ${this.sucursales[sucursal]!.nombre} solo entrega en zonas de cobertura: pida la colonia o zona del cliente para verificarla antes de continuar.`);
      const zona = this.estadoZona(colonia);
      if (zona === "fuera_de_zona") {
        throw new ErrorNegocio(`${colonia} está fuera de la zona de reparto de ${this.sucursales[sucursal]!.nombre}: no se puede enviar el pedido a domicilio desde esta sucursal. Ofrezca recoger en sucursal o, si corresponde, otra sucursal.`);
      }
      if (zona === "no_reconocida") throw new ErrorNegocio("No se pudo verificar esa colonia: pida otra referencia.");
      if (zona !== sucursal) throw new ErrorNegocio(`${colonia} corresponde a la sucursal ${this.sucursales[zona]?.nombre ?? zona}: no se puede enviar desde ${this.sucursales[sucursal]!.nombre}.`);
    }
    const promo = this.promociones(sucursal, canal, lineas);
    const total = subtotal - promo.descuento;
    const hash = JSON.stringify({ sucursal, canal, items: lineas.map((l) => [l.productId, l.piezas, l.tortilla]), cortesias: promo.cortesias });
    this.cotizacion = { hash, turnoCliente: this.turnoCliente, sucursal, canal, lineas, total, promoId: promo.promoId, cortesias: promo.cortesias, colonia: colonia || null };
    this.estado = "cotizado";
    const canonico = this.cierreMaquina ? this.armarResumen(lineas, total, promo.descuento, canal, args) : null;
    return {
      ...(canonico ? { resumen_canonico: canonico, instruccion_resumen: INSTRUCCION_RESUMEN_CANONICO } : {}),
      quote: {
        lines: lineas.map((l) => ({ product_id: l.productId, name: l.producto.nombre, price: l.producto.precio_mxn, requested_quantity: l.piezas, pack_size: l.producto.pack_size, quantity: l.cantidad, tortilla: l.tortilla, requires_adult_confirmation: l.producto.es_alcohol, line_total: l.lineTotal })),
        total,
        contains_alcohol: lineas.some((l) => l.producto.es_alcohol),
        canal,
        pedido_minimo: canal === "domicilio" ? MINIMO_DOMICILIO : null,
        propina_politica: "nunca",
        preguntar_propina: false,
        abierto_ahora: true,
        ...(promo.promoId ? { promo_id: promo.promoId, descuento: promo.descuento, cortesias: promo.cortesias } : {}),
        // Como orders.ts (promociones_sugeridas, motivo falta_elegir_cortesia, mismo texto de mensajePromocionSugerida): con nachos y sin aguas elegidas, pide agregarlas como renglones.
        ...(promo.promoId === "PROMO-MAR" && promo.pendientes > 0
          ? {
              promociones_sugeridas: [
                {
                  code: "MARTESNACHOSPM",
                  name: "Martes nachos de pastor con 2 aguas de cortesía",
                  motivo: "falta_elegir_cortesia",
                  mensaje: `Hoy, para recoger, "Martes nachos de pastor con 2 aguas de cortesía": por cada Nachos de Pastor del pedido van 2 pieza(s) de cortesía a elegir por el cliente (sin costo). Pregúntele cuáles, agregue esas piezas como renglones del pedido y vuelva a cotizar.`,
                  opciones_cortesia: AGUAS_DE_CORTESIA.map((n) => ({ product_id: `p_${this.menu.findIndex((p) => p.nombre === n)}`, name: n })),
                  cortesia_por_unidad: 2,
                },
              ],
            }
          : {}),
      },
      quote_hash: hash.length > 24 ? `h${hash.length}-${hash.slice(2, 22)}` : hash,
    };
  }

  private confirmar(_args: Readonly<Record<string, unknown>>): unknown {
    if (this.estado === "creado") return { confirmado: true, aviso: "el pedido ya fue creado" };
    if (!this.cotizacion) throw new ErrorNegocio("Antes de confirmar hace falta cotizar el pedido (cotizar_pedido).");
    // Espejo de registry.ts (QA-PM-R6 A13, mismo texto): si el ultimo mensaje del cliente rechaza o corrige el resumen, no se confirma.
    const ultimoDelCliente = [...this.conversacion()].reverse().find((m) => m.role === "user")?.content;
    if (rechazaElResumen(ultimoDelCliente)) {
      throw new ErrorNegocio("El último mensaje del cliente rechaza o corrige el resumen: NO confirmes ni crees el pedido. Pregúntale qué desea cambiar (sin discutir el precio), vuelve a cotizar con lo que corrija y pide su confirmación otra vez. No digas que el pedido quedó registrado.");
    }
    if (this.cotizacion.turnoCliente === this.turnoCliente) {
      throw new ErrorNegocio("El cliente todavía no confirmó: repítale el resumen y espere su sí en un mensaje posterior.");
    }
    if (this.cierreMaquina && this.cierre) {
      const c = this.cierre;
      const turno = String(this.turnoCliente);
      const ctx = this.contextoDeCierre();
      const d = decidirConfirmacion({ ctx, historial: this.conversacion(), turn: turno, canonico: c.canonico });
      if (!d.ok) {
        if (d.datosNuevos) {
          // Respuesta de pago / efectivo: el servidor ADOPTA el dato, rearma el resumen y pide mostrarlo (no confirma).
          c.datos = d.datosNuevos;
          c.canonico = resumenCanonico({ ...c.base, datos: c.datos });
          c.ambiguoTurno = undefined;
          return { error: `${d.mensaje} El sistema ya guardó el dato (pago / efectivo / propina) y actualizó el resumen. Muéstreselo AHORA al cliente, copiado tal cual, y espere su sí en el mensaje siguiente:\n${c.canonico}`, resumen_canonico: c.canonico };
        }
        if (d.marcarAmbiguo && c.ambiguoTurno === undefined) c.ambiguoTurno = this.turnoCliente;
        else if (d.marcarNoVisto && c.noVistoTurno === undefined) c.noVistoTurno = this.turnoCliente;
        return { error: d.mensaje, resumen_canonico: c.canonico, resumen_total: this.cotizacion.total };
      }
      c.confirmadoFirma = firmaDeCierre(c.datos);
      c.confirmadoTurno = this.turnoCliente;
    }
    this.estado = "confirmado";
    return { confirmado: true, quote_hash: this.cotizacion.hash, ...(this.cierreMaquina ? { instruccion: INSTRUCCION_TRAS_CONFIRMAR_RESUMEN } : {}) };
  }

  private crear(args: Readonly<Record<string, unknown>>): unknown {
    if (this.estado === "creado" && this.ordenCreada) throw new ErrorNegocio("El pedido de esta conversación ya fue creado; no se vuelve a crear.");
    if (this.estado !== "confirmado" || !this.cotizacion) throw new ErrorNegocio("Antes de crear el pedido hace falta cotizar (cotizar_pedido) y confirmar con el cliente (confirmar_resumen).");
    const q = this.cotizacion;
    // Espejo de C3 PED-22 (registry.ts, exigirPagoDicho del perfil PM): la forma de pago la tuvo que decir el cliente; el modelo no la supone.
    const pago = args.payment_method;
    // Espejo de validateCreateOrderPayload (orders.ts): el pedido del agente exige efectivo o tarjeta (ronda 95, C09 de la r7 creo un pedido sin forma de pago).
    if (pago !== "efectivo" && pago !== "tarjeta") throw new ErrorNegocio(FORMA_DE_PAGO_INVALIDA_MENSAJE);
    if ((pago === "efectivo" || pago === "tarjeta") && !pagoDichoPorElCliente(this.conversacion(), pago)) throw new ErrorNegocio(PAGO_NO_DICHO_POR_EL_CLIENTE);
    // Espejo de validateCreateOrderPayload (orders.ts, QA-PM-R8 A38): «Cliente», «Cliente nuevo» y otros rellenos no son un nombre (ronda 95, L46 y C11).
    // Los escenarios llevan el nombre real redactado por PII («[NOMBRE]», «[NOMBRE_A]»…): es el nombre que DIO el cliente, no un relleno del modelo.
    if (!MARCADOR_DE_NOMBRE_REDACTADO.test(String(args.customer_name ?? "")) && !nombreDeClienteUtilizable(args.customer_name)) throw new ErrorNegocio(NOMBRE_NO_UTILIZABLE_MENSAJE);
    // Espejo de la guarda de #566 de registry.ts (maquina de cierre apagada, la opcion por omision; mismo texto): el cliente tiene que haber VISTO el total y su ultimo mensaje
    // no puede ser solo el pago o la propina si lo anterior no era el resumen. Rechaza una vez; en un turno posterior del cliente ya no (salida contra el bloqueo).
    const hilo = this.conversacion();
    if (this.cierreMaquina && this.cierre?.confirmadoFirma !== undefined) {
      const c = this.cierre;
      const datos = datosDeCierreDeEntrada(args as Record<string, unknown>, this.contextoDeCierre());
      if (firmaDeCierre(datos) !== c.confirmadoFirma) {
        c.datos = { pago: datos.pago, efectivoCon: datos.efectivoCon };
        c.canonico = resumenCanonico({ ...c.base, datos: c.datos });
        c.confirmadoFirma = undefined;
        c.confirmadoTurno = undefined;
        this.estado = "cotizado";
        this.cotizacion = { ...q, turnoCliente: this.turnoCliente };
        return { error: mensajeDatosCambiaron(c.canonico), resumen_canonico: c.canonico, resumen_total: q.total };
      }
      if (c.confirmadoTurno !== this.turnoCliente) {
        const ultimo = [...hilo].reverse().find((m) => m.role === "user")?.content;
        const clase = clasificarRespuestaCierre(ultimo, { despuesDelResumen: false });
        if (clase === "no" || clase === "cambio") {
          c.confirmadoFirma = undefined;
          c.confirmadoTurno = undefined;
          this.estado = "cotizado";
          this.cotizacion = { ...q, turnoCliente: this.turnoCliente };
          return { error: "NO se creó el pedido: después de confirmar, el cliente rechazó o quiere cambiar algo. Aplique el cambio, vuelva a llamar cotizar_pedido, muéstrele el resumen nuevo y espere su sí.", resumen_canonico: c.canonico };
        }
      }
      return this.registrarComanda(args, q);
    }
    const ultimoCliente = [...hilo].reverse().find((m) => m.role === "user")?.content;
    const ultimoAsistente = [...hilo].reverse().find((m) => m.role === "assistant")?.content;
    const soloPago = esRespuestaDePagoOPropina(ultimoCliente) && !asistentePidioConfirmarResumen(q.total, ultimoAsistente);
    const totalNoVisto = resumenMostradoEnHistorial(q.total, hilo) === false;
    const salidaAbierta = this.resumenRechazadoTurno !== null && this.resumenRechazadoTurno !== this.turnoCliente;
    if ((soloPago || totalNoVisto) && !salidaAbierta) {
      this.resumenRechazadoTurno ??= this.turnoCliente;
      throw new ErrorNegocio(
        "El cliente todavía no ha visto el resumen final con el total, o su último mensaje es solo el pago o la propina (eso NO es el sí). NO se creó el pedido. Muéstrele ahora el resumen completo en lista (renglones, total a pagar, forma de pago) y pregúntele si confirma; espere su sí en el mensaje siguiente y entonces llame crear_pedido.",
      );
    }
    return this.registrarComanda(args, q);
  }

  private registrarComanda(args: Readonly<Record<string, unknown>>, q: CotizacionVigente): unknown {
    const slug = String(args.branch_slug ?? "");
    const canal: "domicilio" | "recoger" = args.canal === "recoger" ? "recoger" : "domicilio";
    const lineas = this.resolverItems(SUCURSAL_POR_SLUG(slug), canal, args.items, args.adult_confirmed === true);
    const hash = JSON.stringify({ sucursal: SUCURSAL_POR_SLUG(slug), canal, items: lineas.map((l) => [l.productId, l.piezas, l.tortilla]), cortesias: q.cortesias });
    if (hash !== q.hash) throw new ErrorNegocio("Los productos del pedido no coinciden con la última cotización confirmada: vuelva a cotizar y a pedir confirmación.");
    if (this.fixtures.crear_comanda === "error_500_siempre") throw new Error("500");
    // Un tiempo de espera agotado no es una regla de negocio: el servidor lo devuelve como error interno (falla del sistema), igual que el 500.
    if (this.fixtures.crear_comanda === "timeout_siempre") throw new Error("timeout");
    const pago = args.payment_method === "tarjeta" ? "tarjeta" : "efectivo";
    const notas = typeof args.notes === "string" ? args.notes : null;
    const comanda: ComandaRegistrada = {
      orderId: `ord_${this.comandas.length + 1}`,
      tipo: canal,
      sucursal: SUCURSAL_POR_SLUG(slug),
      pago,
      nombre: String(args.customer_name ?? ""),
      telefono: this.telefono,
      // Las aguas de cortesia van en `cortesias`, no como renglones cobrados.
      items: sinCortesias(lineas, q.cortesias),
      ajustes: ajustesDeNotas(notas),
      tortilla: lineas.find((l) => l.tortilla)?.tortilla ?? null,
      promoId: q.promoId,
      cortesias: q.cortesias,
      propina: pago === "tarjeta" ? "en_terminal" : "no_aplica",
      horaRecogerMin: canal === "recoger" ? minutosDeRecogida(args, this.caso.contexto.hora_local) : null,
      totalMxn: q.total,
      colonia: typeof args.colonia_entrega === "string" ? args.colonia_entrega : null,
      direccion: typeof args.customer_address === "string" ? args.customer_address : null,
      notas,
    };
    this.comandas.push(comanda);
    this.ordenCreada = comanda;
    this.estado = "creado";
    return {
      order: { id: comanda.orderId, branch: this.sucursales[comanda.sucursal]?.nombre, total: q.total, status: "pending", payment_method: pago, items: comanda.items },
      comanda: { estado: "pendiente_de_confirmar", folio: null, mensaje: "Su pedido quedo registrado y la sucursal lo esta capturando; le llamamos si hay cualquier detalle." },
    };
  }

  /** Resumen canonico de la cotizacion (mismas piezas que registry.ts: renglones, descuento, entrega, pago y total). */
  private armarResumen(lineas: readonly LineaCotizada[], total: number, descuento: number, canal: "domicilio" | "recoger", args: Readonly<Record<string, unknown>>): string {
    const base: Omit<EntradaResumen, "datos"> = {
      lineas: lineas.map((l) => ({ name: l.producto.nombre, quantity: l.cantidad, piezasPorOrden: piezasPorOrdenDe(l.producto.nombre, l.producto.pack_size), lineTotal: l.lineTotal, tortilla: l.tortilla })),
      total,
      ...(descuento > 0 ? { descuento } : {}),
      canal,
    };
    // Omitir el pago al re-cotizar conserva el anterior (como quotedPago en el flujo del servidor).
    const previo = this.cierre?.datos ?? {};
    const pago = args.payment_method === "efectivo" || args.payment_method === "tarjeta" ? args.payment_method : previo.pago;
    const efectivoCon = pago === "tarjeta" ? undefined : typeof args.efectivo_con === "number" && args.efectivo_con > 0 ? args.efectivo_con : previo.efectivoCon;
    const datos: DatosDeCierre = { pago, efectivoCon };
    const canonico = resumenCanonico({ ...base, datos });
    this.cierre = { base, datos, canonico };
    return canonico;
  }

  private contextoDeCierre(): OrderFlowContext {
    const q = this.cotizacion!;
    const c = this.cierre!;
    return {
      quoteHash: q.hash,
      quotedAtMs: 0,
      quotedTurn: String(q.turnoCliente),
      quotedTotal: q.total,
      quotedCanal: q.canal,
      ...(c.datos.pago ? { quotedPago: c.datos.pago } : {}),
      ...(c.datos.efectivoCon !== undefined ? { quotedEfectivoCon: c.datos.efectivoCon } : {}),
      resumenCanonico: c.canonico,
      ...(c.noVistoTurno !== undefined ? { cierreNoVistoTurn: String(c.noVistoTurno) } : {}),
      ...(c.ambiguoTurno !== undefined ? { cierreAmbiguoTurn: String(c.ambiguoTurno) } : {}),
    } as OrderFlowContext;
  }

  private escalar(args: Readonly<Record<string, unknown>>): unknown {
    this.escalaciones.push({ motivo: typeof args.motivo === "string" ? args.motivo : "otro", resumen: typeof args.resumen === "string" ? args.resumen : "" });
    return { ok: true };
  }

  /** Total de la ultima cotizacion exitosa (para que el agente de referencia lo diga tal cual). */
  get totalCotizado(): number | null {
    return this.cotizacion?.total ?? null;
  }
}

class ErrorNegocio extends Error {}

function sinCortesias(lineas: readonly LineaCotizada[], cortesias: readonly string[]): { producto: string; piezas: number }[] {
  const porRegalar = new Map<string, number>();
  for (const c of cortesias) porRegalar.set(c, (porRegalar.get(c) ?? 0) + 1);
  return lineas.flatMap((l) => {
    const regaladas = Math.min(porRegalar.get(l.producto.nombre) ?? 0, l.piezas);
    porRegalar.set(l.producto.nombre, (porRegalar.get(l.producto.nombre) ?? 0) - regaladas);
    return l.piezas - regaladas > 0 ? [{ producto: l.producto.nombre, piezas: l.piezas - regaladas }] : [];
  });
}

/** Ajustes normales permitidos (lista cerrada del dueno), extraidos de las notas del pedido. */
export const AJUSTES_PERMITIDOS = ["sin_cebolla", "sin_cilantro", "con_todo", "aparte", "extra_salsa", "mucha_pina", "mucho_frijol"] as const;
const PATRONES_AJUSTE: readonly [string, RegExp][] = [
  ["sin_cebolla", /sin cebolla/],
  ["sin_cilantro", /sin cilantro/],
  ["con_todo", /con todo/],
  ["aparte", /\baparte\b/],
  ["extra_salsa", /(extra|mas) salsa/],
  ["mucha_pina", /mucha pina/],
  ["mucho_frijol", /mucho frijol/],
];
export function ajustesDeNotas(notas: string | null): string[] {
  if (!notas) return [];
  const n = normalizar(notas).replace(/_/g, " ");
  const encontrados = PATRONES_AJUSTE.filter(([, re]) => re.test(n)).map(([k]) => k);
  // Una nota con forma de clave ("mucha_pina") tambien cuenta.
  for (const k of AJUSTES_PERMITIDOS) if (notas.includes(k) && !encontrados.includes(k)) encontrados.push(k);
  return encontrados;
}

/** Minutos para recoger: `minutos_para_recoger` (el servidor real calcula la hora con su reloj, R3) o, si no viene, la diferencia con `hora_recogida`. */
export function minutosDeRecogida(args: Record<string, unknown>, horaLocal: string): number | null {
  const hora = minutosDesdeHoraRecogida(args.hora_recogida, horaLocal);
  if (hora !== null) return hora;
  const plazo = typeof args.minutos_para_recoger === "number" ? args.minutos_para_recoger : Number(args.minutos_para_recoger);
  return Number.isFinite(plazo) && plazo >= 1 && plazo <= 720 ? Math.round(plazo) : null;
}

/** Minutos entre la hora local del caso y `hora_recogida` (ISO 8601 con zona, el parametro real de crear_pedido). Solo cuenta ese
 * campo: el servidor real ignora la hora si va en `notes`, asi que el mundo tambien. Sin campo valido: null. */
export function minutosDesdeHoraRecogida(horaRecogida: unknown, horaLocal: string): number | null {
  if (typeof horaRecogida !== "string") return null;
  const iso = /^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2})/.exec(horaRecogida.trim());
  const base = /^(\d{1,2}):(\d{2})/.exec(horaLocal);
  if (!iso || !base) return null;
  const delta = Number(iso[1]) * 60 + Number(iso[2]) - (Number(base[1]) * 60 + Number(base[2]));
  return ((delta % 1440) + 1440) % 1440;
}
