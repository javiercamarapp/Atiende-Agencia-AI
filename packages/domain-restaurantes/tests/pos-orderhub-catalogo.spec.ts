// Lectura tolerante del catalogo del POS y emparejamiento por nombre con el catalogo de Atiende.
import { describe, expect, it } from "vitest";
import { emparejarCatalogoPos, parsearCatalogoPos } from "../src/softrestaurant/orderhub/catalogo.ts";

describe("parsearCatalogoPos", () => {
  it("acepta un arreglo en la raiz o envuelto, con nombres de campo en ingles o español", () => {
    expect(parsearCatalogoPos([{ id: 1001, name: "Hamburguesa clásica" }, { id: "2001", nombre: "Queso extra", tipo: "adicional" }])).toEqual({
      ok: true,
      items: [
        { id: 1001, nombre: "Hamburguesa clásica", tipo: "producto" },
        { id: 2001, nombre: "Queso extra", tipo: "adicional" },
      ],
    });
    expect(parsearCatalogoPos({ success: true, data: { items: [{ itemId: 5, description: "Sopa Miso", isAdditional: false }] } })).toEqual({ ok: true, items: [{ id: 5, nombre: "Sopa Miso", tipo: "producto" }] });
  });

  it("lee productos y adicionales cuando vienen en listas separadas", () => {
    const r = parsearCatalogoPos({ products: [{ id: 1, name: "Taco" }], additionals: [{ id: 2, name: "Queso" }] });
    expect(r).toEqual({ ok: true, items: [{ id: 1, nombre: "Taco", tipo: "producto" }, { id: 2, nombre: "Queso", tipo: "adicional" }] });
  });

  it("descarta filas sin id numerico o sin nombre y no duplica ids", () => {
    const r = parsearCatalogoPos([{ id: 1, name: "Taco" }, { id: 1, name: "Taco repetido" }, { id: "x", name: "Raro" }, { id: 3 }]);
    expect(r).toEqual({ ok: true, items: [{ id: 1, nombre: "Taco", tipo: "producto" }] });
  });

  it("un formato que no reconoce se reporta con las llaves de la raiz (sin valores), nunca se inventa", () => {
    expect(parsearCatalogoPos({ foo: "valor", bar: 1 })).toEqual({ ok: false, motivo: "formato_desconocido", llaves: ["bar", "foo"] });
    expect(parsearCatalogoPos("texto")).toEqual({ ok: false, motivo: "formato_desconocido", llaves: [] });
  });
});

describe("emparejarCatalogoPos", () => {
  const POS = [
    { id: 1001, nombre: "TACO AL PASTOR", tipo: "producto" as const },
    { id: 1002, nombre: "Agua de Horchata 1 L", tipo: "producto" as const },
    { id: 1003, nombre: "Gringa", tipo: "producto" as const },
    { id: 1004, nombre: "gringa", tipo: "producto" as const },
    { id: 2001, nombre: "Queso extra", tipo: "adicional" as const },
  ];

  it("empareja por nombre exacto sin acentos ni mayusculas y deja lo demas para revision manual", () => {
    const r = emparejarCatalogoPos(
      [
        { id: "p-taco", name: "Taco al Pastor" },
        { id: "p-agua", name: "Agua de horchata" },
        { id: "p-gringa", name: "Gringa" },
      ],
      POS,
    );
    expect(r.emparejados).toEqual([{ productId: "p-taco", posItemId: 1001, posNombre: "TACO AL PASTOR" }]);
    // Agua: el nombre no es igual; Gringa: dos items del POS con el mismo nombre (ambiguo).
    expect(r.porRevisar).toEqual(["p-agua", "p-gringa"]);
    expect(r.posSinPareja.map((i) => i.id)).toEqual([1002, 1003, 1004]);
  });

  it("nunca empareja un producto con un adicional", () => {
    const r = emparejarCatalogoPos([{ id: "p-queso", name: "Queso extra" }], POS);
    expect(r.emparejados).toEqual([]);
    expect(r.porRevisar).toEqual(["p-queso"]);
  });

  it("dos productos de Atiende con el mismo nombre no se emparejan (ambiguo)", () => {
    const r = emparejarCatalogoPos([{ id: "a", name: "Taco al pastor" }, { id: "b", name: "taco al pastor" }], POS);
    expect(r.emparejados).toEqual([]);
    expect(r.porRevisar).toEqual(["a", "b"]);
  });
});
