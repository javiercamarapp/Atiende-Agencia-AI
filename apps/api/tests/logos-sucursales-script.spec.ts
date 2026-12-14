// scripts/logos-sucursales (113): solo sube PNG/JPEG/WebP de hasta 1 MiB reconocidos por sus bytes (no por la extension), rechaza el SVG y
// slugs raros, y el SQL que escribe queda acotado a la sucursal de ESA organizacion con literales escapados.
import { describe, expect, it } from "vitest";
import { formatoDe, leerManifiesto, rutaEnBucket, sqlActualizacion, TAMANO_MAXIMO, urlPublica, validar } from "../../../scripts/logos-sucursales/subir-logos.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
const e = { orgSlug: "demo", branchSlug: "centro", archivo: "x" };

describe("logos de sucursal", () => {
  it("reconoce el formato por los bytes y rechaza SVG, vacios, pesados y slugs invalidos", () => {
    expect(formatoDe(PNG)?.extension).toBe("png");
    expect(formatoDe(JPG)?.extension).toBe("jpg");
    expect(validar(e, SVG)).toEqual({ ok: false, motivo: expect.stringContaining("SVG") });
    expect(validar(e, new Uint8Array())).toMatchObject({ ok: false });
    const pesado = new Uint8Array(TAMANO_MAXIMO + 1);
    pesado.set(PNG);
    expect(validar(e, pesado)).toMatchObject({ ok: false });
    expect(validar({ ...e, branchSlug: "../x" }, PNG)).toMatchObject({ ok: false });
    expect(validar(e, PNG)).toMatchObject({ ok: true });
  });

  it("ruta, URL publica y SQL acotado por organizacion y sucursal", () => {
    const ruta = rutaEnBucket(e, { tipo: "image/png", extension: "png" });
    expect(ruta).toBe("demo/centro.png");
    expect(urlPublica("https://x.supabase.co/", ruta)).toBe("https://x.supabase.co/storage/v1/object/public/logos-sucursales/demo/centro.png");
    const sql = sqlActualizacion(e, "https://x/it's.png");
    expect(sql).toContain("'https://x/it''s.png'");
    expect(sql).toContain("o.slug = 'demo'");
    expect(sql).toContain("bd.slug = 'centro'");
  });

  it("el manifiesto exige orgSlug, branchSlug y archivo", () => {
    expect(() => leerManifiesto('[{"orgSlug":"a"}]')).toThrow();
    expect(leerManifiesto(JSON.stringify([e]))).toEqual([e]);
  });
});
