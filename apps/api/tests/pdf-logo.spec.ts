// El logo del negocio en los PDF: el servidor solo descarga del almacén de logos de la plataforma, y ante cualquier duda el documento sale con el nombre.
import { readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { LADO_MAXIMO, descargarLogo, esLogoDePlataforma, incrustarLogo, logoComun } from "../src/pdf/logo.ts";

const BUENO = "https://abcdefgh.supabase.co/storage/v1/object/public/logos-sucursales/uno.png";
const PNG = new Uint8Array(readFileSync(path.resolve(__dirname, "../../web/public/iconos/icono-180.png")));
const responde = (bytes: Uint8Array, headers: Record<string, string> = {}) => vi.fn(async () => new Response(Buffer.from(bytes), { headers })) as unknown as typeof fetch;

describe("logo en los PDF", () => {
  it.each([
    "http://abcdefgh.supabase.co/storage/v1/object/public/logos-sucursales/a.png",
    "https://abcdefgh.supabase.co:8443/storage/v1/object/public/logos-sucursales/a.png",
    "https://abcdefgh.supabase.co/storage/v1/object/public/otro/a.png",
    "https://abcdefgh.supabase.co/storage/v1/object/public/logos-sucursales/../../../../rest/v1/x",
    "https://abcdefgh.supabase.co.malo.test/storage/v1/object/public/logos-sucursales/a.png",
    "https://169.254.169.254/latest/meta-data",
    "https://localhost/storage/v1/object/public/logos-sucursales/a.png",
    "no es una url",
  ])("no pide nada a %s", async (url) => {
    const f = responde(PNG);
    expect(esLogoDePlataforma(url)).toBe(false);
    expect(await descargarLogo(url, f)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("descarga un PNG sin seguir redirecciones y lo incrusta", async () => {
    const f = responde(PNG);
    const logo = await descargarLogo(BUENO, f);
    expect(logo?.tipo).toBe("png");
    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![1]).toMatchObject({ redirect: "error" });
    expect((await incrustarLogo(await PDFDocument.create(), logo))?.width).toBe(180);
  });

  it("un SVG disfrazado, uno demasiado pesado, un fallo de red o un PNG roto dan null", async () => {
    expect(await descargarLogo(BUENO, responde(new TextEncoder().encode("<svg/>")))).toBeNull();
    expect(await descargarLogo(BUENO, responde(PNG, { "content-length": "9000000" }))).toBeNull();
    expect(await descargarLogo(BUENO, vi.fn(async () => Promise.reject(new Error("red"))) as unknown as typeof fetch)).toBeNull();
    expect(await incrustarLogo(await PDFDocument.create(), { tipo: "png", bytes: PNG.slice(0, 20) })).toBeNull();
  });

  it("una imagen chica en bytes y enorme en medidas, animada o sin fin declarado no se abre", async () => {
    const conMedidas = (lado: number): Uint8Array => {
      const b = PNG.slice();
      new DataView(b.buffer).setUint32(16, lado);
      new DataView(b.buffer).setUint32(20, lado);
      return b;
    };
    expect(await descargarLogo(BUENO, responde(conMedidas(LADO_MAXIMO)))).not.toBeNull();
    expect(await descargarLogo(BUENO, responde(conMedidas(LADO_MAXIMO + 1)))).toBeNull();
    expect(await descargarLogo(BUENO, responde(conMedidas(0)))).toBeNull();
    const animado = new Uint8Array([...PNG.slice(0, 33), 0, 0, 0, 0, ...new TextEncoder().encode("acTL"), 0, 0, 0, 0, ...PNG.slice(33)]);
    expect(await descargarLogo(BUENO, responde(animado))).toBeNull();
    expect(await descargarLogo(BUENO, responde(PNG.slice(0, 200)))).toBeNull();
  });

  it("deja de bajar al pasar el tope aunque el otro lado no diga cuánto pesa", async () => {
    let partes = 0;
    let cancelado = false;
    const cuerpo = new ReadableStream<Uint8Array>({ pull: (c) => { partes += 1; c.enqueue(new Uint8Array(256 * 1024)); }, cancel: () => { cancelado = true; } });
    expect(await descargarLogo(BUENO, vi.fn(async () => new Response(cuerpo)) as unknown as typeof fetch)).toBeNull();
    expect(cancelado).toBe(true);
    expect(partes).toBeLessThan(10);
  });

  it("con varias marcas en el alcance no se escoge una", () => {
    expect(logoComun([{ logoUrl: BUENO }, { logoUrl: BUENO }])).toBe(BUENO);
    expect(logoComun([{ logoUrl: BUENO }, { logoUrl: null }])).toBeNull();
    expect(logoComun([])).toBeNull();
  });
});
