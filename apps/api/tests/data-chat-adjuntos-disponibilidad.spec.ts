// Disponibilidad del analisis de adjuntos del Copiloto: el costo de leer un archivo debe crecer en proporcion a su tamano, sin importar su contenido.
// Cada caso arma un archivo pequeno y mide que el analisis termine pronto. El margen (2 s) es amplio a proposito: un recorrido lineal tarda milisegundos
// y uno que relee el resto del texto desde cada posicion tarda muchos segundos con estos mismos tamanos.
import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import * as adjuntos from "../src/data-chat/adjuntos-analisis.ts";

const { analizarAdjunto, numeroDe, parsearCsv, parsearXlsx, perfilarTabla } = adjuntos;
const MARGEN_MS = 2_000;
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

async function medir<T>(f: () => T | Promise<T>): Promise<{ ms: number; valor: T }> {
  const t0 = performance.now();
  const valor = await f();
  return { ms: performance.now() - t0, valor };
}

async function libro(partes: { libro?: string; rels?: string; compartidas?: string; hojas: Record<string, string> }): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("xl/workbook.xml", partes.libro ?? `<workbook><sheets><sheet name="Ventas" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", partes.rels ?? `<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>`);
  if (partes.compartidas !== undefined) zip.file("xl/sharedStrings.xml", partes.compartidas);
  for (const [ruta, xml] of Object.entries(partes.hojas)) zip.file(ruta, xml);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

const hojaDe = (celda: string): string => `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${celda}</t></is></c></row><row r="2"><c r="A2"><v>1</v></c></row></sheetData></worksheet>`;

describe("Excel: el identificador de la hoja se compara por igualdad, nunca como patron", () => {
  it("un r:id con caracteres especiales no coincide con otra relacion parecida", async () => {
    const bytes = await libro({
      libro: `<workbook><sheets><sheet name="Ventas" sheetId="1" r:id="rId."/></sheets></workbook>`,
      rels: `<Relationships><Relationship Id="rIdX" Type="x" Target="worksheets/otra.xml"/></Relationships>`,
      hojas: { "xl/worksheets/sheet1.xml": hojaDe("primera"), "xl/worksheets/otra.xml": hojaDe("otra") },
    });
    // Ninguna relacion tiene exactamente ese Id: se lee la hoja por omision, no la que "se parece".
    expect(await parsearXlsx(bytes)).toEqual([["primera"], ["1"]]);
  });

  it("el Id exacto sigue resolviendo la hoja que indica el libro, con los atributos en cualquier orden", async () => {
    const bytes = await libro({
      rels: `<Relationships><Relationship Target="worksheets/otra.xml" Type="x" Id="rId1"/><Relationship Id="rId10" Type="x" Target="worksheets/sheet1.xml"/></Relationships>`,
      hojas: { "xl/worksheets/sheet1.xml": hojaDe("primera"), "xl/worksheets/otra.xml": hojaDe("otra") },
    });
    expect(await parsearXlsx(bytes)).toEqual([["otra"], ["1"]]);
  });
});

describe("Excel: XML con muchas etiquetas de apertura y ninguna de cierre se recorre una sola vez", () => {
  it("filas sin cerrar", async () => {
    const bytes = await libro({ hojas: { "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${"<row>".repeat(40_000)}` } });
    const { ms, valor } = await medir(() => analizarAdjunto("x.xlsx", bytes));
    expect(valor).toMatchObject({ ok: false, status: "invalid_input" });
    expect(ms).toBeLessThan(MARGEN_MS);
  });

  it("cadenas compartidas sin cerrar", async () => {
    const bytes = await libro({ compartidas: `<sst>${"<si>".repeat(80_000)}`, hojas: { "xl/worksheets/sheet1.xml": hojaDe("a") } });
    const { ms, valor } = await medir(() => parsearXlsx(bytes));
    expect(valor).toEqual([["a"], ["1"]]);
    expect(ms).toBeLessThan(MARGEN_MS);
  });

  it("hojas del libro sin el atributo esperado", async () => {
    const bytes = await libro({ libro: `<workbook><sheets>${"<sheet ".repeat(20_000)}`, hojas: { "xl/worksheets/sheet1.xml": hojaDe("a") } });
    const { ms, valor } = await medir(() => parsearXlsx(bytes));
    expect(valor).toEqual([["a"], ["1"]]);
    expect(ms).toBeLessThan(MARGEN_MS);
  });

  it("una fila que se cierra sola no se traga a las siguientes", async () => {
    const hoja = `<worksheet><sheetData><row r="1"/><row r="2"><c r="A2" t="inlineStr"><is><t>a</t></is></c></row><row r="3"><c r="A3"><v>7</v></c><c r="B3"/></row></sheetData></worksheet>`;
    expect(await parsearXlsx(await libro({ hojas: { "xl/worksheets/sheet1.xml": hoja } }))).toEqual([["a"], ["7", ""]]);
  });
});

describe("celdas: tope de tamano y deteccion sin releer la celda", () => {
  it("una celda larga sin arroba no detiene el perfilado (CSV)", async () => {
    const { ms, valor } = await medir(() => analizarAdjunto("x.csv", enc(`nota\n${"a".repeat(60_000)}\nb`)));
    expect(valor).toMatchObject({ ok: true, tipo: "csv" });
    expect(ms).toBeLessThan(MARGEN_MS);
  });

  it("numeroDe no relee una corrida larga de espacios", async () => {
    const { ms, valor } = await medir(() => numeroDe(`1${" ".repeat(80_000)}1`));
    expect(valor === null || valor === 11).toBe(true);
    expect(ms).toBeLessThan(MARGEN_MS);
    expect(numeroDe("15 %")).toBe(15);
    expect(numeroDe(" $ 1,200 ")).toBe(1200);
  });

  it("perfilarTabla, llamada directo con una celda enorme, tampoco se detiene", async () => {
    const { ms, valor } = await medir(() => perfilarTabla([["nota"], ["a".repeat(60_000)], [`1${" ".repeat(60_000)}1`]]));
    expect(valor.perfiles[0]).toMatchObject({ tipo: "texto", conDato: 2 });
    expect(ms).toBeLessThan(MARGEN_MS);
  });

  it("las celdas se recortan a un tope declarado (CSV y Excel) y el resto del archivo se sigue leyendo", async () => {
    const tope = (adjuntos as unknown as { ADJUNTO_MAX_CELDA_CHARS?: number }).ADJUNTO_MAX_CELDA_CHARS;
    expect(tope).toBeGreaterThanOrEqual(1_000);
    const larga = "x".repeat((tope ?? 0) + 500);
    const csv = parsearCsv(`a,b\n${larga},2\n"${larga}",3`);
    expect(csv.map((f) => f[0]!.length)).toEqual([1, tope, tope]);
    expect(csv.map((f) => f[1])).toEqual(["b", "2", "3"]);
    const xlsx = await parsearXlsx(await libro({ compartidas: `<sst><si><t>${larga}</t></si></sst>`, hojas: { "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row><c t="s"><v>0</v></c><c t="inlineStr"><is><t>${larga}</t></is></c><c><v>5</v></c></row></sheetData></worksheet>` } }));
    expect(xlsx[0]!.map((c) => c.length)).toEqual([tope, tope, 1]);
  });

  it("un CSV con una sola linea de miles de columnas se rechaza al leerlo, sin acumularlas", () => {
    expect(() => parsearCsv(`${",".repeat(5_000)}\n1`)).toThrow(/200 columnas/);
  });

  it("Excel: una cadena compartida larga repetida en miles de celdas se rechaza por volumen total", async () => {
    // Texto con espacios: ninguna deteccion se atora en el; lo que se acota es el volumen total a perfilar.
    const cadena = "ab ".repeat(600);
    const filas = `<row><c t="s"><v>0</v></c></row>`.repeat(20_000);
    const bytes = await libro({ compartidas: `<sst><si><t>${cadena}</t></si></sst>`, hojas: { "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${filas}</sheetData></worksheet>` } });
    expect(bytes.byteLength).toBeLessThan(adjuntos.ADJUNTO_MAX_BYTES);
    const { ms, valor } = await medir(() => analizarAdjunto("x.xlsx", bytes));
    expect(valor).toMatchObject({ ok: false, status: "invalid_input", motivo: "La hoja de Excel es demasiado grande para analizarla." });
    expect(ms).toBeLessThan(MARGEN_MS);
  });
});

describe("la deteccion de correos conserva su criterio", () => {
  const tipoDe = (valor: string): string => perfilarTabla([["dato"], [valor], ["otro"]]).perfiles[0]!.tipo;
  it.each(["ana@correo.mx", "escribe a ana@correo.mx hoy", "a@b.co", "x@@ana@sub.dominio.mx", "ana@a.b.cd"])("%s cuenta como correo", (v) => expect(tipoDe(v)).toBe("personal"));
  it.each(["ana@correo", "@correo.mx", "ana @correo.mx", "ana@ correo.mx", "ana@.mx", "ana@correo.m", "arroba @ suelta", "ana@correo. mx"])("%s no cuenta como correo", (v) => expect(tipoDe(v)).toBe("texto"));
});
