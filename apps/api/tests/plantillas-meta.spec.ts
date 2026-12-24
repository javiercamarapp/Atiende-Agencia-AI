// Catalogo de plantillas de Meta: cada una cumple las reglas de Meta, el cuerpo de alta tiene la forma que espera la API y los archivos generados
// (JSON y hoja legible) estan al dia. Sin red ni credenciales.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pideUnaPersona } from "../../../packages/domain-restaurantes/src/whatsapp/guards.ts";
import { BOTON_BAJA, BOTON_PERSONA, PLANTILLAS_META, cuerpoCreacionMeta, vistaPrevia, type PlantillaTexto } from "../src/mensajeria/plantillas-meta.ts";
import { validarCatalogoMeta, validarPlantillaMeta } from "../src/mensajeria/reglas-plantillas-meta.ts";
import { CODIGO_TTL_SEGUNDOS } from "../src/login-telefono/codigo.ts";
import { esPalabraBaja } from "../src/supresion/index.ts";
import { generarJson, generarMarkdown, RUTA_JSON, RUTA_MARKDOWN } from "../../../scripts/plantillas-meta/generar.ts";

const deTexto = PLANTILLAS_META.filter((p): p is PlantillaTexto => p.categoria !== "AUTHENTICATION");

describe("catalogo de plantillas de Meta", () => {
  it.each(PLANTILLAS_META.map((p) => [p.nombre, p] as const))("%s cumple las reglas de Meta", (_n, p) => {
    expect(validarPlantillaMeta(p)).toEqual([]);
  });

  it("el conjunto no repite nombres, eventos ni textos", () => {
    expect(validarCatalogoMeta(PLANTILLAS_META)).toEqual([]);
  });

  it("el cuerpo no pasa de 1024 caracteres ni con los valores mas largos que recorta el codigo", () => {
    const maximo: Record<string, number> = { nombre: 80, sucursal: 80, productos: 400, promocion: 200, codigo: 40, tiempo: 120 };
    for (const p of deTexto) expect(p.cuerpo.length + p.variables.reduce((n, v) => n + (maximo[v.nombre] ?? 40), 0), p.nombre).toBeLessThanOrEqual(1024);
  });

  it("los botones hacen lo que dicen: la baja se detecta como baja y «hablar con una persona» pasa al equipo", () => {
    expect(esPalabraBaja(BOTON_BAJA)).toBe(true);
    expect(pideUnaPersona(BOTON_PERSONA)).toBe(true);
  });

  it("toda plantilla de marketing trae boton e instruccion de baja", () => {
    const marketing = deTexto.filter((p) => p.categoria === "MARKETING");
    expect(marketing.map((p) => p.nombre).sort()).toEqual(["compensacion_descuento", "reactivacion_promo"]);
    for (const p of marketing) {
      expect(p.botones).toContain(BOTON_BAJA);
      expect(p.pie).toMatch(/BAJA/);
    }
  });

  it("la vigencia del codigo de acceso es la misma que aplica el servidor", () => {
    const p = PLANTILLAS_META.find((x) => x.nombre === "codigo_acceso");
    expect(p?.categoria === "AUTHENTICATION" && p.vigenciaMinutos * 60).toBe(CODIGO_TTL_SEGUNDOS);
  });
});

describe("las reglas detectan una plantilla mala", () => {
  const buena = deTexto.find((p) => p.nombre === "pedido_confirmado")!;
  it.each<[string, Partial<PlantillaTexto>, RegExp]>([
    ["nombre con mayusculas", { nombre: "Pedido" }, /nombre/],
    ["encabezado largo", { encabezado: "x".repeat(61) }, /encabezado/],
    ["pie largo", { pie: "x".repeat(61) }, /pie/],
    ["cuerpo largo", { cuerpo: `${buena.cuerpo}${" palabra".repeat(130)}` }, /1024/],
    ["empieza con variable", { cuerpo: "{{1}}, su pedido en la sucursal {{2}} quedó registrado por un total de {{3}} pesos." }, /empieza o termina/],
    ["termina con variable y punto", { cuerpo: "Hola {{1}}, su pedido en la sucursal {{2}} quedó registrado por un total de {{3}}." }, /empieza o termina/],
    ["variables pegadas", { cuerpo: "Hola {{1}}{{2}}, su pedido quedó registrado en la sucursal por {{3}} pesos en total." }, /pegadas/],
    ["variables salteadas", { cuerpo: "Hola {{1}}, su pedido en la sucursal {{3}} quedó registrado por un total de {{2}} pesos." }, /consecutivas/],
    ["una variable sin declarar", { variables: buena.variables.slice(0, 2) }, /consecutivas/],
    ["llaves sueltas", { cuerpo: `${buena.cuerpo} {{total}}` }, /llaves/],
    ["demasiadas variables", { cuerpo: "Hola {{1}} de {{2}} por {{3}} hoy" }, /demasiadas variables/],
    ["ejemplo vacio", { variables: [{ nombre: "nombre", ejemplo: " " }, ...buena.variables.slice(1)] }, /sin ejemplo/],
    ["ejemplo con signo de pesos", { variables: [...buena.variables.slice(0, 2), { nombre: "total", ejemplo: "$250" }] }, /especiales/],
    ["emoji", { encabezado: "Pedido listo \u{1F32E}" }, /emojis/],
    ["promocion en utilidad", { pie: "Aproveche la oferta" }, /promocional/],
    ["marketing sin baja", { categoria: "MARKETING" }, /sin instruccion de baja/],
    ["boton largo", { botones: ["x".repeat(26)] }, /boton/],
  ])("%s", (_n, cambio, esperado) => {
    expect(validarPlantillaMeta({ ...buena, ...cambio }).join("\n")).toMatch(esperado);
  });
});

describe("cuerpo de POST /{WABA_ID}/message_templates", () => {
  it("utilidad: encabezado, cuerpo con ejemplos en lista de listas, pie y botones", () => {
    expect(cuerpoCreacionMeta(deTexto.find((p) => p.nombre === "pedido_cancelado")!)).toMatchObject({
      name: "pedido_cancelado",
      language: "es_MX",
      category: "UTILITY",
      parameter_format: "positional",
      components: [
        { type: "HEADER", format: "TEXT", text: "Pedido cancelado" },
        { type: "BODY", example: { body_text: [["Ana", "Restaurante Demo Centro", "1234"]] } },
        { type: "FOOTER" },
        { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: BOTON_PERSONA }] },
      ],
    });
  });

  it("autenticacion: sin texto propio, con recomendacion, vigencia y boton de copiar codigo", () => {
    expect(cuerpoCreacionMeta(PLANTILLAS_META.find((p) => p.nombre === "codigo_acceso")!)).toEqual({
      name: "codigo_acceso",
      language: "es_MX",
      category: "AUTHENTICATION",
      message_send_ttl_seconds: 300,
      components: [
        { type: "BODY", add_security_recommendation: true },
        { type: "FOOTER", code_expiration_minutes: 5 },
        { type: "BUTTONS", buttons: [{ type: "OTP", otp_type: "COPY_CODE", text: "Copiar código" }] },
      ],
    });
  });

  it("la vista previa no deja variables sin llenar", () => {
    for (const p of PLANTILLAS_META) expect(vistaPrevia(p)).not.toMatch(/[{}]/);
  });
});

describe("archivos generados", () => {
  it("el JSON y docs/PLANTILLAS-META.md estan al dia (si falla: node --experimental-strip-types scripts/plantillas-meta/generar.ts)", () => {
    expect(readFileSync(RUTA_JSON, "utf8")).toBe(generarJson());
    expect(readFileSync(RUTA_MARKDOWN, "utf8")).toBe(generarMarkdown());
  });
});
