// Configuracion del Copiloto de RESTAURANTES (vertical piloto). Todas las preguntas dicen su periodo y apuntan a una
// herramienta que EXISTE en `buildRestaurantesDataChatCatalog` (packages/domain-restaurantes/src/data-chat/catalog.ts):
// ventas_por_dia, ventas_por_sucursal, productos_mas_vendidos, ticket_medio, pedidos_por_canal, horas_pico,
// clientes_recurrentes y promociones, y (CFO-09, «Pregunta a tu CFO») las nueve `cfo_*` del CFO. Nada aqui son respuestas: solo preguntas que el servidor contesta con datos reales.
import type { CopilotoConfigIngles, CopilotoConfigVertical } from "./tipos.ts";

export const SUGERENCIAS_COPILOTO_RESTAURANTES: readonly string[] = [
  "¿Cuánto vendí esta semana?",
  "¿Cuáles son mis productos más vendidos este mes?",
  "¿A qué horas tengo más pedidos en los últimos 30 días?",
  "¿Qué es lo más importante esta semana?",
  "¿Cómo va mi estado de resultados este mes por sucursal?",
];

/** Ingles de la config (i18n ES/EN): misma consulta directa por pregunta, textos de la portada y temas. */
export const COPILOTO_RESTAURANTES_EN: CopilotoConfigIngles = {
  textos: {
    titulo: "Ask your data",
    subtitulo: "Your sales, orders and customers, with the figure the system already calculated.",
    nota: "Answers only with figures already calculated on the server and tells you where they come from; if there's no data, it says so. It never makes up numbers. CFO answers organize your operating data and don't replace your accountant.",
    placeholder: "Ask about your restaurant…",
    fases: [
      [0, "Understanding your question…"],
      [2500, "Querying your data…"],
      [8000, "Putting the answer together…"],
      [20000, "Still working on this…"],
    ],
  },
  temas: {
    "Ventas": "Sales",
    "Operación": "Operations",
    "Menú": "Menu",
    "Clientes": "Customers",
    "CFO": "CFO",
  },
  preguntas: {
    "¿Cuánto vendí esta semana?": "How much did I sell this week?",
    "¿Cuáles son mis productos más vendidos este mes?": "What are my best-selling products this month?",
    "¿A qué horas tengo más pedidos en los últimos 30 días?": "At what times do I get the most orders in the last 30 days?",
    "¿Qué es lo más importante esta semana?": "What matters most this week?",
    "¿Cómo va mi estado de resultados este mes por sucursal?": "How is my income statement this month by location?",
    "¿Cuánto vendí por día en los últimos 7 días?": "How much did I sell per day over the last 7 days?",
    "¿Cuál es mi ticket medio este mes?": "What is my average ticket this month?",
    "¿Cuánto vendió cada sucursal este mes?": "How much did each location sell this month?",
    "¿Cuántos pedidos tengo por canal este mes?": "How many orders do I have per channel this month?",
    "¿Cuántos clientes recurrentes tuve este mes?": "How many returning customers did I have this month?",
    "¿Qué promociones tengo activas y cuántas veces se han usado?": "Which promotions are active and how many times have they been used?",
    "¿Qué sucursal vende menos que su promedio este mes?": "Which location is selling below its average this month?",
    "¿Qué porcentaje de mis clientes son frecuentes en los últimos 30 días?": "What share of my customers are frequent in the last 30 days?",
    "¿Cuánto me cuesta el agente por pedido este mes?": "How much does the agent cost me per order this month?",
    "¿Qué canal me trae más pedidos este mes?": "Which channel brings me the most orders this month?",
    "¿Cuántos clientes nuevos tuve este mes?": "How many new customers did I have this month?",
    "¿Qué día de la semana vendo más este mes?": "Which day of the week do I sell the most this month?",
    "¿Qué platillos se venden menos este mes?": "Which dishes sell the least this month?",
    "¿De qué colonias vienen más pedidos este mes?": "Which neighborhoods do most orders come from this month?",
  },
  etiquetasHerramienta: {
    ventas_por_dia: "Reading sales per day",
    ventas_por_sucursal: "Comparing sales per location",
    productos_mas_vendidos: "Finding the best-selling products",
    ticket_medio: "Calculating the average ticket",
    pedidos_por_canal: "Counting orders per channel",
    horas_pico: "Reviewing peak hours",
    clientes_recurrentes: "Reviewing returning customers",
    promociones: "Reviewing promotions",
    cfo_resumen: "Putting together the CFO summary",
    cfo_lo_mas_importante: "Finding what matters most",
    cfo_estado_resultados: "Building the income statement",
    cfo_comparar_sucursales: "Comparing your locations",
    cfo_clientes: "Reviewing your customers",
    cfo_platillos: "Reviewing your dishes",
    cfo_patrones: "Looking for sales patterns",
    cfo_agente: "Reviewing agent performance",
    cfo_softrestaurant: "Reviewing SoftRestaurant",
  },
  textoSinAcceso: "Your role doesn't have access to the Copilot. Ask the owner for access.",
};

export const COPILOTO_RESTAURANTES: CopilotoConfigVertical = {
  vertical: "restaurantes",
  textos: {
    titulo: "Pregúntale a tus datos",
    subtitulo: "Tus ventas, pedidos y clientes, con la cifra que ya calculó el sistema.",
    nota: "Responde solo con cifras ya calculadas en el servidor y te dice de dónde salen; si no hay dato, te lo dice. No inventa números. Las respuestas del CFO organizan tus datos operativos y no sustituyen a tu contador.",
    placeholder: "Pregunta sobre tu restaurante…",
    fases: [
      [0, "Entendiendo tu pregunta…"],
      [2500, "Consultando tus datos…"],
      [8000, "Armando la respuesta…"],
      [20000, "Sigo trabajando en esto…"],
    ],
  },
  sugerencias: SUGERENCIAS_COPILOTO_RESTAURANTES,
  // Temas alineados con los grupos del panel (equivalencias §3): Ventas, Operación, Menú, Clientes y CFO (5 = una fila en escritorio). Las
  // preguntas `cfo_*` fuera de la tarjeta CFO tambien exigen `cfo.ver`: a quien no lo tiene se le quitan (ver COPILOTO_RESTAURANTES_SIN_CFO).
  categorias: [
    {
      titulo: "Ventas",
      preguntas: ["¿Cuánto vendí por día en los últimos 7 días?", "¿Cuál es mi ticket medio este mes?", "¿Cuánto vendió cada sucursal este mes?"],
    },
    {
      titulo: "Operación",
      preguntas: ["¿Cuántos pedidos tengo por canal este mes?", "¿A qué horas tengo más pedidos en los últimos 30 días?", "¿Qué día de la semana vendo más este mes?"],
    },
    {
      titulo: "Menú",
      preguntas: ["¿Cuáles son mis productos más vendidos este mes?", "¿Qué platillos se venden menos este mes?", "¿Qué promociones tengo activas y cuántas veces se han usado?"],
    },
    {
      titulo: "Clientes",
      preguntas: ["¿Cuántos clientes recurrentes tuve este mes?", "¿Cuántos clientes nuevos tuve este mes?", "¿De qué colonias vienen más pedidos este mes?"],
    },
    {
      titulo: "CFO",
      preguntas: [
        "¿Qué es lo más importante esta semana?",
        "¿Cómo va mi estado de resultados este mes por sucursal?",
        "¿Qué sucursal vende menos que su promedio este mes?",
        "¿Qué porcentaje de mis clientes son frecuentes en los últimos 30 días?",
        "¿Cuánto me cuesta el agente por pedido este mes?",
      ],
    },
  ],
  directas: {
    "¿Cuánto vendí esta semana?": { tool: "ventas_por_dia", args: { periodo: "esta_semana" } },
    "¿Cuáles son mis productos más vendidos este mes?": { tool: "productos_mas_vendidos", args: { periodo: "este_mes" } },
    "¿A qué horas tengo más pedidos en los últimos 30 días?": { tool: "horas_pico", args: { periodo: "ultimos_30_dias" } },
    "¿Cuántos clientes recurrentes tuve este mes?": { tool: "clientes_recurrentes", args: { periodo: "este_mes" } },
    "¿Qué es lo más importante esta semana?": { tool: "cfo_lo_mas_importante", args: { periodo: "esta_semana" } },
    "¿Cómo va mi estado de resultados este mes por sucursal?": { tool: "cfo_estado_resultados", args: { periodo: "este_mes" } },
    "¿Qué sucursal vende menos que su promedio este mes?": { tool: "cfo_comparar_sucursales", args: { periodo: "este_mes" } },
    "¿Qué porcentaje de mis clientes son frecuentes en los últimos 30 días?": { tool: "cfo_clientes", args: { periodo: "ultimos_30_dias" } },
    "¿Cuánto me cuesta el agente por pedido este mes?": { tool: "cfo_agente", args: { periodo: "este_mes" } },
    "¿Cuánto vendí por día en los últimos 7 días?": { tool: "ventas_por_dia", args: { periodo: "ultimos_7_dias" } },
    "¿Cuál es mi ticket medio este mes?": { tool: "ticket_medio", args: { periodo: "este_mes" } },
    "¿Cuánto vendió cada sucursal este mes?": { tool: "ventas_por_sucursal", args: { periodo: "este_mes" } },
    "¿Cuántos pedidos tengo por canal este mes?": { tool: "pedidos_por_canal", args: { periodo: "este_mes" } },
    "¿Qué promociones tengo activas y cuántas veces se han usado?": { tool: "promociones" },
    "¿Cuántos clientes nuevos tuve este mes?": { tool: "clientes_recurrentes", args: { periodo: "este_mes" } },
    "¿Qué día de la semana vendo más este mes?": { tool: "cfo_patrones", args: { periodo: "este_mes", vista: "dia_semana" } },
    "¿Qué platillos se venden menos este mes?": { tool: "cfo_platillos", args: { periodo: "este_mes", vista: "menos_vendidos" } },
    "¿De qué colonias vienen más pedidos este mes?": { tool: "cfo_patrones", args: { periodo: "este_mes", vista: "colonias" } },
  },
  etiquetasHerramienta: {
    ventas_por_dia: "Leyendo las ventas por día",
    ventas_por_sucursal: "Comparando las ventas por sucursal",
    productos_mas_vendidos: "Buscando los productos más vendidos",
    ticket_medio: "Calculando el ticket medio",
    pedidos_por_canal: "Contando los pedidos por canal",
    horas_pico: "Revisando las horas pico",
    clientes_recurrentes: "Revisando clientes recurrentes",
    promociones: "Revisando las promociones",
    cfo_resumen: "Armando el resumen del CFO",
    cfo_lo_mas_importante: "Buscando lo más importante",
    cfo_estado_resultados: "Armando el estado de resultados",
    cfo_comparar_sucursales: "Comparando tus sucursales",
    cfo_clientes: "Revisando tus clientes",
    cfo_platillos: "Revisando tus platillos",
    cfo_patrones: "Buscando patrones de venta",
    cfo_agente: "Revisando el desempeño del agente",
    cfo_softrestaurant: "Revisando SoftRestaurant",
  },
  rutasFuente: {
    ventas_por_dia: "/restaurantes/:orgSlug/historial",
    ventas_por_sucursal: "/restaurantes/:orgSlug/sucursales",
    productos_mas_vendidos: "/restaurantes/:orgSlug/productos",
    ticket_medio: "/restaurantes/:orgSlug/historial",
    pedidos_por_canal: "/restaurantes/:orgSlug/pedidos",
    horas_pico: "/restaurantes/:orgSlug/historial",
    clientes_recurrentes: "/restaurantes/:orgSlug/clientes",
    promociones: "/restaurantes/:orgSlug/promociones",
    // CFO-09: las pestañas del CFO que ya existen en main (CFO-07); Clientes, Platillos, Patrones, Operación y SoftRestaurant llegan con CFO-08:
    // mientras tanto abren la pantalla del CFO (que cae en Resumen). Repuntar a su pestaña cuando CFO-08 se fusione.
    cfo_resumen: "/restaurantes/:orgSlug/cfo/resumen",
    cfo_lo_mas_importante: "/restaurantes/:orgSlug/cfo/resumen",
    cfo_estado_resultados: "/restaurantes/:orgSlug/cfo/estado-resultados",
    cfo_comparar_sucursales: "/restaurantes/:orgSlug/cfo/sucursales",
    cfo_clientes: "/restaurantes/:orgSlug/cfo",
    cfo_platillos: "/restaurantes/:orgSlug/cfo",
    cfo_patrones: "/restaurantes/:orgSlug/cfo",
    cfo_agente: "/restaurantes/:orgSlug/cfo",
    cfo_softrestaurant: "/restaurantes/:orgSlug/cfo",
  },
  maxCaracteres: 600,
  textoSinAcceso: "Tu rol no tiene acceso al Copiloto. Pídele acceso al dueño.",
  en: COPILOTO_RESTAURANTES_EN,
};

/** Chips de quien NO tiene `cfo.ver` (staff): los de siempre, sin ninguna pregunta del CFO. */
export const SUGERENCIAS_COPILOTO_RESTAURANTES_SIN_CFO: readonly string[] = [
  "¿Cuánto vendí esta semana?",
  "¿Cuáles son mis productos más vendidos este mes?",
  "¿A qué horas tengo más pedidos en los últimos 30 días?",
  "¿Qué canal me trae más pedidos este mes?",
  "¿Cuántos clientes recurrentes tuve este mes?",
];

const sinCfo = <T>(m: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(m).filter(([k]) => !k.startsWith("cfo_")));

/** Config para roles sin `cfo.ver`: el servidor tampoco les expone las herramientas `cfo_*` (catalogo por rol), asi que no se les ofrece nada del CFO. */
export const COPILOTO_RESTAURANTES_SIN_CFO: CopilotoConfigVertical = {
  ...COPILOTO_RESTAURANTES,
  textos: { ...COPILOTO_RESTAURANTES.textos, nota: "Responde solo con cifras ya calculadas en el servidor y te dice de dónde salen; si no hay dato, te lo dice. No inventa números." },
  en: {
    ...COPILOTO_RESTAURANTES_EN,
    textos: { ...COPILOTO_RESTAURANTES_EN.textos, nota: "Answers only with figures already calculated on the server and tells you where they come from; if there's no data, it says so. It never makes up numbers." },
  },
  sugerencias: SUGERENCIAS_COPILOTO_RESTAURANTES_SIN_CFO,
  // Sin la tarjeta CFO y sin las preguntas `cfo_*` de los demas temas; un tema que se queda sin preguntas no se pinta.
  categorias: COPILOTO_RESTAURANTES.categorias
    .filter((c) => c.titulo !== "CFO")
    .map((c) => ({ ...c, preguntas: c.preguntas.filter((q) => !COPILOTO_RESTAURANTES.directas[q]?.tool.startsWith("cfo_")) }))
    .filter((c) => c.preguntas.length > 0),
  directas: {
    ...Object.fromEntries(Object.entries(COPILOTO_RESTAURANTES.directas).filter(([, d]) => !d.tool.startsWith("cfo_"))),
    "¿Qué canal me trae más pedidos este mes?": { tool: "pedidos_por_canal", args: { periodo: "este_mes" } },
  },
  etiquetasHerramienta: sinCfo(COPILOTO_RESTAURANTES.etiquetasHerramienta),
  rutasFuente: sinCfo(COPILOTO_RESTAURANTES.rutasFuente),
};
