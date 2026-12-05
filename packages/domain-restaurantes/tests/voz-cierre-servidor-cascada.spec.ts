// Cierre del pedido por el servidor, de punta a punta SIN red: ControladorLlamada real + cascada v2 real (LLM guionado, STT/TTS falsos) + registro unico de tools sobre el
// mundo sembrado de Los Taquitos de PM (maquina cotizado -> confirmado -> creado real). Comprueba que las piezas encajan: el resumen que arma el servidor abre la compuerta
// «total oido» de la llamada, el «si» crea UN pedido con lo cotizado sin ninguna peticion al modelo y, sin datos completos, el pedido NO se crea por esa via.
import { describe, expect, it } from "vitest";
import { crearProveedorCascadaV2 } from "@atiende/voice-core";
import type { PeticionLlmVoz, PuertoLlmVoz, PuertoSttVoz, PuertoTtsVoz, RespuestaLlmVoz } from "@atiende/voice-core";
import { correrGuion } from "../src/voz/simulador/correr-guion.ts";
import { BRANCH_SLUG_PRINCIPAL } from "../src/voz/simulador/mundo-voz.ts";
import type { GuionLlamada } from "../src/voz/simulador/tipos.ts";

const SUC = BRANCH_SLUG_PRINCIPAL;
const REGLA = { confirmar: "confirmar_resumen", crear: "crear_pedido", cotizar: "cotizar_pedido", escalar: "escalar_a_humano" };

const ultimoDelCliente = (p: PeticionLlmVoz): string => String([...p.mensajes].reverse().find((m) => m.role === "user")?.content ?? "");
/** Mensajes desde el ultimo del cliente: lo que el modelo ya hizo en ESTE turno. */
const delTurno = (p: PeticionLlmVoz) => p.mensajes.slice(p.mensajes.map((m) => m.role).lastIndexOf("user") + 1);
const resultadosTool = (p: PeticionLlmVoz): Record<string, unknown>[] => delTurno(p).filter((m) => m.role === "tool").map((m) => JSON.parse(String(m.content)) as Record<string, unknown>);

/** Modelo guionado: busca el producto, cotiza con lo que encontro y, si el servidor NO leyo el resumen, lo lee el. Tras un «si» que le llegue, confirma y crea como siempre. */
function modelo(datosCotizar: Record<string, unknown>) {
  const peticiones: { cliente: string; herramientas: string[]; texto: string }[] = [];
  const responder = (p: PeticionLlmVoz): Omit<RespuestaLlmVoz, "costoMicroUsd"> => {
    const cliente = ultimoDelCliente(p);
    const hechos = resultadosTool(p);
    if (/^\(|^\[/.test(cliente)) return { texto: "Taquitos de PM, buenas tardes. ¿Qué le preparo?", toolCalls: [] };
    if (/bistec/i.test(cliente)) {
      if (hechos.length === 0) return { texto: "", toolCalls: [{ id: "b", nombre: "buscar_producto", argsJson: JSON.stringify({ query: "bistec", branch_slug: SUC }) }] };
      if (hechos.length === 1) {
        const lista = (Array.isArray(hechos[0]) ? hechos[0] : ((hechos[0] as { productos?: unknown[] }).productos ?? [])) as { id: string; name: string }[];
        const prod = lista.find((x) => /bistec/i.test(x.name))!;
        return { texto: "", toolCalls: [{ id: "q", nombre: "cotizar_pedido", argsJson: JSON.stringify({ branch_slug: SUC, canal: "recoger", items: [{ product_id: prod.id, product_name: prod.name, requested_quantity: 6, tortilla: "maiz" }], ...datosCotizar }) }] };
      }
      return { texto: "Son trescientos veintiocho pesos. ¿Es correcto?", toolCalls: [] };
    }
    if (/^s[ií]$/i.test(cliente.trim())) return { texto: "¿A nombre de quién registro su pedido?", toolCalls: [] };
    return { texto: "Con gusto.", toolCalls: [] };
  };
  const llm: PuertoLlmVoz = {
    completar: async (p) => {
      const r = responder(p);
      peticiones.push({ cliente: ultimoDelCliente(p), herramientas: r.toolCalls.map((t) => t.nombre), texto: r.texto });
      if (r.texto) p.onTextDelta?.(r.texto);
      return { ...r, costoMicroUsd: 0 };
    },
  };
  return { llm, peticiones };
}

async function llamar(datosCotizar: Record<string, unknown>, turnos: readonly string[], cierreServidor = true) {
  const { llm, peticiones } = modelo(datosCotizar);
  const dicho: string[] = [];
  const stt: PuertoSttVoz = { abrir: async () => ({ enviarAudio: () => undefined, cerrar: async () => undefined }) };
  const tts: PuertoTtsVoz = {
    abrir: async () => ({
      async *sintetizar(texto: string) {
        dicho.push(texto);
        yield new Uint8Array([1, 0, 1, 0]);
      },
      cerrar: async () => undefined,
    }),
  };
  const eventosV2: string[] = [];
  const proveedor = crearProveedorCascadaV2({ deepgramApiKey: null, llm, stt, tts, confirmacionAntesDeCrear: REGLA, cierreServidor, herramientasEnParalelo: new Set(["buscar_producto"]), log: (x) => void eventosV2.push(x.evento) });
  const guion: GuionLlamada = {
    id: "cierre-servidor",
    titulo: "cierre del pedido por el servidor",
    rasgos: ["cierre"],
    turnos: [...turnos.map((cliente) => ({ kind: "voz" as const, cliente, agente: [] })), { kind: "cuelga" as const }],
    esperado: { resultado: "pedido_creado", sinPedido: false },
  } as unknown as GuionLlamada;
  const l = await correrGuion(guion, { proveedor: () => proveedor });
  return { l, peticiones, dicho: dicho.join(" "), pedidos: await l.mundo.pedidos(), eventos: eventosV2 };
}

const PEDIDO = "Seis de bistec de maíz para recoger, pago en efectivo";

describe("cascada v2 + servidor real: resumen leido por el servidor y cierre tras el «si»", () => {
  it("cotizacion completa (nombre y pago): el servidor lee el resumen (2 peticiones al modelo: buscar y cotizar) y el «si» crea UN pedido sin ninguna peticion mas", async () => {
    const t = await llamar({ payment_method: "efectivo", customer_name: "Cliente QA" }, [PEDIDO, "sí"]);
    const delPedido = t.peticiones.filter((p) => /bistec/i.test(p.cliente));
    expect(delPedido.map((p) => p.herramientas)).toEqual([["buscar_producto"], ["cotizar_pedido"]]);
    expect(t.peticiones.filter((p) => /^s[ií]/i.test(p.cliente))).toEqual([]);
    expect(t.dicho).toContain("El total es de 328 pesos.");
    expect(t.dicho).toMatch(/A nombre de Cliente QA\./);
    expect(t.dicho).toMatch(/qued[oó] registrado/);
    expect(t.pedidos).toHaveLength(1);
    expect(t.pedidos[0]).toMatchObject({ total: 328, customerName: "Cliente QA", paymentMethod: "efectivo", source: "voice" });
    expect(t.l.resultado).toBe("pedido_creado");
    expect(t.l.tools.map((x) => x.nombre)).toEqual(["buscar_producto", "cotizar_pedido", "confirmar_resumen", "crear_pedido"]);
    expect(t.eventos).toEqual(expect.arrayContaining(["v2_resumen_servidor", "v2_cierre_servidor"]));
  });

  it("falta el nombre: el servidor lee el resumen, pero el «si» NO crea nada por su cuenta; el modelo sigue (pide el nombre)", async () => {
    const t = await llamar({ payment_method: "efectivo" }, [PEDIDO, "sí"]);
    expect(t.dicho).toContain("El total es de 328 pesos.");
    expect(t.pedidos).toHaveLength(0);
    expect(t.l.tools.map((x) => x.nombre)).toEqual(["buscar_producto", "cotizar_pedido"]);
    expect(t.dicho).toContain("¿A nombre de quién registro su pedido?");
    expect(t.dicho).not.toMatch(/qued[oó] registrado/);
  });

  it("sin forma de pago: no hay resumen del servidor; el modelo habla como siempre (3 peticiones)", async () => {
    const t = await llamar({ customer_name: "Cliente QA" }, [PEDIDO]);
    expect(t.peticiones.filter((p) => /bistec/i.test(p.cliente))).toHaveLength(3);
    expect(t.dicho).not.toContain("Le confirmo su pedido");
    expect(t.pedidos).toHaveLength(0);
  });

  it("bandera apagada: el modelo lee el resumen (3 peticiones) y el «si» le llega a el", async () => {
    const t = await llamar({ payment_method: "efectivo", customer_name: "Cliente QA" }, [PEDIDO, "sí"], false);
    expect(t.peticiones.filter((p) => /bistec/i.test(p.cliente))).toHaveLength(3);
    expect(t.peticiones.filter((p) => /^s[ií]/i.test(p.cliente))).toHaveLength(1);
    expect(t.dicho).not.toContain("Le confirmo su pedido");
    expect(t.pedidos).toHaveLength(0);
  });
});
