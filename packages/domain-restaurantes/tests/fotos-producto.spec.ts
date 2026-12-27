// Foto de platillo (223): la imagen se reconoce por sus bytes, y contra una base sin migrar todo cae a «no disponible» sin abortar la transaccion.
import { describe, expect, it } from "vitest";
import { FOTO_MAX_BYTES, leerFoto, PostgresFotosProductoRepository, validarFoto } from "../src/fotos-producto/index.ts";
import { AbortAwareFakeSession } from "./support/aborting-fake-session.ts";

const b = (...partes: (string | readonly number[])[]): Uint8Array => new Uint8Array(partes.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : [...p])));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le32 = (n: number) => be32(n).reverse();
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (w: number, h: number, extra: readonly number[] = []) => b(PNG, be32(13), "IHDR", be32(w), be32(h), [8, 2, 0, 0, 0, 0, 0, 0, 0], extra, be32(0), "IEND", [0, 0, 0, 0]);
const jpeg = (w: number, h: number, app1 = false) => b([0xff, 0xd8], app1 ? [0xff, 0xe1, 0, 8, ...b("Exif"), 0, 0] : [], [0xff, 0xe0, 0, 4, 0, 0], [0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 17, 0], [0xff, 0xda, 0, 2, 0, 0, 0, 0, 0, 0, 0]);
const vp8 = (w: number, h: number) => b("VP8 ", le32(12), [0, 0, 0, 0x9d, 1, 0x2a, w & 255, w >> 8, h & 255, h >> 8, 0, 0]);
const webp = (...trozos: Uint8Array[]) => b("RIFF", le32(40), "WEBP", ...trozos.map((t) => [...t]));

describe("leerFoto y validarFoto", () => {
  it("lee tipo y medidas de PNG, JPEG y WebP por sus bytes", () => {
    expect(leerFoto(png(640, 640))).toMatchObject({ tipo: "image/png", ancho: 640, alto: 640 });
    expect(leerFoto(jpeg(640, 480))).toMatchObject({ tipo: "image/jpeg", ancho: 640, alto: 480 });
    expect(leerFoto(webp(vp8(640, 512)))).toMatchObject({ tipo: "image/webp", ancho: 640, alto: 512 });
    const bits = 639 + 639 * 0x4000;
    expect(leerFoto(webp(b("VP8L", le32(9), [0x2f], le32(bits), [0, 0, 0, 0]), b([0]), b("FIN ", le32(0))))).toMatchObject({ ancho: 640, alto: 640 });
  });

  it("acepta solo la cuadrada, quieta, sin metadatos y de peso razonable", () => {
    expect(validarFoto(jpeg(640, 640))).toEqual({ ok: true, tipo: "image/jpeg", lado: 640 });
    expect(validarFoto(webp(vp8(640, 640)))).toEqual({ ok: true, tipo: "image/webp", lado: 640 });
    expect(validarFoto(new Uint8Array())).toEqual({ ok: false, motivo: "vacia" });
    expect(validarFoto(new Uint8Array(FOTO_MAX_BYTES + 1))).toEqual({ ok: false, motivo: "pesada" });
    expect(validarFoto(b('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toEqual({ ok: false, motivo: "tipo" });
    expect(validarFoto(b("GIF89a", new Array(40).fill(0)))).toEqual({ ok: false, motivo: "tipo" });
    expect(validarFoto(jpeg(640, 480))).toEqual({ ok: false, motivo: "no_cuadrada" });
    expect(validarFoto(jpeg(100, 100))).toEqual({ ok: false, motivo: "medidas" });
    expect(validarFoto(jpeg(640, 640, true))).toEqual({ ok: false, motivo: "metadatos" });
    expect(validarFoto(webp(vp8(640, 640), b("EXIF", le32(2), [0, 0])))).toEqual({ ok: false, motivo: "metadatos" });
    expect(validarFoto(webp(vp8(640, 640), b("ANIM", le32(2), [0, 0])))).toEqual({ ok: false, motivo: "animada" });
    expect(validarFoto(png(640, 640, [...be32(0), ...b("acTL"), 0, 0, 0, 0]))).toEqual({ ok: false, motivo: "animada" });
  });

  it("los datos ocultos se encuentran en cualquier parte del archivo, no solo antes de las medidas", () => {
    const j = [...jpeg(640, 640)];
    const oculto = [0xff, 0xe1, 0, 8, ...b("Exif"), 0, 0];
    const finSof = j.indexOf(0xda) - 1;
    for (const foto of [
      [...j.slice(0, finSof), ...oculto, ...j.slice(finSof)], // entre las medidas y la imagen
      [...j, ...oculto, 0xff, 0xd9], // despues de un barrido
      [...j, 0xff, 0xd9, ...b("lo que sea")], // despues del final
      [...j.slice(0, 2), 0xff, 0xe2, 0, 6, ...b("MPF"), 0, ...j.slice(2)], // otro bloque de aplicacion
    ]) expect(validarFoto(new Uint8Array(foto))).toEqual({ ok: false, motivo: "metadatos" });
    expect(validarFoto(new Uint8Array([...j.slice(0, 2), 0xff, 0xe2, 0, 15, ...b("ICC_PROFILE"), 1, 1, ...j.slice(2), 0xff, 0xd9]))).toMatchObject({ ok: true });
    for (const bloque of ["tEXt", "tIME", "prVt"]) expect(validarFoto(png(640, 640, [...be32(0), ...b(bloque), 0, 0, 0, 0]))).toEqual({ ok: false, motivo: "metadatos" });
    expect(validarFoto(b([...png(640, 640)], "lo que sea"))).toEqual({ ok: false, motivo: "metadatos" });
    expect(validarFoto(webp(vp8(640, 640), b("DATO", le32(2), [0, 0])))).toEqual({ ok: false, motivo: "metadatos" });
  });

  it("unas medidas que no coinciden con la imagen de adentro no pasan", () => {
    const lienzo = b("VP8X", le32(10), [0, 0, 0, 0], [639 & 255, 639 >> 8, 0], [639 & 255, 639 >> 8, 0]);
    expect(validarFoto(webp(lienzo, vp8(640, 640)))).toMatchObject({ ok: true, lado: 640 });
    expect(validarFoto(webp(lienzo, vp8(16000, 16000)))).toEqual({ ok: false, motivo: "tipo" });
    expect(validarFoto(png(640, 640, [...be32(13), ...b("IHDR"), ...be32(16000), ...be32(16000), 8, 2, 0, 0, 0, 0, 0, 0, 0]))).toEqual({ ok: false, motivo: "tipo" });
    const j = [...jpeg(640, 640)];
    const finSof = j.indexOf(0xda) - 1;
    expect(validarFoto(new Uint8Array([...j.slice(0, finSof), ...j.slice(j.indexOf(0xc0) - 1, finSof), ...j.slice(finSof)]))).toEqual({ ok: false, motivo: "tipo" });
  });

  it("un archivo cortado o mentiroso no tumba la lectura", () => {
    const j = jpeg(640, 640);
    for (let i = 0; i < j.length; i++) expect(() => validarFoto(j.slice(0, i))).not.toThrow();
    const w = webp(vp8(640, 640));
    for (let i = 0; i < w.length; i++) expect(() => validarFoto(w.slice(0, i))).not.toThrow();
  });
});

const errorPg = (code: string) => Object.assign(new Error(code === "42883" ? "function restaurantes.guardar_foto_producto(uuid) does not exist" : code), { code });

const SAVEPOINT = { match: /savepoint/i, respond: () => undefined };

describe("PostgresFotosProductoRepository", () => {
  const foto = { tipo: "image/jpeg" as const, lado: 640, bytes: jpeg(640, 640) };

  it("sin la 223: no disponible, y la transaccion sigue viva", async () => {
    const db = new AbortAwareFakeSession([
      SAVEPOINT,
      { match: /fotos_producto|foto_producto/, respond: () => errorPg("42883") },
      { match: /select 1/, respond: () => [{ ok: 1 }] },
    ]);
    const repo = new PostgresFotosProductoRepository(db);
    expect(await repo.listo()).toBe(false);
    expect(await repo.guardar("o", "p", foto)).toEqual({ disponible: false });
    expect(await repo.leer("x")).toBeNull();
    expect((await db.query("select 1")).rows).toEqual([{ ok: 1 }]);
  });

  it("el rechazo de la base llega con su motivo; otro error no se tapa", async () => {
    const con = (code: string) => new PostgresFotosProductoRepository(new AbortAwareFakeSession([SAVEPOINT, { match: /guardar_foto/, respond: () => errorPg(code) }])).guardar("o", "p", foto);
    expect(await con("42501")).toEqual({ disponible: true, url: null, rechazo: "sin_acceso" });
    expect(await con("P0002")).toEqual({ disponible: true, url: null, rechazo: "no_encontrado" });
    await expect(con("XX000")).rejects.toMatchObject({ code: "XX000" });
  });
});
