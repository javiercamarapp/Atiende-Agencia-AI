// Cerebro v2: crear_pedido exige que el CLIENTE haya dicho la forma de pago. La evidencia se leía con palabras exactas («efectivo», «tarjeta», «billete de»): un cliente que
// escribe con faltas («efectibo», «targeta», «en efe») o que contesta «¿con cuánto paga?» con «con uno de 600» / «con de 600 k me dan cambio» no dejaba evidencia, el pedido se
// rechazaba con «falta saber con cuánto va a pagar» y el agente repetía la pregunta sin salida aunque el cliente ya había contestado (medición C4: el pedido no se creó).
import { describe, expect, it } from "vitest";
import { datosDelMensaje, formaDePagoNombrada, normalizar } from "../src/agent-tools/cierre-maquina.ts";
import { invokeAgentTool } from "../src/agent-tools/registry.ts";
import { buildRestaurantFixture } from "./fixtures.ts";
import { usarRelojDeMediodia } from "./support/reloj-mediodia.ts";

usarRelojDeMediodia();

const PM = { perfil: "taqueria_pm" as const, agentName: "Lupita", businessName: "Los Taquitos de PM", toneStyle: "formal_directo" as const, deliveryTimeText: "de 40 a 50 minutos", escalationReasonsOff: [] };

async function mundo(pago: "efectivo" | "tarjeta" = "efectivo") {
  const f = buildRestaurantFixture();
  await f.repo.upsertWhatsAppAgentConfig(f.organizationId, null, PM);
  const base = { organizationId: f.organizationId, channel: "whatsapp" as const, phone: "9991234567", entryPropertyId: f.propertyId, cerebroV2: true };
  const pedido = { branch_slug: "fco-montejo", canal: "recoger", items: [{ product_id: f.products.cocaCola, product_name: "Coca-Cola", requested_quantity: 2 }], customer_name: "Lucero May", payment_method: pago };
  return { f, base, pedido };
}
const hilo = (...textos: string[]) => textos.map((content, i) => ({ role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant", content }));
const nombra = (texto: string) => formaDePagoNombrada(normalizar(texto));

describe("formaDePagoNombrada: la forma de pago escrita con faltas", () => {
  it("reconoce efectivo y tarjeta con una falta de ortografía o abreviados", () => {
    for (const t of ["efectivo", "efectibo pls", "en efetivo", "efektivo", "pago en efectvo", "en efe", "cash"]) expect(nombra(t), t).toBe("efectivo");
    for (const t of ["tarjeta", "con targeta", "tarjta porfa", "con tarjeeta", "terminal", "débito"]) expect(nombra(t), t).toBe("tarjeta");
  });
  it("no inventa una forma de pago con palabras parecidas ni cuando nombra las dos", () => {
    for (const t of ["un afectivo saludo", "sin defecto", "la carpeta", "es efe", "hola buenas tardes", "dos tacos de pastor", "tarea"]) expect(nombra(t), t).toBeUndefined();
    expect(nombra("efectibo o targeta?")).toBeUndefined();
  });
  it("datosDelMensaje toma la forma de pago aunque venga con faltas", () => {
    expect(datosDelMensaje("efectibo pls. y si, este numero esta bien").pago).toBe("efectivo");
    expect(datosDelMensaje("con targeta porfa").pago).toBe("tarjeta");
  });
});

describe("crear_pedido con cerebro v2: el cliente sí dijo cómo paga, con faltas", () => {
  it("«efectibo» contesta «¿efectivo o tarjeta?»: el pedido se crea", async () => {
    const m = await mundo();
    const conversacionReciente = hilo("ola kiero 2 cocas pa recoger, lucero may", "Total $90. ¿Pagará en efectivo o con tarjeta?", "efectibo", "Permítame repetirle su pedido: 2 Coca-Cola, total $90, pago en efectivo. ¿Es correcto?", "si ta bien");
    const r = await invokeAgentTool(m.f.repo, { ...m.base, conversacionReciente }, "crear_pedido", m.pedido);
    expect(r.orderId).toBeTruthy();
  });
  it("«efectibo» dicho sin que se lo pregunten también cuenta", async () => {
    const m = await mundo();
    const conversacionReciente = hilo("ola kiero 2 cocas pa recoger, lucero may, pago en efectibo", "Permítame repetirle su pedido: 2 Coca-Cola, total $90. ¿Es correcto?", "si");
    const r = await invokeAgentTool(m.f.repo, { ...m.base, conversacionReciente }, "crear_pedido", m.pedido);
    expect(r.orderId).toBeTruthy();
  });
  it("«targeta» también", async () => {
    const m = await mundo("tarjeta");
    const conversacionReciente = hilo("2 cocas pa recoger, lucero may, con targeta", "Permítame repetirle su pedido: 2 Coca-Cola, total $90. ¿Es correcto?", "si");
    const r = await invokeAgentTool(m.f.repo, { ...m.base, conversacionReciente }, "crear_pedido", m.pedido);
    expect(r.orderId).toBeTruthy();
  });
  it.each(["con uno de 200 pls", "con de 200 k me dan cambio", "traigo uno de 200", "de 200"])("el monto que contesta «¿con cuánto paga?» («%s») es evidencia de efectivo", async (respuesta) => {
    const m = await mundo();
    const conversacionReciente = hilo("2 cocas pa recoger, lucero may", "Total $90. ¿Con cuánto pagaría?", respuesta, "Permítame repetirle su pedido: 2 Coca-Cola, total $90, paga con $200. ¿Es correcto?", "si");
    const r = await invokeAgentTool(m.f.repo, { ...m.base, conversacionReciente }, "crear_pedido", m.pedido);
    expect(r.orderId).toBeTruthy();
  });
  it("una cifra que NO contesta una pregunta de pago sigue sin ser evidencia", async () => {
    const m = await mundo();
    const conversacionReciente = hilo("2 cocas pa recoger, lucero may", "¿En cuánto tiempo pasa por su pedido?", "en unos 20 minutos, de 200 metros estoy", "Permítame repetirle su pedido: 2 Coca-Cola, total $90. ¿Es correcto?", "si");
    await expect(invokeAgentTool(m.f.repo, { ...m.base, conversacionReciente }, "crear_pedido", m.pedido)).rejects.toThrow(/efectivo o con tarjeta/);
  });
  it("el cliente dijo «efectibo» y el modelo manda tarjeta: se rechaza", async () => {
    const m = await mundo("tarjeta");
    const conversacionReciente = hilo("2 cocas pa recoger, lucero may, en efectibo", "Total $90. ¿Es correcto?", "si");
    await expect(invokeAgentTool(m.f.repo, { ...m.base, conversacionReciente }, "crear_pedido", m.pedido)).rejects.toThrow(/efectivo o con tarjeta/);
  });
});
