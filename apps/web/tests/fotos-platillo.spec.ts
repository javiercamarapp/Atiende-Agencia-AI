// Fotos de platillos en el navegador: el emparejado propone y nunca adivina ante la duda; el recorte es la misma cuenta que se ve; el JPEG sale sin EXIF.
import { describe, expect, it, vi } from "vitest";
import { cuadroDe, emparejarFotos, fetchFotosCatalogo, sinMetadatosJpeg, urlDeFoto } from "../src/verticals/restaurantes/lib/fotos-platillo.ts";

const p = (id: string, name: string, searchKeywords: string[] = []) => ({ id, name, searchKeywords });
const MENU = [p("pastor", "Tacos al Pastor (orden)", ["pastor"]), p("bistec", "Tacos de bistec"), p("horchata", "Agua de horchata"), p("jamaica", "Agua de jamaica"), p("coca", "Coca-Cola 600 ml")];
const ids = (archivos: string[]) => emparejarFotos(archivos, MENU).map((e) => [e.productId, e.certeza]);

describe("emparejarFotos", () => {
  it("mismo nombre, con acentos, guiones o extensión distintos: exacto; también por alias", () => {
    expect(ids(["tacos-de-bistec.JPG", "Agua_de_Horchata.png", "Pastor.webp", "coca cola 600 ml.heic"])).toEqual([["bistec", "exacto"], ["horchata", "exacto"], ["pastor", "exacto"], ["coca", "exacto"]]);
  });
  it("parecido se propone, pero marcado para revisar", () => {
    expect(ids(["taco bistec final.jpg"])).toEqual([["bistec", "parecido"]]);
  });
  it("ante un empate o un nombre de cámara no adivina", () => {
    expect(ids(["agua.jpg", "tacos.jpg", "IMG_4821.JPG", "DSC00012.jpg", ".jpg"])).toEqual(Array(5).fill([null, "ninguna"]));
  });
  it("no da el mismo platillo a dos fotos, y el nombre exacto gana aunque venga después", () => {
    expect(ids(["bistec tacos 2.jpg", "Tacos de bistec.jpg"])).toEqual([[null, "ninguna"], ["bistec", "exacto"]]);
    expect(ids(["horchata agua.jpg", "Agua de horchata.jpg"])[1]).toEqual(["horchata", "exacto"]);
  });
});

describe("recorte", () => {
  it("el cuadro corre por el lado largo y se queda dentro de la foto", () => {
    expect(cuadroDe(4000, 3000, 50)).toEqual({ x: 500, y: 0, lado: 3000 });
    expect(cuadroDe(3000, 4000, 100)).toEqual({ x: 0, y: 1000, lado: 3000 });
    expect(cuadroDe(3000, 4000, 900)).toEqual({ x: 0, y: 1000, lado: 3000 });
    expect(cuadroDe(500, 500, 10)).toEqual({ x: 0, y: 0, lado: 500 });
  });
  it("quita EXIF y comentarios del JPEG y deja lo demás byte por byte", () => {
    const jfif = [0xff, 0xe0, 0, 4, 1, 2];
    const resto = [0xff, 0xdb, 0, 3, 9, 0xff, 0xda, 0, 2, 7, 0xff, 0xe1, 7, 0xff, 0xd9];
    const con = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 5, 1, 2, 3, ...jfif, 0xff, 0xfe, 0, 3, 5, ...resto]);
    expect([...sinMetadatosJpeg(con)]).toEqual([0xff, 0xd8, ...jfif, ...resto]);
    const webp = new Uint8Array([82, 73, 70, 70]);
    expect(sinMetadatosJpeg(webp)).toBe(webp);
  });
});

describe("direcciones", () => {
  it("la ruta de la API se completa; una https va tal cual; sin foto es null", () => {
    expect(urlDeFoto("https://api.test", "/v1/restaurantes/fotos-producto/x")).toBe("https://api.test/v1/restaurantes/fotos-producto/x");
    expect(urlDeFoto("https://api.test", "https://cdn.test/a.jpg")).toBe("https://cdn.test/a.jpg");
    expect(urlDeFoto("https://api.test", null)).toBeNull();
  });
  it("si el servidor no conoce las fotos, la pantalla sigue sin ellas y no ofrece subir", async () => {
    const no = vi.fn(async () => new Response("{}", { status: 404 })) as unknown as typeof fetch;
    expect(await fetchFotosCatalogo(no, "", "t", "p")).toEqual({ subida: false, fotos: {} });
    const si = vi.fn(async () => Response.json({ subida: true, fotos: { a: "/v1/x" } })) as unknown as typeof fetch;
    expect(await fetchFotosCatalogo(si, "https://api.test", "t", "p")).toEqual({ subida: true, fotos: { a: "https://api.test/v1/x" } });
  });
});
