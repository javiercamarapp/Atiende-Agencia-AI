// @vitest-environment jsdom
//
// Rediseño estilo Skipper (14-dic-2026): En vivo, buscador, Horarios y acciones rapidas. Se prueba lo que decide que ve el usuario:
// (1) el cliente de mapas vuelve `no_disponible` (nunca ceros) sin la migracion 112 y adapta la busqueda (telefono ya enmascarado del
// servidor, pedido -> su recorrido), (2) la barra en vivo dice «sin dato» cuando el servidor manda null y cada cifra abre su filtro,
// (3) el mapa marca como aproximado el centro de colonia, no dibuja pedidos sin destino y une repartidor -> destino solo en camino,
// (4) la semana y los puentes de Horarios y (5) las acciones rapidas siguen al interruptor de operacion y al rol.
import { describe, expect, it, vi } from "vitest";
import { buscarGlobal, enviarUbicacion, fetchResumenMapas, type EnVivo, type ResumenMapas } from "../src/verticals/restaurantes/mapas-client.ts";
import { cifrasDeResumen } from "../src/verticals/restaurantes/components/envivo/BarraEnVivoRestaurantes.tsx";
import { geometria, pedidoEnFiltro } from "../src/verticals/restaurantes/pages/EnVivo.tsx";
import { puentesProximos, turnosDelDia } from "../src/verticals/restaurantes/pages/Horarios.tsx";
import { accionesRapidas } from "../src/verticals/restaurantes/acciones-rapidas.ts";
import { medidorDeCarga } from "../src/verticals/restaurantes/components/envivo/useMedidorCocina.ts";
import { etiquetaEstado, textoAntiguedad, textoCentavos } from "../src/verticals/restaurantes/lib/en-vivo-presentacion.ts";

const t = (clave: string, p?: Record<string, string | number>) => (p ? `${clave}${JSON.stringify(p)}` : clave);
const respuesta = (cuerpo: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json", ...headers } });

const RESUMEN: ResumenMapas = {
  alcance: "sucursal",
  sucursales: ["p1"],
  generadoAt: "2026-12-14T18:00:00Z",
  repartidoresEnRuta: [
    { userId: "r1", nombre: "Uno", pedidosEnCamino: 1, ubicacion: null, antiguedadS: null },
    { userId: "r2", nombre: "Dos", pedidosEnCamino: 2, ubicacion: { lat: 20.9, lng: -89.6, precisionM: 10, propertyId: "p1", recordedAt: "x" }, antiguedadS: 42 },
  ],
  pedidosEnCamino: 3,
  pedidosPendientes: 2,
  pedidosConProblema: 0,
  entregadosHoy: 14,
  ventaEntregadaHoyCentavos: 345000,
  ventaEnCaminoCentavos: 24000,
  tiempoPromedioEntregaMin: null,
  tiempoPromedioEntregaMuestra: 0,
  tiempoPromedioTotalMin: null,
};

describe("cliente de mapas", () => {
  it("sin la migracion 112 la lectura es no_disponible con el motivo (no un resumen en ceros)", async () => {
    const f = vi.fn(async () => respuesta({ disponible: false, motivo: "migracion_112_pendiente" }));
    const r = await fetchResumenMapas(f as unknown as typeof fetch, "https://api.test", "tok", "p1", "cuenta");
    expect(r).toEqual({ estado: "no_disponible", motivo: "migracion_112_pendiente" });
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe("https://api.test/v1/restaurantes/p1/admin/mapas/resumen?alcance=cuenta");
  });

  it("la busqueda arma enlaces reales: cliente -> su ficha, pedido -> su recorrido en En vivo, producto -> Productos", async () => {
    const f = vi.fn(async () =>
      respuesta({
        disponible: true,
        clientes: [{ id: "c1", nombre: null, telefono: "********4567", pedidos: 3, ultimoPedidoAt: null }],
        pedidos: [{ id: "o1", numero: 120, cliente: "Ana", estado: "en_camino", propertyId: "p1", total: 100, createdAt: "x" }],
        productos: [{ id: "pr1", nombre: "Tacos", categoria: "Comida", disponible: false }],
      }),
    );
    const r = await buscarGlobal(f as unknown as typeof fetch, "https://api.test", "tok", "p1", "demo", "an a", {
      pedidos: (n) => `${n} pedidos`,
      pedido: (n) => `#${n}`,
      estado: (e) => e,
      agotado: "Agotado",
      sinNombre: "Sin nombre",
    });
    expect(String((f.mock.calls[0] as unknown[])[0])).toContain("/admin/buscar?q=an%20a");
    expect(r).toEqual({
      estado: "ok",
      grupos: {
        clientes: [{ id: "c1", titulo: "Sin nombre", detalle: "********4567 · 3 pedidos", to: "/restaurantes/demo/clientes/c1" }],
        pedidos: [{ id: "o1", titulo: "#120", detalle: "Ana · en_camino", to: "/restaurantes/demo/en-vivo?pedido=o1" }],
        productos: [{ id: "pr1", titulo: "Tacos", detalle: "Comida · Agotado", to: "/restaurantes/demo/productos" }],
      },
    });
  });

  it("el GPS respeta el 429 (Retry-After) y deja de enviar con 503 o 403", async () => {
    const enviar = (status: number, headers: Record<string, string> = {}) =>
      enviarUbicacion(vi.fn(async () => respuesta({ resultado: "registrada", siguienteEnS: 10 }, status, headers)) as unknown as typeof fetch, "https://api.test", "tok", "p1", { lat: 20.9, lng: -89.6 });
    expect(await enviar(201)).toEqual({ resultado: "registrada", siguienteEnS: 10 });
    expect(await enviar(429, { "retry-after": "30" })).toEqual({ resultado: "espera", siguienteEnS: 30 });
    expect((await enviar(503)).resultado).toBe("no_disponible");
    expect((await enviar(403)).resultado).toBe("sin_permiso");
  });
});

describe("barra en vivo", () => {
  it("dato ausente = «sin dato» (null), conteos reales y cada cifra abre su filtro", () => {
    const onFiltro = vi.fn();
    const cifras = cifrasDeResumen(t, RESUMEN, "en_camino", onFiltro);
    const porId = Object.fromEntries(cifras.map((c) => [c.id, c]));
    expect(porId["tiempo"]!.valor).toBeNull();
    expect(porId["entregadas"]!.valor).toBe("14");
    expect(porId["repartidores"]!.valor).toBe("2");
    expect(porId["repartidores"]!.detalle).toContain("restaurantes.enVivo.gpsHace");
    expect(porId["problema"]).toBeUndefined();
    expect(porId["en-camino"]!.activa).toBe(true);
    porId["pendientes"]!.onClick!();
    expect(onFiltro).toHaveBeenCalledWith("pendientes");
    expect(porId["venta-entregada"]!.valor).toBe(textoCentavos(345000));
  });

  it("textos de apoyo: estado desconocido tal cual y antiguedad en s / min", () => {
    expect(etiquetaEstado("raro")).toBe("raro");
    expect(etiquetaEstado("en_camino")).toBe("En camino");
    expect(textoAntiguedad(42)).toBe("42 s");
    expect(textoAntiguedad(185)).toBe("3 min");
  });
});

describe("mapa de En vivo", () => {
  const datos: EnVivo = {
    propertyId: "p1",
    generadoAt: "x",
    sucursal: { lat: 20.97, lng: -89.62 },
    pedidos: [
      { id: "a", numero: 1, estado: "en_camino", canal: "domicilio", cliente: "Ana", createdAt: "x", listoAt: null, salioAt: "x", estimatedDeliveryAt: null, destino: { lat: 20.98, lng: -89.61, fuente: "zona_centroide" }, repartidor: { userId: "r", nombre: "R", pedidosAbiertos: 1, estadoUbicacion: "reciente", ubicacion: { lat: 20.975, lng: -89.615, precisionM: 5, orderId: "a", recordedAt: "x", antiguedadS: 20 } } },
      { id: "b", numero: 2, estado: "preparando", canal: "domicilio", cliente: null, createdAt: "x", listoAt: null, salioAt: null, estimatedDeliveryAt: null, destino: null, repartidor: null },
    ],
    repartidores: [{ userId: "r", nombre: "R", pedidosAbiertos: 1, estadoUbicacion: "desactualizada", ubicacion: { lat: 20.975, lng: -89.615, precisionM: 5, orderId: "a", recordedAt: "x", antiguedadS: 900 } }],
  };

  it("centro de colonia = aproximado; sin destino no se dibuja; linea repartidor -> destino solo en camino; GPS viejo atenuado", () => {
    const { puntos, lineas } = geometria(t, datos, "todos", "Centro");
    expect(puntos.map((p) => p.id)).toEqual(["sucursal", "pedido:a", "rep:r"]);
    expect(puntos.find((p) => p.id === "pedido:a")!.aproximado).toBe(true);
    expect(puntos.find((p) => p.id === "rep:r")!.desactualizado).toBe(true);
    expect(lineas).toHaveLength(1);
    expect(geometria(t, datos, "repartidores", undefined).puntos.map((p) => p.tipo)).toEqual(["sucursal", "repartidor"]);
    expect(geometria(t, datos, "calor", undefined).puntos.map((p) => p.tipo)).toEqual(["sucursal"]);
  });

  it("filtros: pendientes agrupa nuevo/por aprobar/preparando/listo", () => {
    expect(pedidoEnFiltro(datos.pedidos[1]!, "pendientes")).toBe(true);
    expect(pedidoEnFiltro(datos.pedidos[0]!, "pendientes")).toBe(false);
    expect(pedidoEnFiltro(datos.pedidos[0]!, "en_camino")).toBe(true);
  });
});

describe("Horarios", () => {
  it("turnos del dia ordenados por apertura y puentes de la sucursal que aun no terminan", () => {
    const horario = [
      { dias: [1, 2], abre: "18:00", cierra: "01:00" },
      { dias: [1], abre: "12:00", cierra: "16:00" },
    ];
    expect(turnosDelDia(horario, 1).map((h) => h.abre)).toEqual(["12:00", "18:00"]);
    expect(turnosDelDia(horario, 0)).toEqual([]);
    const puentes = [
      { id: "1", branchId: "p1", fechaDesde: "2026-12-24", fechaHasta: "2026-12-25", horario: [], motivo: null },
      { id: "2", branchId: "p1", fechaDesde: "2026-11-01", fechaHasta: "2026-11-02", horario: [], motivo: null },
      { id: "3", branchId: "otra", fechaDesde: "2026-12-31", fechaHasta: "2026-12-31", horario: [], motivo: null },
    ];
    expect(puentesProximos(puentes, "p1", "2026-12-14").map((p) => p.id)).toEqual(["1"]);
  });
});

describe("acciones rapidas del riel", () => {
  it("con el panel de operacion: nuevo, cola y turno; sin el: pedidos y en vivo; el cierre solo con gestion", () => {
    expect(accionesRapidas("demo", { operacion: true, gestion: false }).map((a) => a.to)).toEqual(["/restaurantes/demo/operacion/nuevo", "/restaurantes/demo/operacion", "/restaurantes/demo/operacion/turno"]);
    expect(accionesRapidas("demo", { operacion: false, gestion: true }).map((a) => a.id)).toEqual(["pedidos", "en-vivo", "cierre"]);
  });
});

describe("medidor de carga de cocina (114)", () => {
  const base = { abiertos: 6, muestras: 30, horaLocal: 14, generadoAt: "x" };
  it("sin historial suficiente o capacidad 0 no se dibuja (nunca una capacidad inventada)", () => {
    expect(medidorDeCarga({ ...base, capacidadP90: null }, "/x")).toBeNull();
    expect(medidorDeCarga({ ...base, capacidadP90: 0 }, "/x")).toBeNull();
    expect(medidorDeCarga({ ...base, abiertos: 3, capacidadP90: 1 }, "/x")).toBeNull();
  });
  it("abiertos contra el p90 redondeado, con texto corto y nombre accesible", () => {
    expect(medidorDeCarga({ ...base, capacidadP90: 8.6 }, "/restaurantes/demo/pedidos")).toEqual({
      abiertos: 6,
      capacidad: 9,
      titulo: "Cocina",
      texto: "6 de 9",
      aviso: null,
      etiqueta: "Cocina: 6 de 9 pedidos abiertos",
      to: "/restaurantes/demo/pedidos",
    });
    expect([6, 8, 9].map((abiertos) => medidorDeCarga({ ...base, abiertos, capacidadP90: 9 }, "/x")!.aviso)).toEqual([null, "Casi llena", "Llena"]);
  });
});
