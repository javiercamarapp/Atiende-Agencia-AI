// El turno de WhatsApp por tramos contra Postgres REAL: mientras el modelo piensa no hay ninguna conexion ni transaccion tomada, y aun asi una conversacion tiene un solo turno a la
// vez, nada se duplica y nada se pierde. Motor, repositorio, manejador del agente, funciones SQL y RLS de produccion; solo el modelo es simulado.
//
// Se omite sin `VERIFY_PGURL`. Lo corre `scripts/verify-restaurantes-whatsapp-turno-por-tramos/run.sh` (Postgres efimero con TODAS las migraciones), una vez con la 217 y otra sin ella.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cotizarEnvio, PostgresRestaurantesRepository } from "@atiende/domain-restaurantes";
import { conConsultasExternas, conSesionPorTramos } from "@atiende/db";
import { abrirBanco, dormir, gatewayDe, huella, medirRetencion, sembrarNegocio, type Banco, type Modelo, type Negocio } from "./support/whatsapp-pg-real.ts";
import { turnoVoz } from "@atiende/domain-restaurantes/voz-turno";
import { buildRealRestaurantesTurnHandler, buildRestaurantesTurnHandlerForSession, soltarAntesDelModelo } from "../src/production/deps.ts";
import { buildVozTurnoPuertos } from "../src/production/voz-turno-deps.ts";
import { dispatchWhatsAppVertical } from "../src/routes/internal/whatsapp-dispatch.ts";
import { WhatsAppOutboundDispatcher } from "@atiende/whatsapp-gateway";

const PGURL = process.env.VERIFY_PGURL;
const SIN_217 = process.env.VERIFY_SIN_217 === "1";
const INTERNO = { "x-atiende-internal-secret": "test-internal-secret" };

/** Ultimo mensaje del cliente que ve el modelo. */
const ultimo = (p: Parameters<Modelo>[0]): string => String([...p.request.messages].reverse().find((m) => m.role === "user")?.content ?? "");

describe.skipIf(!PGURL)(`turno de WhatsApp por tramos contra Postgres real${SIN_217 ? " (base sin la 217)" : ""}`, () => {
  let b: Banco;
  let modelo: Modelo;
  let n: Negocio;
  let telefono: string;
  let serie = 0;

  beforeAll(async () => {
    b = await abrirBanco(PGURL!, (p) => modelo(p));
  });
  afterAll(() => b.cerrar());
  beforeEach(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    serie += 1;
    // Lo que dejo pendiente otra prueba (u otra corrida sobre la misma base) no es de esta: el barredor cubre a todas las organizaciones.
    await b.admin.query("update restaurantes.whatsapp_inbound_events set status = 'processed' where status <> 'processed'");
    n = await sembrarNegocio(b.admin, `Negocio ${serie}`);
    telefono = `5219995${String(100_000 + serie)}`;
    modelo = async (p) => ({ text: `Recibí: ${ultimo(p)}` });
  });

  const evento = async (id: string) => (await b.admin.query("select status, attempts, last_error_class from restaurantes.whatsapp_inbound_events where message_id = $1", [id])).rows[0];
  const arrendamientos = async (negocio = n) => Number((await b.admin.query("select count(*) from restaurantes.whatsapp_conversation_leases where organization_id = $1", [negocio.organizationId])).rows[0].count);
  const pedidos = async (negocio = n) => (await b.admin.query("select id, property_id, total from restaurantes.orders where organization_id = $1", [negocio.organizationId])).rows;
  /** Simula que paso el tiempo: el arrendamiento vencio y el mensaje lleva mas de lo que vive la funcion. */
  const vencer = async (id: string) => {
    await b.admin.query("update restaurantes.whatsapp_conversation_leases set locked_until = now() - interval '1 second' where organization_id = $1", [n.organizationId]);
    await b.admin.query("update restaurantes.whatsapp_inbound_events set claimed_at = now() - interval '2 minutes' where message_id = $1", [id]);
  };
  /** Mientras corre `fn`, escribir en esa tabla falla para este negocio (un error real de Postgres dentro de la transaccion). */
  const conFallaAlEscribir = async (tabla: string, cuando: string, fn: () => Promise<void>) => {
    await b.admin.query(`create or replace function public.falla_de_prueba() returns trigger language plpgsql as $f$ begin if new.organization_id = '${n.organizationId}' and ${cuando} then raise exception 'falla de prueba'; end if; return new; end $f$`);
    await b.admin.query(`create trigger falla_de_prueba before insert or update on restaurantes.${tabla} for each row execute function public.falla_de_prueba()`);
    try {
      await fn();
    } finally {
      await b.admin.query(`drop trigger falla_de_prueba on restaurantes.${tabla}`);
    }
  };
  const barrer = () => b.app.request("/internal/restaurantes/whatsapp/turnos-huerfanos", { headers: INTERNO });

  it("30 clientes a la vez con 5 conexiones y un modelo de 2 s: todos reciben respuesta y ninguna conexion espera al modelo", async () => {
    modelo = async (p) => (await dormir(2_000), { text: `Recibí: ${ultimo(p)}` });
    const negocios: Negocio[] = [];
    for (let i = 0; i < 10; i += 1) negocios.push(await sembrarNegocio(b.admin, `Rafaga ${i}`));
    const inicio = Date.now();
    const { resultado, retencion } = await medirRetencion(PGURL!, 500, () => Promise.all(Array.from({ length: 30 }, async (_, i) => (await b.mandar(negocios[i % 10]!, `5219991${String(200_000 + i)}`, `Hola ${i}`)).status)));
    const ms = Date.now() - inicio;
    console.log("MEDICION", JSON.stringify({ respuestas200: resultado.filter((s) => s === 200).length, otras: resultado.filter((s) => s !== 200).length, ms, ...retencion }));
    expect(resultado).toEqual(Array(30).fill(200));
    expect(retencion.muestras).toBeGreaterThan(20);
    expect(retencion.peor).toBe(0);
    // En serie por conexion habrian sido al menos 30 x 2 s / 5.
    expect(ms).toBeLessThan(10_000);
    for (const [i, negocio] of negocios.entries()) {
      const salidas = await b.salidas(negocio);
      expect(salidas).toHaveLength(3);
      // Cada quien lo suyo: la respuesta de un cliente nunca sale para otro ni desde otro negocio.
      for (const s of salidas) expect(s.body).toContain(`Recibí: Hola ${Number(s.to.slice(-6)) - 200_000}`);
      expect(salidas.every((s) => (Number(s.to.slice(-6)) - 200_000) % 10 === i)).toBe(true);
    }
  }, 60_000);

  it("una rafaga del mismo cliente: un turno a la vez, en orden, y nadie se queda sin respuesta", async () => {
    let enCurso = 0;
    let maximo = 0;
    const vistos: string[] = [];
    modelo = async (p) => {
      enCurso += 1;
      maximo = Math.max(maximo, enCurso);
      vistos.push(p.request.messages.filter((m) => m.role === "user").map((m) => String(m.content)).join("|"));
      await dormir(400);
      enCurso -= 1;
      return { text: `Recibí: ${ultimo(p)}` };
    };
    const envios = [];
    for (let i = 1; i <= 4; i += 1) {
      envios.push(b.mandar(n, telefono, `mensaje ${i}`));
      await dormir(120);
    }
    expect((await Promise.all(envios)).map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(maximo).toBe(1);
    const hilo = await b.mensajes(n, telefono);
    expect(hilo.filter((m) => m.role === "user").map((m) => m.content)).toEqual(["mensaje 1", "mensaje 2", "mensaje 3", "mensaje 4"]);
    // El primero se contesto solo; lo que llego mientras tanto, junto y en orden.
    expect(vistos[0]).toBe("mensaje 1");
    expect(vistos.at(-1)).toContain("mensaje 4");
    expect(await b.salidas(n)).toHaveLength(vistos.length);
    expect(await arrendamientos()).toBe(0);
  }, 30_000);

  it("la misma entrega repetida, a la vez o despues, no repite el mensaje ni la respuesta", async () => {
    let turnos = 0;
    modelo = async () => ((turnos += 1), await dormir(300), { text: "una sola vez" });
    const id = `wamid.${randomUUID()}`;
    const res = await Promise.all(Array.from({ length: 5 }, () => b.mandar(n, telefono, "Hola", id)));
    expect(res.map((r) => r.status)).toEqual(Array(5).fill(200));
    expect((await b.mandar(n, telefono, "Hola", id)).status).toBe(200);
    expect(turnos).toBe(1);
    expect((await b.mensajes(n, telefono)).map((m) => m.role)).toEqual(["user", "assistant"]);
    expect((await b.salidas(n)).map((s) => s.dedupe_key)).toEqual([`inbound-reply:${id}`]);
  });

  it("si falla la base a mitad del turno, el mensaje se conserva una vez, la conversacion queda libre y el reintento lo contesta", async () => {
    const id = `wamid.${randomUUID()}`;
    const real = b.deps.turnHandler.handleInboundMessage;
    const falla = vi.spyOn(b.deps.turnHandler, "handleInboundMessage").mockImplementationOnce(async () => Promise.reject(new Error("se corto")));
    expect((await b.mandar(n, telefono, "Quiero dos", id)).status).toBe(500);
    expect(await evento(id)).toMatchObject({ status: "failed" });
    expect(await arrendamientos()).toBe(0);
    expect((await b.mensajes(n, telefono)).map((m) => m.content)).toEqual(["Quiero dos"]);
    falla.mockImplementation(real);
    expect((await b.mandar(n, telefono, "Quiero dos", id)).status).toBe(200);
    falla.mockRestore();
    expect((await b.mensajes(n, telefono)).map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(await b.salidas(n)).toHaveLength(1);
    expect(await evento(id)).toMatchObject({ status: "processed" });
  });

  it("si el proveedor del modelo cae, el cliente recibe el aviso y la conversacion no se traba", async () => {
    modelo = async () => Promise.reject(new Error("proveedor caido"));
    const id = `wamid.${randomUUID()}`;
    expect((await b.mandar(n, telefono, "Hola", id)).status).toBe(200);
    expect((await b.salidas(n)).map((s) => s.body).join()).toMatch(/problema técnico/i);
    expect(await arrendamientos()).toBe(0);
  });

  it("si el proceso muere con el modelo pensando, el arrendamiento vence y el barredor contesta una sola vez; el turno viejo, si despierta, no escribe nada", async () => {
    let soltar!: () => void;
    const colgado = new Promise<void>((r) => (soltar = r));
    let turnos = 0;
    modelo = async () => {
      turnos += 1;
      if (turnos === 1) await colgado;
      return { text: `respuesta ${turnos === 1 ? "vieja" : "nueva"}` };
    };
    const id = `wamid.${randomUUID()}`;
    const vieja = b.mandar(n, telefono, "¿Siguen abiertos?", id);
    await vi.waitFor(() => expect(turnos).toBe(1), { timeout: 10_000 });
    // Antes de vencer nadie lo toma: ni otra entrega del mismo mensaje ni el barredor.
    expect((await b.mandar(n, telefono, "¿Siguen abiertos?", id)).status).toBe(200);
    expect(turnos).toBe(1);

    await vencer(id);
    const barrido = await barrer();
    expect(barrido.status).toBe(200);
    expect(await barrido.json()).toMatchObject({ retomados: 1, fallidos: 0 });
    expect((await b.salidas(n)).map((s) => s.body).join()).toContain("respuesta nueva");

    soltar();
    await vieja;
    if (SIN_217) {
      // Sin la funcion que comprueba al dueno la unica pista es el tiempo transcurrido, y aqui se adelanto a mano en la base: la llave de la respuesta evita que salga dos veces.
      expect(await b.salidas(n)).toHaveLength(1);
      return;
    }
    expect((await b.mensajes(n, telefono)).filter((m) => m.role === "assistant").map((m) => m.content).join()).not.toContain("respuesta vieja");
    expect(await b.salidas(n)).toHaveLength(1);
    expect(await evento(id)).toMatchObject({ status: "processed" });
  }, 30_000);

  it("lo que se absorbio en un turno que murio tambien se contesta: el barredor responde todo lo pendiente junto", async () => {
    let soltar!: () => void;
    const colgado = new Promise<void>((r) => (soltar = r));
    let turnos = 0;
    modelo = async (p) => {
      turnos += 1;
      if (turnos === 1) await colgado;
      return { text: `Recibí: ${p.request.messages.filter((m) => m.role === "user").map((m) => String(m.content)).join(" / ")}` };
    };
    const id = `wamid.${randomUUID()}`;
    const vieja = b.mandar(n, telefono, "uno", id);
    await vi.waitFor(() => expect(turnos).toBe(1), { timeout: 10_000 });
    expect((await b.mandar(n, telefono, "dos")).status).toBe(200); // absorbido por el turno que murio
    await vencer(id);
    expect((await barrer()).status).toBe(200);
    expect(turnos).toBe(2);
    expect((await b.salidas(n)).map((s) => s.body).join()).toContain("uno / dos");
    soltar();
    await vieja;
    if (!SIN_217) expect(await b.salidas(n)).toHaveLength(1);
  }, 30_000);

  it.skipIf(SIN_217)("un turno atrasado que perdio la conversacion no ejecuta herramientas: no crea el pedido", async () => {
    const pasos = guionDePedido(n);
    modelo = pasos.modelo;
    await b.mandar(n, telefono, "Quiero 2 hamburguesas para recoger, efectivo, soy Ana");
    let soltar!: () => void;
    const colgado = new Promise<void>((r) => (soltar = r));
    let pensando = false;
    modelo = async (p) => ((pensando = true), await colgado, pasos.modelo(p));
    const vieja = b.mandar(n, telefono, "Sí, confirmo");
    await vi.waitFor(() => expect(pensando).toBe(true), { timeout: 10_000 });
    // Otro proceso tomo la conversacion.
    await b.admin.query("update restaurantes.whatsapp_conversation_leases set owner_message_id = 'otro' where organization_id = $1", [n.organizationId]);
    soltar();
    await vieja;
    expect(await pedidos()).toHaveLength(0);
    expect(await b.salidas(n)).toHaveLength(1); // solo la del primer mensaje
  }, 30_000);

  it("el pedido se crea una sola vez, con su comanda y su estado, y el mensaje repetido no lo duplica", async () => {
    modelo = guionDePedido(n).modelo;
    await b.mandar(n, telefono, "Quiero 2 hamburguesas para recoger, efectivo, soy Ana");
    const id = `wamid.${randomUUID()}`;
    const { retencion } = await medirRetencion(PGURL!, 300, () => b.mandar(n, telefono, "Sí, confirmo", id));
    expect(retencion.peor).toBe(0);
    expect(await pedidos()).toMatchObject([{ property_id: n.propertyId, total: "200.00" }]);
    // Murio despues de crear el pedido y antes de contestar: se borra la respuesta y se vuelve a entregar el mensaje.
    await b.admin.query("update restaurantes.whatsapp_conversations set messages = messages - (jsonb_array_length(messages) - 1) where organization_id = $1", [n.organizationId]);
    await b.admin.query("update restaurantes.whatsapp_inbound_events set status = 'failed' where message_id = $1", [id]);
    modelo = guionDePedido(n).modelo;
    await b.mandar(n, telefono, "Sí, confirmo", id);
    expect(await pedidos()).toHaveLength(1);
    expect((await b.salidas(n)).filter((s) => s.dedupe_key === `inbound-reply:${id}`)).toHaveLength(1);
  }, 30_000);

  it("cada herramienta es atomica en su propio tramo: si falla despues de insertar el pedido (pago por transferencia) no queda nada a medias, y el turno sigue", async () => {
    await b.admin.query("insert into restaurantes.whatsapp_agent_config (organization_id, perfil) values ($1, 'generico')", [n.organizationId]);
    modelo = guionDePedido(n, "transferencia").modelo;
    await b.mandar(n, telefono, "Quiero 2 hamburguesas para recoger, por transferencia, soy Ana");
    await conFallaAlEscribir("order_flow_state", "new.state = 'creado'", async () => {
      expect((await b.mandar(n, telefono, "Sí, confirmo")).status).toBe(200);
    });
    expect(await pedidos()).toHaveLength(0);
    expect(Number((await b.admin.query("select count(*) from restaurantes.customers where organization_id = $1", [n.organizationId])).rows[0].count)).toBe(0);
    // Sin la falla, la siguiente confirmacion lo registra completo.
    modelo = guionDePedido(n, "transferencia").modelo;
    await b.mandar(n, telefono, "Sí, confirmo otra vez");
    expect((await b.admin.query("select payment_method, status from restaurantes.orders where organization_id = $1", [n.organizationId])).rows).toEqual([{ payment_method: "transferencia", status: "pending" }]);
  }, 30_000);

  it("la respuesta, la toma de una persona y el envio se guardan juntos o no se guardan", async () => {
    const tomas = async () => Number((await b.admin.query("select count(*) from restaurantes.conversation_handoff where organization_id = $1", [n.organizationId])).rows[0].count);
    modelo = async () => ({ text: "no se usa" });
    const id = `wamid.${randomUUID()}`;
    await conFallaAlEscribir("messaging_outbox", "true", async () => {
      expect((await b.mandar(n, telefono, "Quiero hablar con una persona por favor, es una queja: me llegó frío", id)).status).toBe(500);
    });
    expect((await b.mensajes(n, telefono)).map((m) => m.role)).toEqual(["user"]);
    expect(await tomas()).toBe(0);
    expect(await arrendamientos()).toBe(0);
    expect((await b.mandar(n, telefono, "Quiero hablar con una persona por favor, es una queja: me llegó frío", id)).status).toBe(200);
    expect((await b.mensajes(n, telefono)).map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(await tomas()).toBe(1);
    expect((await b.salidas(n)).filter((s) => s.dedupe_key.startsWith("inbound-reply:"))).toHaveLength(1);
  }, 30_000);

  it("una persona que toma la conversacion mientras el modelo piensa manda sobre la respuesta del agente", async () => {
    await b.mandar(n, telefono, "Hola");
    let soltar!: () => void;
    const colgado = new Promise<void>((r) => (soltar = r));
    let pensando = false;
    modelo = async () => ((pensando = true), await colgado, { text: "respuesta del agente" });
    const enCurso = b.mandar(n, telefono, "¿Me ayudan?");
    await vi.waitFor(() => expect(pensando).toBe(true), { timeout: 10_000 });
    await b.engine.withAppSession({ userId: null }, (db) => b.deps.handoffGate!(db).solicitarHumano({ organizationId: n.organizationId, propertyId: n.propertyId, phone: `+${telefono}`, motivo: "cliente_lo_pide" }));
    await b.admin.query("update restaurantes.conversation_handoff set estado = 'tomada', tomada_at = now(), tomada_por_app = true where organization_id = $1", [n.organizationId]);
    soltar();
    expect((await enCurso).status).toBe(200);
    expect((await b.salidas(n)).map((s) => s.body).join()).not.toContain("respuesta del agente");
    expect((await b.mensajes(n, telefono)).at(-1)).toMatchObject({ role: "user", content: "¿Me ayudan?" });
    expect(await arrendamientos()).toBe(0);
  }, 30_000);

  it("el mismo telefono en dos negocios a la vez: cada turno solo ve y escribe lo de su organizacion", async () => {
    const otro = await sembrarNegocio(b.admin, "Otro negocio");
    const vistos = new Map<string, string>();
    modelo = async (p) => {
      vistos.set(p.tenantId, p.request.messages.map((m) => String(m.content)).join("|"));
      await dormir(200);
      return { text: `Recibí: ${ultimo(p)}` };
    };
    for (let i = 0; i < 3; i += 1) await Promise.all([b.mandar(n, telefono, `A${i}`), b.mandar(otro, telefono, `B${i}`)]);
    expect(vistos.get(n.organizationId)).not.toMatch(/B\d/);
    expect(vistos.get(otro.organizationId)).not.toMatch(/A\d/);
    expect((await b.salidas(n)).every((s) => /A\d/.test(s.body) && !/B\d/.test(s.body))).toBe(true);
    expect((await b.salidas(otro)).every((s) => /B\d/.test(s.body) && !/A\d/.test(s.body))).toBe(true);
  }, 30_000);

  it("una nota de voz se descarga y se transcribe sin conexion tomada, y una entrega repetida no la guarda dos veces", async () => {
    const lento = { descargar: async () => (await dormir(600), { bytes: new Uint8Array(10), mimeType: "audio/ogg", durationSeconds: 3 }), transcribir: async () => (await dormir(600), { texto: "quiero una hamburguesa" }) };
    const banco = await abrirBanco(PGURL!, (p) => modelo(p), { deps: { notasDeVoz: lento } });
    const id = `wamid.${randomUUID()}`;
    const { resultado, retencion } = await medirRetencion(PGURL!, 300, () => Promise.all([banco.mandar(n, telefono, { audio: "m1" }, id), banco.mandar(n, telefono, { audio: "m1" }, id)]));
    await banco.cerrar();
    expect(resultado.map((r) => r.status)).toEqual([200, 200]);
    expect(retencion.peor).toBe(0);
    expect((await b.mensajes(n, telefono)).filter((m) => m.role === "user").map((m) => m.content)).toEqual(["[Nota de voz transcrita] quiero una hamburguesa"]);
    expect(await b.salidas(n)).toHaveLength(1);
  }, 30_000);

  it("el turno de voz tampoco retiene la conexion, y una llamada que ya avanzo no recibe un pedido tarde", async () => {
    const voz = buildVozTurnoPuertos(b.engine, gatewayDe((p) => modelo(p)), buildRestaurantesTurnHandlerForSession, soltarAntesDelModelo, {});
    const llamada = { organizationId: n.organizationId, propertyId: n.propertyId };
    const callId = `llamada-${randomUUID()}`;
    const decir = (seq: number, texto: string) => turnoVoz({ call_id: callId, telefono: telefono.slice(-10), texto, seq }, { ...llamada, enTransaccion: (fn) => voz.enTransaccion(llamada, fn) });
    await decir(0, "");
    modelo = guionDePedido(n).modelo;
    const { resultado, retencion } = await medirRetencion(PGURL!, 200, () => decir(1, "Quiero 2 hamburguesas para recoger, efectivo, soy Ana"));
    expect(resultado.texto).toContain("hamburguesas para recoger");
    expect(retencion.peor).toBe(0);

    const pasos = guionDePedido(n);
    let soltar!: () => void;
    const colgado = new Promise<void>((r) => (soltar = r));
    let pensando = false;
    modelo = async (p) => ((pensando = true), await colgado, pasos.modelo(p));
    const vieja = decir(2, "Sí, confirmo").then(() => "contestó", (e: Error) => e.message);
    await vi.waitFor(() => expect(pensando).toBe(true), { timeout: 10_000 });
    await b.admin.query("update restaurantes.voz_turno_hilo set version = version + 1 where organization_id = $1 and call_id = $2", [n.organizationId, callId]);
    soltar();
    expect(await vieja).toMatch(/se adelantó/);
    expect(await pedidos()).toHaveLength(0);
  }, 30_000);

  it("el envio a Meta tampoco retiene la conexion, y cada mensaje sale una vez", async () => {
    await b.mandar(n, telefono, "Hola");
    let enviados = 0;
    const graphClient = { sendMessage: async () => ((enviados += 1), await dormir(700), { providerMessageId: `wamid.salida.${randomUUID()}` }) };
    // Lo demas que haya en la cola es de las otras pruebas: aqui solo importa lo de este negocio.
    await b.admin.query("delete from restaurantes.messaging_outbox where organization_id <> $1", [n.organizationId]);
    const deps = { ...b.deps, whatsAppDispatcher: new WhatsAppOutboundDispatcher({ graphClient: graphClient as never }) };
    const { retencion } = await medirRetencion(PGURL!, 300, () => dispatchWhatsAppVertical(deps, "restaurantes", 5));
    await dispatchWhatsAppVertical(deps, "restaurantes", 5);
    expect(retencion.peor).toBe(0);
    expect(enviados).toBe(1);
    expect((await b.admin.query("select status from restaurantes.messaging_outbox where organization_id = $1", [n.organizationId])).rows).toEqual([{ status: "sent" }]);
  }, 30_000);

  it("medir la ruta a la mitad de una herramienta: se revierte, mide sin conexion y se repite; lo escrito queda una vez", async () => {
    await b.admin.query("update restaurantes.branch_detail set envio_base = 30, envio_km_incluidos = 3, envio_precio_km_adicional = 10 where property_id = $1", [n.propertyId]);
    let mediciones = 0;
    const medirRutaKm = async () => ((mediciones += 1), await dormir(700), 5);
    const { resultado, retencion } = await medirRetencion(PGURL!, 300, () =>
      conSesionPorTramos(b.engine, { userId: null }, ({ db }) => {
        const repo = new PostgresRestaurantesRepository(db, { medirRutaKm });
        return conConsultasExternas(
          (comprobar) =>
            repo.runWithRowSavepoint(async () => {
              await repo.whatsappAppendTurn(n.organizationId, "+5219990001111", [{ role: "user", content: "una vez" }], null, null, null);
              const branch = (await repo.findBranchById(n.organizationId, n.propertyId))!;
              const e = await cotizarEnvio(repo, { organizationId: n.organizationId, branch, canal: "domicilio", ubicacion: { lat: 21.03, lng: -89.63 } });
              comprobar();
              return e;
            }),
          () => repo.soltarConexion(),
        );
      }),
    );
    expect(resultado).toMatchObject({ estado: "cobrado", fuenteDistancia: "ruta_google" });
    expect(mediciones).toBe(1);
    expect(retencion.peor).toBe(0);
    expect(await b.mensajes(n, "5219990001111")).toHaveLength(1);
  }, 30_000);

  it("el arrendamiento lo guarda la base con el telefono como hash y un dueno por ejecucion", async () => {
    const duenos = new Set<string>();
    modelo = async () => {
      const { rows } = await b.admin.query("select owner_message_id, phone_hash from restaurantes.whatsapp_conversation_leases where organization_id = $1", [n.organizationId]);
      expect(rows).toHaveLength(1);
      expect(rows[0].phone_hash).toBe(huella(`+${telefono}`));
      duenos.add(rows[0].owner_message_id);
      return { text: "ok" };
    };
    await b.mandar(n, telefono, "uno");
    await b.mandar(n, telefono, "dos");
    expect(duenos.size).toBe(2);
  });

  it("la prueba del panel sigue sin arrendamiento y sin escribir", async () => {
    const handler = buildRealRestaurantesTurnHandler(b.engine, gatewayDe(async () => ({ text: "hola" })));
    const r = await handler.handleInboundMessage({ organizationId: n.organizationId, phone: "+5210000000000", messages: [{ role: "user", content: "hola" }], customer: { isNew: true }, propertyId: n.propertyId, modo: "preview" });
    expect(r.reply).toContain("hola");
    expect(await arrendamientos()).toBe(0);
  });
});

/** Cotiza en el primer mensaje; en el segundo confirma y crea, y al final contesta. */
function guionDePedido(n: Negocio, pago: "efectivo" | "transferencia" = "efectivo"): { readonly modelo: Modelo } {
  const items = [{ product_id: n.productoId, product_name: "Hamburguesa", requested_quantity: 2 }];
  const datos = { branch_slug: n.slugSucursal, items, canal: "recoger", payment_method: pago, customer_name: "Ana" };
  let llamada = 0;
  const herramienta = (name: string, input: Record<string, unknown>) => ({ toolCalls: [{ id: `t${(llamada += 1)}`, name, argumentsJson: JSON.stringify(input) }] });
  return {
    modelo: async (p) => {
      await dormir(350);
      const conf = ultimo(p).startsWith("Sí");
      const hechas = p.request.messages.flatMap((m) => ((m as { toolCalls?: { name: string }[] }).toolCalls ?? []).map((t) => t.name));
      if (!conf) return hechas.includes("cotizar_pedido") ? { text: `Son 2 hamburguesas para recoger, total $200, pago ${pago}. ¿Confirma?` } : herramienta("cotizar_pedido", datos);
      if (!hechas.includes("confirmar_resumen")) return herramienta("confirmar_resumen", {});
      if (!hechas.includes("crear_pedido")) return herramienta("crear_pedido", datos);
      return { text: "Listo, su pedido quedó registrado." };
    },
  };
}
