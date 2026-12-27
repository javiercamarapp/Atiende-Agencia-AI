// Lo último que se abrió: solo identificadores en el navegador, por sucursal, y nada al salir. Y los accesos del cajón según el rol.
import { describe, expect, it, vi } from "vitest";
import { accesosDelCajon } from "../src/verticals/restaurantes/acciones-rapidas.ts";
import { leerRecientes, nombrarRecientes, olvidarRecientes, recienteDeRuta, recordarReciente } from "../src/verticals/restaurantes/lib/recientes.ts";

/** Como el del navegador: las claves guardadas son propiedades propias. */
function almacen(): Storage {
  const metodos = {
    getItem(this: Record<string, string>, k: string) {
      return this[k] ?? null;
    },
    setItem(this: Record<string, string>, k: string, v: string) {
      this[k] = v;
    },
    removeItem(this: Record<string, string>, k: string) {
      delete this[k];
    },
  };
  return Object.create(metodos) as Storage;
}

describe("lo último que abriste", () => {
  it("sale de la dirección: un pedido abierto o la ficha de un cliente", () => {
    expect(recienteDeRuta("demo", "/restaurantes/demo/pedidos", "?pedido=o1")).toEqual({ tipo: "pedido", id: "o1" });
    expect(recienteDeRuta("demo", "/restaurantes/demo/clientes/c1", "")).toEqual({ tipo: "cliente", id: "c1" });
    expect(recienteDeRuta("demo", "/restaurantes/demo/clientes", "")).toBeNull();
    expect(recienteDeRuta("demo", "/restaurantes/otra/clientes/c1", "")).toBeNull();
  });

  it("un texto en la dirección que no es un identificador no se guarda ni se pide", () => {
    for (const malo of ["..%2F..%2Fotra", "a/b", "%E0%A4%A", "x".repeat(65), "Ana López"]) {
      expect(recienteDeRuta("demo", "/restaurantes/demo/pedidos", `?${new URLSearchParams({ pedido: malo }).toString()}`)).toBeNull();
    }
    for (const malo of ["%E0%A4%A", "..%2Fx"]) expect(recienteDeRuta("demo", `/restaurantes/demo/clientes/${malo}`, "")).toBeNull();
    const s = almacen();
    s.setItem("atiende.recientes:demo:p1", JSON.stringify([{ tipo: "pedido", id: "../../otra" }, { tipo: "pedido", id: "o1" }]));
    expect(leerRecientes(s, "demo", "p1")).toEqual([{ tipo: "pedido", id: "o1" }]);
  });

  it("guarda solo tipo e identificador, los cinco más nuevos sin repetir, por sucursal; al salir no queda nada", () => {
    const s = almacen();
    s.setItem("otra-cosa", "1");
    for (const id of ["a", "b", "c", "d", "e", "f", "b"]) recordarReciente(s, "demo", "p1", { tipo: "pedido", id, nombre: "Ana" } as never);
    expect(leerRecientes(s, "demo", "p1").map((r) => r.id)).toEqual(["b", "f", "e", "d", "c"]);
    expect(JSON.stringify(leerRecientes(s, "demo", "p1"))).not.toContain("Ana");
    expect(leerRecientes(s, "demo", "p2")).toEqual([]);
    olvidarRecientes(s);
    expect(leerRecientes(s, "demo", "p1")).toEqual([]);
    expect(s.getItem("otra-cosa")).toBe("1");
  });

  it("los nombres se piden al servidor; lo que ya no se puede ver no sale", async () => {
    const f = vi.fn(async (url: string) =>
      String(url).endsWith("/orders/o1")
        ? new Response(JSON.stringify({ order: { id: "o1", orderNumber: 12, customerName: "Marisol", status: "preparando", items: [] } }), { status: 200 })
        : new Response(JSON.stringify({ message: "no" }), { status: 403 }),
    );
    const r = await nombrarRecientes(f as unknown as typeof fetch, "https://api.test", "t", "p1", "demo", [{ tipo: "cliente", id: "c9" }, { tipo: "pedido", id: "o1" }], "Sin nombre");
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ detalle: "Preparando", to: "/restaurantes/demo/pedidos?pedido=o1" });
    expect(r[0]!.titulo).toContain("Marisol");
  });
});

describe("accesos del cajón «Más»", () => {
  const ids = (o: Parameters<typeof accesosDelCajon>[1]) => accesosDelCajon("demo", o).map((a) => a.id);
  it("quien ve ventas revisa el negocio; el mostrador mueve pedidos y no ve nada de ventas", () => {
    expect(ids({ operacion: true, gestion: true, ventas: true })).toEqual(["grupo", "estadisticas", "conversaciones", "cierre"]);
    expect(ids({ operacion: true, gestion: false, ventas: false })).toEqual(["nuevo", "cola", "viajes", "conversaciones"]);
    expect(ids({ operacion: false, gestion: false, ventas: false })).toEqual(["en-vivo", "conversaciones"]);
  });
});
