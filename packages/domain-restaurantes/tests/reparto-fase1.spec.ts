// Reparto fase 1 (migracion 119). Las reglas de permisos, candado y ventana las prueba la base real (scripts/verify-reparto-fase1); aqui: el mensaje
// para el grupo (sin PII por omision), la validacion de umbrales, la medicion, el estado de la vigilancia, el plazo de escalacion, los barridos con
// el productor de notificaciones y la base SIN migrar con AbortAwareFakeSession (estado abortado real).
import { describe, expect, it } from "vitest";
import { coloniaSinDomicilio, mensajeGrupoRepartidores, montoGrupo, type DatosMensajeGrupo } from "../src/reparto/mensaje-grupo.ts";
import {
  RepartoParametrosError,
  RepartoSinAccesoError,
  RepartoYaAsignadoError,
  asignarRepartidorExterno,
  barrerAvisosReparto,
  barrerVigilanciaAgente,
  estadoVigilancia,
  guardarRepartidorExterno,
  leerConfigReparto,
  leerRepartoPedido,
  leerUmbralesEscalacionAgente,
  resumirMetricasReparto,
  validarConfigReparto,
} from "../src/reparto/fase1.ts";
import { debeEscalarPorPlazo } from "../src/whatsapp/escalacion-por-plazo.ts";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";

function pgError(code: string): Error & { code: string } {
  const err = new Error(`sqlstate ${code}`) as Error & { code: string };
  err.code = code;
  return err;
}

const BASE: DatosMensajeGrupo = {
  marca: "Terranorte",
  folio: 1042,
  colonia: "Centro",
  referencia: "Portón verde",
  formaPago: "efectivo",
  pagoTransferenciaEstado: null,
  total: 250,
  pagaCon: 500,
  costoEnvio: null,
  clienteNombre: null,
  clienteDireccion: null,
};

const IDS = { organizationId: "00000000-0000-0000-0000-0000000000a1", propertyId: "00000000-0000-0000-0000-0000000000b1", orderId: "00000000-0000-0000-0000-0000000000c1" };

describe("mensajeGrupoRepartidores", () => {
  it("por omision lleva marca, colonia, monto, referencia y cobro, sin nombre ni direccion del cliente", () => {
    const m = mensajeGrupoRepartidores(BASE);
    expect(m).toBe(["TERRANORTE PARA CENTRO $250", "Pedido #1042", "Referencia: Portón verde", "Cobrar $250 en efectivo (paga con $500, llevar cambio de $250)"].join("\n"));
    expect(m).not.toMatch(/Cliente:|Dirección:/);
  });

  it("con permiso de la organizacion agrega nombre y direccion; costo de envio solo si lo hay", () => {
    const m = mensajeGrupoRepartidores({ ...BASE, clienteNombre: "Ana Ficticia", clienteDireccion: "Calle 10 x 5", costoEnvio: 35 });
    expect(m).toContain("Envío: $35");
    expect(m).toContain("Cliente: Ana Ficticia");
    expect(m).toContain("Dirección: Calle 10 x 5");
  });

  it("sin datos completos, una colonia que trae la calle pegada sale sola; las que llevan numero en el nombre no cambian", () => {
    expect(mensajeGrupoRepartidores({ ...BASE, colonia: "Centro calle 60 123 entre 45 y 47" }).split("\n")[0]).toMatch(/PARA CENTRO \$/);
    for (const [dada, sale] of [["Itzimná C.P. 97100", "Itzimná"], ["Las Américas 123 x 45", "Las Américas"], ["Pacabtún 12 x 45 y 47", "Pacabtún"], ["5 de Febrero", "5 de Febrero"], ["Vergel 2", "Vergel 2"], ["Casa Blanca", "Casa Blanca"], ["Avenida Alemán", "Avenida Alemán"], ["", null]] as const) expect(coloniaSinDomicilio(dada), dada).toBe(sale);
  });

  it("formas de pago: terminal, transferencia verificada (no cobrar) o por confirmar; sin colonia lo dice", () => {
    expect(mensajeGrupoRepartidores({ ...BASE, formaPago: "tarjeta" })).toContain("Cobrar $250 con terminal");
    expect(mensajeGrupoRepartidores({ ...BASE, formaPago: "transferencia", pagoTransferenciaEstado: "verificado" })).toContain("Pagado por transferencia: no cobrar");
    expect(mensajeGrupoRepartidores({ ...BASE, formaPago: "transferencia", pagoTransferenciaEstado: "pendiente" })).toContain("Transferencia por confirmar: $250");
    expect(mensajeGrupoRepartidores({ ...BASE, colonia: null, folio: null, referencia: null }).split("\n")[0]).toBe("TERRANORTE PARA COLONIA POR CONFIRMAR $250");
    expect(montoGrupo(1250.5)).toBe("$1,250.50");
  });
});

describe("validarConfigReparto", () => {
  const ok = { mensajeDatosCompletos: false, desempateSegundos: 60, sinRepartidorMin: 8, noSalioMin: 20, vigilanciaActiva: true, agenteSinRespuestaMin: 10, sinPedidosMin: 90, escalarTrasMin: null, escalarTrasIntentos: null };
  it("acepta los rangos de la base y rechaza lo que el CHECK rechazaria", () => {
    expect(validarConfigReparto(ok)).toBeNull();
    expect(validarConfigReparto({ ...ok, escalarTrasMin: 15, escalarTrasIntentos: 3 })).toBeNull();
    expect(validarConfigReparto({ ...ok, desempateSegundos: 601 })).toMatch(/desempateSegundos/);
    expect(validarConfigReparto({ ...ok, escalarTrasIntentos: 0 })).toMatch(/escalarTrasIntentos/);
    expect(validarConfigReparto({ ...ok, mensajeDatosCompletos: "si" })).toMatch(/mensajeDatosCompletos/);
    expect(validarConfigReparto({ ...ok, sinRepartidorMin: 2.5 })).toMatch(/sinRepartidorMin/);
  });
});

describe("medicion y vigilancia", () => {
  it("tiempo a asignacion desde cocina y a salida desde la asignacion; promedios sin datos negativos ni faltantes", () => {
    const r = resumirMetricasReparto([
      { order_id: "o1", order_number: 1, created_at: "2026-12-14T18:00:00Z", promovido_at: null, primera_asignacion_at: "2026-12-14T18:06:00Z", salio_at: "2026-12-14T18:16:00Z" },
      { order_id: "o2", order_number: 2, created_at: "2026-12-14T17:00:00Z", promovido_at: "2026-12-14T18:00:00Z", primera_asignacion_at: "2026-12-14T18:04:00Z", salio_at: null },
      { order_id: "o3", order_number: 3, created_at: "2026-12-14T18:10:00Z", promovido_at: null, primera_asignacion_at: "2026-12-14T18:05:00Z", salio_at: "2026-12-14T18:01:00Z" },
    ]);
    expect(r.pedidos.map((p) => [p.asignacionMin, p.salidaMin])).toEqual([
      [6, 10],
      [4, null],
      [null, null],
    ]);
    expect(r.promedioAsignacionMin).toBe(5);
    expect(r.promedioSalidaMin).toBe(10);
    expect(resumirMetricasReparto([]).promedioAsignacionMin).toBeNull();
  });

  it("sin canal de WhatsApp no hay alarma; pausada; alerta solo con mensajes atrasados", () => {
    expect(estadoVigilancia({ canalConectado: false, vigilanciaActiva: true, pendientesAtrasados: 9 })).toBe("sin_canal");
    expect(estadoVigilancia({ canalConectado: true, vigilanciaActiva: false, pendientesAtrasados: 9 })).toBe("pausada");
    expect(estadoVigilancia({ canalConectado: true, vigilanciaActiva: true, pendientesAtrasados: 0 })).toBe("ok");
    expect(estadoVigilancia({ canalConectado: true, vigilanciaActiva: true, pendientesAtrasados: 2 })).toBe("alerta");
  });
});

describe("debeEscalarPorPlazo", () => {
  const t = (min: number) => new Date(Date.parse("2026-12-14T18:00:00Z") + min * 60_000).toISOString();
  it("escala una sola vez: en el primer turno que cruza el plazo, no antes ni despues", () => {
    const hilo = [
      { role: "user" as const, content: "hola", at: t(0) },
      { role: "assistant" as const, content: "¿Qué le preparo?", at: t(1) },
      { role: "user" as const, content: "mmm", at: t(16) },
    ];
    expect(debeEscalarPorPlazo(hilo, 15, new Date(t(16)))).toBe(true);
    expect(debeEscalarPorPlazo(hilo, 15, new Date(t(10)))).toBe(false);
    const yaEscalado = [...hilo, { role: "assistant" as const, content: "aviso", at: t(16) }, { role: "user" as const, content: "?", at: t(20) }];
    expect(debeEscalarPorPlazo(yaEscalado, 15, new Date(t(20)))).toBe(false);
  });
  it("sin plazo, sin hora en los mensajes o con un pedido registrado despues, no escala", () => {
    const hilo = [
      { role: "user" as const, content: "hola", at: t(0) },
      { role: "assistant" as const, content: "listo", at: t(5), pedidoCreado: true as const },
      { role: "user" as const, content: "gracias", at: t(30) },
    ];
    expect(debeEscalarPorPlazo(hilo, null, new Date(t(60)))).toBe(false);
    expect(debeEscalarPorPlazo([{ role: "user", content: "hola" }], 5, new Date(t(60)))).toBe(false);
    expect(debeEscalarPorPlazo(hilo, 15, new Date(t(40)))).toBe(false);
    expect(debeEscalarPorPlazo(hilo, 15, new Date(t(46)))).toBe(true);
  });
});

describe("barridos con el productor de notificaciones", () => {
  it("avisos de reparto: uno por pedido y tipo (clave = id del pedido), con folio y minutos, sin PII; tipos fuera del catalogo no se emiten", async () => {
    const emisiones: unknown[][] = [];
    const s = new AbortAwareFakeSession([
      {
        match: /reparto_avisos_candidatos/,
        respond: () => [
          { tipo: "restaurantes.reparto.sin_repartidor", organization_id: IDS.organizationId, property_id: IDS.propertyId, order_id: IDS.orderId, order_number: "1042", minutos: 12 },
          { tipo: "restaurantes.otro", organization_id: IDS.organizationId, property_id: IDS.propertyId, order_id: IDS.orderId, order_number: 1, minutos: 1 },
        ],
      },
      { match: /select core\.emit_notification/, respond: () => [{ emit_notification: 1 }] },
    ]);
    const original = s.query.bind(s);
    s.query = (async (sql: string, p?: unknown[]) => {
      if (/emit_notification/.test(sql)) emisiones.push(p ?? []);
      return original(sql, p);
    }) as typeof s.query;
    const r = await barrerAvisosReparto(s, { now: new Date("2026-12-14T18:30:00Z") });
    expect(r).toEqual({ disponible: true, candidatos: 2, emitidas: 1, sinNuevas: 0, errores: 1 });
    expect(emisiones).toHaveLength(1);
    expect(emisiones[0]![2]).toBe("restaurantes.reparto.sin_repartidor");
    expect(emisiones[0]![5]).toBe("Un pedido listo lleva 12 minutos sin repartidor");
    expect(emisiones[0]![10]).toBe(`restaurantes.reparto.sin_repartidor:${IDS.orderId}`);
  });

  it("vigilancia: dedupe por organizacion y hora de Merida", async () => {
    const emisiones: unknown[][] = [];
    const s = new AbortAwareFakeSession([
      { match: /agente_vigilancia_candidatos/, respond: () => [{ tipo: "restaurantes.agente.sin_respuesta", organization_id: IDS.organizationId, minutos: 10, cantidad: 3 }] },
      { match: /select core\.emit_notification/, respond: () => [{ emit_notification: 1 }] },
    ]);
    const original = s.query.bind(s);
    s.query = (async (sql: string, p?: unknown[]) => {
      if (/emit_notification/.test(sql)) emisiones.push(p ?? []);
      return original(sql, p);
    }) as typeof s.query;
    const r = await barrerVigilanciaAgente(s, { now: new Date("2026-12-14T18:30:00Z") });
    expect(r.emitidas).toBe(1);
    expect(emisiones[0]![10]).toBe("restaurantes.agente.sin_respuesta:2026-12-14T12");
    expect(emisiones[0]![6]).toContain("Hay 3 mensajes de clientes sin respuesta después de 10 minutos");
  });
});

describe("envio cobrado en el mensaje del grupo (migracion 115)", () => {
  const FILA = { marca: "Sandrito's", order_number: 12, colonia: "Centro", referencia: null, forma_pago: "efectivo", pago_transferencia_estado: null, total: 347, paga_con: 500, cliente_nombre: null, cliente_direccion: null, estado: "listo", canal: "domicilio", datos_completos: false };
  const sesion = (envio: () => unknown) =>
    new AbortAwareFakeSession([
      { match: /reparto_datos_mensaje/, respond: () => [FILA] },
      { match: /asignacion_reparto/, respond: () => [] },
      { match: /cargo_envio/, respond: envio },
      { match: /select 1 as vivo/, respond: () => [{ vivo: 1 }] },
    ]);
  it("con la 115 el mensaje lleva el envio cobrado del pedido", async () => {
    const r = await leerRepartoPedido(sesion(() => [{ cargo_envio: "47.00" }]), IDS);
    expect(r.disponible).toBe(true);
    expect(r.mensaje).toContain("Envío: $47");
  });
  it("sin la 115 (42703) el mensaje sale sin envio y la sesion sigue usable", async () => {
    const s = sesion(() => pgError("42703"));
    const r = await leerRepartoPedido(s, IDS);
    expect(r.disponible).toBe(true);
    expect(r.mensaje).not.toContain("Envío");
    expect((await s.query("select 1 as vivo")).rows).toEqual([{ vivo: 1 }]);
  });
});

describe("base sin la 119 y errores de la base", () => {
  it("lecturas y barridos devuelven disponible:false y la sesion sigue usable (SAVEPOINT)", async () => {
    const s = new AbortAwareFakeSession([
      { match: /reparto_config|reparto_avisos_candidatos|agente_vigilancia_candidatos|reparto_datos_mensaje|reparto_umbrales_escalacion/, respond: () => pgError("42P01") },
      { match: /select 1 as vivo/, respond: () => [{ vivo: 1 }] },
    ]);
    expect((await leerConfigReparto(s, IDS.organizationId)).disponible).toBe(false);
    expect((await barrerAvisosReparto(s, { now: new Date() })).disponible).toBe(false);
    expect((await barrerVigilanciaAgente(s, { now: new Date() })).disponible).toBe(false);
    expect((await leerRepartoPedido(s, IDS)).disponible).toBe(false);
    expect(await leerUmbralesEscalacionAgente(s, IDS.organizationId)).toBeNull();
    expect((await s.query("select 1 as vivo")).rows).toEqual([{ vivo: 1 }]);
  });

  it("asignar: 23505 = ya asignado fuera de la ventana; 42501 = sin permiso; 23505 al guardar repartidor = telefono repetido", async () => {
    const asignar = (code: string) => new AbortAwareFakeSession([{ match: /reparto_asignar/, respond: () => pgError(code) }]);
    await expect(asignarRepartidorExterno(asignar("23505"), IDS, { nombre: "X", telefono: "9990000000" })).rejects.toBeInstanceOf(RepartoYaAsignadoError);
    await expect(asignarRepartidorExterno(asignar("42501"), IDS, { repartidorExternoId: IDS.orderId })).rejects.toBeInstanceOf(RepartoSinAccesoError);
    const guardar = new AbortAwareFakeSession([{ match: /reparto_guardar_repartidor_externo/, respond: () => pgError("23505") }]);
    await expect(guardarRepartidorExterno(guardar, IDS.organizationId, { id: null, nombre: "X", telefono: "9990000000", proveedor: null, activo: true })).rejects.toBeInstanceOf(RepartoParametrosError);
  });
});
